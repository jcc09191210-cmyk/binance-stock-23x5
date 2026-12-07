import crypto from 'node:crypto';
import { formatBjDateTime } from './sessions.js';
import { getEffectiveSessionBaseline } from './analytics.js';

const COOLDOWN_MS = 15 * 60 * 1000;
const SIGNAL_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const SIGNAL_GLOBAL_PACE_MS = 20 * 60 * 1000;

function attachFeishuSignature(payload, secret = '') {
  if (!secret) return payload;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signStr = `${timestamp}\n${secret}`;
  const sign = crypto.createHmac('sha256', signStr).update('').digest('base64');
  payload.timestamp = timestamp;
  payload.sign = sign;
  return payload;
}

// C9, C11, C12: Build a distinct Feishu interactive card for bidirectional trade price recommendations with USD sizing and max leverage.
export function buildFeishuSignalCard(signal, secret = '') {
  const isLong = signal.direction === 'long';
  const headerColor = isLong ? 'green' : 'red';
  const sz = signal.sizing || { orderUsd: signal.orderUsd || 300, estProfitUsd1: 0, estLossUsd: 0, suggestedMaxLeverage: 5 };
  const lines = [
    `**${signal.symbol}（${signal.name}）** · ${signal.strategyName} · ${signal.bjTimeText}【${signal.sessionName}】`,
    `现价 **$${signal.currentPrice}** ｜ 推荐挂单 **$${signal.entryLow} – $${signal.entryHigh}**`,
    `止盈 **$${signal.tp1}**（+${signal.tp1Pct}%） / **$${signal.tp2}**（+${signal.tp2Pct}%）`,
    `止损 **$${signal.sl}**（${signal.slPct}%） ｜ 盈亏比 **1 : ${signal.riskRewardRatio}**`,
    `资金测算（按 ${sz.orderUsd}U）：止盈约 **+$${sz.estProfitUsd1}** / 止损约 **-$${sz.estLossUsd}** ｜ 建议杠杆 **≤${sz.suggestedMaxLeverage}x**`,
    `**理由**：${(signal.reasons || []).join(' ')}`,
  ];
  if (signal.warnings?.length) {
    lines.push(`**风险提示**：${signal.warnings.join('；')}`);
  }
  const payload = {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: headerColor,
        title: {
          tag: 'plain_text',
          content: `🎯【下单推荐·${signal.horizonLabel}·${signal.directionLabel}】${signal.symbol}（${signal.score}分·${signal.confidenceLabel}）`,
        },
      },
      elements: [
        {
          tag: 'div',
          text: {
            tag: 'lark_md',
            content: lines.join('\n'),
          },
        },
        {
          tag: 'note',
          elements: [
            {
              tag: 'plain_text',
              content: `【下单机会推荐】仅基于币安公开盘口与纳斯达克公开参考数据自动测算，请结合自身风险承受能力在币安自主下单。${signal.isPreview ? '（手动演练预览）' : ''}`,
            },
          ],
        },
      ],
    },
  };

  return attachFeishuSignature(payload, secret);
}

// C5, C9: Build a distinct Feishu interactive card for user's manual watch-only order milestones (entry fill, TP, SL).
export function buildFeishuOrderWatchCard(order, eventType, livePrice, session, secret = '', now = new Date()) {
  const map = {
    entry_filled: {
      color: 'blue',
      title: `📌【跟单提醒·预计成交】${order.symbol} ${order.directionLabel} 已触及挂单价`,
      action: `当前公开价 **$${livePrice}** 已进入你标记的挂单区 **$${order.entryLow}–$${order.entryHigh}**，建议打开币安确认是否成交，并挂好止盈 **$${order.tp1}** 与止损 **$${order.sl}**。`,
    },
    tp1_hit: {
      color: 'green',
      title: `💰【跟单提醒·到达止盈】${order.symbol} ${order.directionLabel} 触及 TP1`,
      action: `当前公开价 **$${livePrice}** 已达到第一止盈目标 **$${order.tp1}**，可考虑在币安分批止盈并把剩余仓位止损上移/下移至开仓价 **$${order.entryPrice}** 保本。`,
    },
    tp2_hit: {
      color: 'green',
      title: `🏆【跟单提醒·到达终极止盈】${order.symbol} ${order.directionLabel} 触及 TP2`,
      action: `当前公开价 **$${livePrice}** 已到达第二止盈目标 **$${order.tp2}**，建议落袋为安。`,
    },
    sl_hit: {
      color: 'red',
      title: `🛡️【跟单提醒·触及止损位】${order.symbol} ${order.directionLabel} 到止损参考`,
      action: `当前公开价 **$${livePrice}** 已触及你设定的止损参考 **$${order.sl}**，请立刻在币安核对仓位与止损执行情况。`,
    },
  };
  const cfg = map[eventType] || map.entry_filled;
  const payload = {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: cfg.color,
        title: { tag: 'plain_text', content: cfg.title },
      },
      elements: [
        {
          tag: 'div',
          text: {
            tag: 'lark_md',
            content: [
              `**标的**：${order.symbol}（${order.name || order.ticker}） · ${order.directionLabel} · ${order.orderUsd || 300}U`,
              `**北京时间 / 时段**：${formatBjDateTime(now)} · 【${session.name}】`,
              cfg.action,
            ].join('\n'),
          },
        },
        {
          tag: 'note',
          elements: [
            { tag: 'plain_text', content: '【跟单到价提醒】仅监控公开盘口价格，未连接你的币安账户，请自行在币安确认执行。' },
          ],
        },
      ],
    },
  };
  return attachFeishuSignature(payload, secret);
}

// C9: Build a distinct Feishu interactive card for session-normalized volume or price-move anomalies.
export function buildFeishuAnomalyCard(alert, secret = '') {
  const headerColor = alert.anomalyType === 'volume_spike' ? 'orange' : 'wathet';
  const payload = {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: headerColor,
        title: {
          tag: 'plain_text',
          content: `⚡【分时段异动】${alert.symbol} ${alert.anomalyLabel}｜${alert.sessionName}`,
        },
      },
      elements: [
        {
          tag: 'div',
          text: {
            tag: 'lark_md',
            content: [
              `**标的**：${alert.symbol}（${alert.name}）`,
              `**北京时间**：${alert.bjTimeText}`,
              `**所属时段**：${alert.sessionName}（${alert.bjRange}）`,
              `**异动触发**：${alert.reason}`,
              `**当前价 / 买卖价差**：$${alert.lastPrice} · ${alert.spreadBps} bps`,
              `**对比美股参考价**：${alert.vsUsRefPct >= 0 ? '+' : ''}${alert.vsUsRefPct}%`,
            ].join('\n'),
          },
        },
        {
          tag: 'note',
          elements: [
            {
              tag: 'plain_text',
              content: `【分时段异动提醒】基准口径：按【${alert.sessionName}】自身正常水平判定，不套用常规盘门槛。${alert.isSimulated ? '（演练预览）' : ''}`,
            },
          ],
        },
      ],
    },
  };

  return attachFeishuSignature(payload, secret);
}

export async function postToFeishuWebhook(webhookUrl, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || (data.code !== undefined && data.code !== 0) || (data.StatusCode !== undefined && data.StatusCode !== 0)) {
      throw new Error(data.msg || data.StatusMessage || `HTTP ${res.status}`);
    }
    return { ok: true, response: data };
  } finally {
    clearTimeout(timer);
  }
}

// C9: Evaluate 24-hour anomalies normalized strictly to the active Nasdaq session baseline (no quiet hours, no non-anomaly alerts).
export async function evaluateSessionAnomalies(checkups, symbols, session, store, settings, now = new Date()) {
  const triggered = [];
  const symbolMap = new Map(symbols.map((s) => [s.symbol, s]));
  const volThreshold = Number(settings.volumeAlertMultiplier) || 2.8;
  const moveThreshold = Number(settings.priceAlertZScore) || 2.8;

  for (const item of checkups) {
    const meta = symbolMap.get(item.symbol);
    if (!meta) continue;
    const baseline = item.baseline || getEffectiveSessionBaseline(meta, session.id, store);

    const volRatio = baseline.vol5mUsd > 0 ? item.intervalVolumeUsd / baseline.vol5mUsd : 0;
    const absMove = Math.abs(item.intervalReturnPct || 0);
    const moveFloor = session.id === 'REGULAR' ? 0.9 : session.id === 'OVERNIGHT' ? 0.55 : 0.65;
    const moveRatio = baseline.absMove5mPct > 0 ? absMove / baseline.absMove5mPct : 0;

    let anomalyType = null;
    let anomalyLabel = '';
    let reason = '';

    if (volRatio >= volThreshold && item.intervalVolumeUsd >= 5000) {
      anomalyType = 'volume_spike';
      anomalyLabel = '分时段放量异动';
      reason = `5分钟成交额约 $${Math.round(item.intervalVolumeUsd).toLocaleString()}，达到【${session.name}】正常水平（$${baseline.vol5mUsd.toLocaleString()}）的 ${volRatio.toFixed(1)} 倍（阈值 ${volThreshold}x）。`;
    } else if (moveRatio >= moveThreshold && absMove >= moveFloor) {
      anomalyType = 'price_move';
      anomalyLabel = item.intervalReturnPct >= 0 ? '分时段急涨异动' : '分时段急跌异动';
      reason = `短时涨跌幅 ${item.intervalReturnPct >= 0 ? '+' : ''}${item.intervalReturnPct.toFixed(2)}%，达到【${session.name}】正常波动（${baseline.absMove5mPct}%）的 ${moveRatio.toFixed(1)} 倍。`;
    }

    if (!anomalyType) continue;

    const dedupeKey = `${item.symbol}|${session.id}|${anomalyType}`;
    const lastAt = store.getLastAlertTime(dedupeKey);
    if (now.getTime() - lastAt < COOLDOWN_MS) continue;

    const alert = await dispatchAnomalyAlert(
      {
        id: `alt-${now.getTime()}-${item.symbol}`,
        dedupeKey,
        timestampMs: now.getTime(),
        bjTimeText: formatBjDateTime(now),
        symbol: item.symbol,
        ticker: item.ticker,
        name: item.name,
        sessionId: session.id,
        sessionName: session.name,
        bjRange: session.bjRange,
        anomalyType,
        anomalyLabel,
        reason,
        lastPrice: item.spreadFunding.lastPrice,
        spreadBps: item.book.spreadBps,
        vsUsRefPct: item.spreadFunding.vsUsRefPct,
        baselineVolumeUsd: baseline.vol5mUsd,
        baselineMovePct: baseline.absMove5mPct,
        isSimulated: false,
      },
      store,
      settings,
    );

    triggered.push(alert);
  }

  return triggered;
}

export async function dispatchAnomalyAlert(alertBase, store, settings) {
  const cardPayload = buildFeishuAnomalyCard(alertBase, settings.feishuSecret || '');
  let deliveryStatus = 'preview_t2';
  let deliveryMessage = '预览模式：尚未填写飞书机器人地址，已生成飞书卡片并保存在页面记录中';

  // T2: Send to real Feishu webhook when configured; otherwise retain local preview card.
  if (settings.feishuWebhookUrl) {
    try {
      await postToFeishuWebhook(settings.feishuWebhookUrl, cardPayload);
      deliveryStatus = 'sent';
      deliveryMessage = '已真实推送至飞书群机器人';
    } catch (err) {
      deliveryStatus = 'failed';
      deliveryMessage = `飞书推送失败：${err.message}`;
    }
  }

  const record = {
    ...alertBase,
    pushCategory: alertBase.pushCategory || 'anomaly',
    deliveryStatus,
    deliveryMessage,
    cardPreview: cardPayload.card,
  };
  store.addAlert(record);
  return record;
}

// C9, C11, T2: Dispatch a trade price recommendation card to Feishu (or local preview log when webhook is unconfigured).
export async function dispatchSignalAlert(signal, store, settings, isPreview = false, now = new Date()) {
  const signalObj = { ...signal, isPreview };
  const cardPayload = buildFeishuSignalCard(signalObj, settings.feishuSecret || '');
  let deliveryStatus = 'preview_t2';
  let deliveryMessage = '预览模式：尚未填写飞书机器人地址，已生成下单推荐卡片并保存在推送记录中';

  // T2: Deliver to real Feishu webhook when configured; otherwise retain local preview card.
  if (settings.feishuWebhookUrl) {
    try {
      await postToFeishuWebhook(settings.feishuWebhookUrl, cardPayload);
      deliveryStatus = 'sent';
      deliveryMessage = '已真实推送下单推荐卡片至飞书群机器人';
    } catch (err) {
      deliveryStatus = 'failed';
      deliveryMessage = `飞书推送失败：${err.message}`;
    }
  }

  const nowMs = now.getTime();
  const record = {
    id: `sigpush-${nowMs}-${signal.symbol}`,
    dedupeKey: isPreview ? null : signal.dedupeKey,
    pushCategory: 'signal',
    timestampMs: nowMs,
    bjTimeText: signal.bjTimeText,
    symbol: signal.symbol,
    ticker: signal.ticker,
    name: signal.name,
    sessionId: signal.sessionId,
    sessionName: signal.sessionName,
    bjRange: signal.bjRange,
    anomalyType: signal.direction === 'long' ? 'signal_long' : 'signal_short',
    anomalyLabel: `下单推荐·${signal.horizonLabel}·${signal.directionLabel}（${signal.score}分）`,
    reason: `推荐下单价 $${signal.entryLow}–$${signal.entryHigh}｜止盈 $${signal.tp1} / $${signal.tp2}｜止损 $${signal.sl}（盈亏比 1:${signal.riskRewardRatio}）。${signal.reasons?.[0] || ''}`,
    signalSnapshot: signalObj,
    lastPrice: signal.currentPrice,
    spreadBps: signal.spreadBps,
    vsUsRefPct: signal.vsOfficialClosePct,
    deliveryStatus,
    deliveryMessage,
    cardPreview: cardPayload.card,
  };
  store.addAlert(record);
  return record;
}

// C5, C9, T2: Dispatch a watch-only order milestone notification to Feishu and persist to alert log.
export async function dispatchOrderWatchAlert(order, eventType, livePrice, session, store, settings, now = new Date()) {
  const cardPayload = buildFeishuOrderWatchCard(order, eventType, livePrice, session, settings.feishuSecret || '', now);
  let deliveryStatus = 'preview_t2';
  let deliveryMessage = '预览模式：未填写飞书地址，已记入推送记录';

  // T2: Deliver to real Feishu webhook when configured.
  if (settings.feishuWebhookUrl) {
    try {
      await postToFeishuWebhook(settings.feishuWebhookUrl, cardPayload);
      deliveryStatus = 'sent';
      deliveryMessage = '已真实推送跟单提醒至飞书';
    } catch (err) {
      deliveryStatus = 'failed';
      deliveryMessage = `飞书推送失败：${err.message}`;
    }
  }

  const labelMap = {
    entry_filled: '跟单提醒·预计已成交',
    tp1_hit: '跟单提醒·触及第一止盈 TP1',
    tp2_hit: '跟单提醒·触及第二止盈 TP2',
    sl_hit: '跟单提醒·触及止损参考位',
  };

  const record = {
    id: `ow-${now.getTime()}-${order.symbol}-${eventType}`,
    dedupeKey: null,
    pushCategory: 'order_watch',
    timestampMs: now.getTime(),
    bjTimeText: formatBjDateTime(now),
    symbol: order.symbol,
    ticker: order.ticker,
    name: order.name || order.ticker,
    sessionId: session.id,
    sessionName: session.name,
    bjRange: session.bjRange,
    anomalyType: eventType === 'sl_hit' ? 'signal_short' : 'signal_long',
    anomalyLabel: `${labelMap[eventType] || '跟单到价提醒'}（${order.directionLabel}）`,
    reason: `公开价 $${livePrice}｜挂单 $${order.entryPrice}｜止盈 $${order.tp1}｜止损 $${order.sl}`,
    lastPrice: livePrice,
    spreadBps: 0,
    vsUsRefPct: 0,
    deliveryStatus,
    deliveryMessage,
    cardPreview: cardPayload.card,
  };
  store.addAlert(record);
  return record;
}

// C9, C11, C12: Automatically push only the strongest eligible trade recommendation respecting leveraged-ETF filter, event protection, and pacing.
export async function evaluateAndPushSignals(signals, store, settings, now = new Date()) {
  const minScore = Number(settings.signalPushMinScore) || 82;
  const lastGlobalAt = store.getLastAlertTime('sig|GLOBAL_LAST_PUSH');
  if (now.getTime() - lastGlobalAt < SIGNAL_GLOBAL_PACE_MS) {
    return [];
  }

  for (const sig of signals) {
    if (sig.eventBlocked) continue;
    if (settings.hideLeveragedEtf && sig.isLeveragedEtf) continue;
    if (sig.score < minScore) continue;
    const lastAt = store.getLastAlertTime(sig.dedupeKey);
    if (now.getTime() - lastAt < SIGNAL_COOLDOWN_MS) continue;
    const record = await dispatchSignalAlert(sig, store, settings, false, now);
    store.state.lastAlertKeyAt['sig|GLOBAL_LAST_PUSH'] = now.getTime();
    store.save();
    return [record];
  }

  return [];
}

// T2, C9: Simulate one session-normalized anomaly alert so the user can immediately verify the Feishu card format and baseline logic.
export async function triggerSimulatedAnomaly(checkup, session, store, settings, kind = 'volume_spike', now = new Date()) {
  const baseline = checkup.baseline;
  const isVol = kind !== 'price_move';
  const mult = isVol ? Number((Number(settings.volumeAlertMultiplier || 2.8) + 0.9).toFixed(1)) : Number((Number(settings.priceAlertZScore || 2.8) + 0.8).toFixed(1));
  const simVol = Math.round(baseline.vol5mUsd * mult);
  const simMove = Number((Math.max(0.65, baseline.absMove5mPct * mult)).toFixed(2));

  const alertBase = {
    id: `sim-${now.getTime()}-${checkup.symbol}`,
    dedupeKey: null,
    timestampMs: now.getTime(),
    bjTimeText: formatBjDateTime(now),
    symbol: checkup.symbol,
    ticker: checkup.ticker,
    name: checkup.name,
    sessionId: session.id,
    sessionName: session.name,
    bjRange: session.bjRange,
    anomalyType: isVol ? 'volume_spike' : 'price_move',
    anomalyLabel: isVol ? '分时段放量异动（演练）' : '分时段急涨异动（演练）',
    reason: isVol
      ? `5分钟成交额约 $${simVol.toLocaleString()}，达到【${session.name}】正常水平（$${baseline.vol5mUsd.toLocaleString()}）的 ${mult} 倍。`
      : `短时涨跌幅 +${simMove}%，达到【${session.name}】正常波动（${baseline.absMove5mPct}%）的 ${mult} 倍。`,
    lastPrice: checkup.spreadFunding.lastPrice,
    spreadBps: checkup.book.spreadBps,
    vsUsRefPct: checkup.spreadFunding.vsUsRefPct,
    baselineVolumeUsd: baseline.vol5mUsd,
    baselineMovePct: baseline.absMove5mPct,
    isSimulated: true,
  };

  return dispatchAnomalyAlert(alertBase, store, settings);
}

// C9: Send a connectivity test message to the user's configured Feishu webhook.
export async function sendFeishuTestMessage(settings, now = new Date()) {
  if (!settings.feishuWebhookUrl) {
    throw new Error('请先填写飞书自定义机器人 Webhook 地址');
  }
  const payload = buildFeishuAnomalyCard(
    {
      symbol: 'NVDAUSDT',
      name: '英伟达',
      bjTimeText: formatBjDateTime(now),
      sessionName: '连通性测试',
      bjRange: '全天 24 小时盯盘',
      anomalyType: 'volume_spike',
      anomalyLabel: '飞书推送连通性测试',
      reason: '飞书机器人连接成功！后续将按标题清晰区分推送两类消息：①🎯【下单推荐】（含方向、下单价、止盈止损和理由）与 ②⚡【分时段异动提醒】。',
      lastPrice: '测试',
      spreadBps: '0',
      vsUsRefPct: 0,
      isSimulated: false,
    },
    settings.feishuSecret || '',
  );
  return postToFeishuWebhook(settings.feishuWebhookUrl, payload);
}
