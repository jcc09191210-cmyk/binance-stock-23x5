import { formatBjDateTime } from './sessions.js';

const RECORD_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function calcTradePnlPct(direction, entry, price) {
  if (!entry || !price) return 0;
  const raw = direction === 'long' ? ((price - entry) / entry) * 100 : ((entry - price) / entry) * 100;
  return Number(raw.toFixed(2));
}

function didTouchEntry(direction, entryLow, entryHigh, price) {
  if (!price) return false;
  if (price >= entryLow && price <= entryHigh) return true;
  if (direction === 'long' && price <= entryHigh) return true;
  if (direction === 'short' && price >= entryLow) return true;
  return false;
}

// C11: Archive high-conviction recommendations and continuously evaluate real fill, TP1/TP2, and SL outcomes.
export function updateSignalTrackRecord(signals, contracts, store, now = new Date()) {
  const nowMs = now.getTime();
  const history = store.getSignalHistory();
  let dirty = false;

  for (const sig of signals) {
    if (sig.score < 76 || sig.eventBlocked) continue;
    const recentSame = history.find(
      (h) => h.symbol === sig.symbol && h.horizon === sig.horizon && h.direction === sig.direction && nowMs - h.createdAt < RECORD_COOLDOWN_MS,
    );
    if (recentSame) continue;

    history.unshift({
      id: `trk-${nowMs}-${sig.symbol}-${sig.horizon}`,
      symbol: sig.symbol,
      ticker: sig.ticker,
      name: sig.name,
      direction: sig.direction,
      directionLabel: sig.directionLabel,
      horizon: sig.horizon,
      horizonLabel: sig.horizonLabel,
      strategyName: sig.strategyName,
      sessionId: sig.sessionId,
      sessionName: sig.sessionName,
      score: sig.score,
      entryLow: sig.entryLow,
      entryHigh: sig.entryHigh,
      entryPrice: sig.entryPrice,
      tp1: sig.tp1,
      tp2: sig.tp2,
      sl: sig.sl,
      status: 'waiting',
      statusLabel: '等触及挂单价',
      createdAt: nowMs,
      createdBj: formatBjDateTime(now),
      enteredAt: null,
      settledAt: null,
      realizedPnlPct: null,
      lastPrice: sig.currentPrice,
    });
    if (history.length > 200) history.length = 200;
    dirty = true;
  }

  for (const h of history) {
    if (h.status === 'win_tp2' || h.status === 'loss_sl' || h.status === 'expired' || h.status === 'closed_timeout') {
      continue;
    }
    const c = contracts[h.symbol];
    const price = c?.lastPrice;
    if (!price) continue;
    h.lastPrice = price;
    const maxWaitMs = h.horizon === 'intraday' ? 8 * 3600 * 1000 : 48 * 3600 * 1000;
    const maxHoldMs = h.horizon === 'intraday' ? 16 * 3600 * 1000 : 5 * 24 * 3600 * 1000;

    if (h.status === 'waiting') {
      if (didTouchEntry(h.direction, h.entryLow, h.entryHigh, price)) {
        h.status = 'active';
        h.statusLabel = '已入场跟踪中';
        h.enteredAt = nowMs;
        dirty = true;
      } else if (nowMs - h.createdAt > maxWaitMs) {
        h.status = 'expired';
        h.statusLabel = '未触及挂单失效';
        h.settledAt = nowMs;
        dirty = true;
      }
      continue;
    }

    const isLong = h.direction === 'long';
    const hitSl = isLong ? price <= h.sl : price >= h.sl;
    const hitTp2 = isLong ? price >= h.tp2 : price <= h.tp2;
    const hitTp1 = isLong ? price >= h.tp1 : price <= h.tp1;

    if (hitTp2) {
      h.status = 'win_tp2';
      h.statusLabel = '达成 TP2 止盈';
      h.settledAt = nowMs;
      h.realizedPnlPct = calcTradePnlPct(h.direction, h.entryPrice, h.tp2);
      dirty = true;
    } else if (hitTp1 && h.status !== 'win_tp1') {
      h.status = 'win_tp1';
      h.statusLabel = '达成 TP1 止盈';
      h.settledAt = nowMs;
      h.realizedPnlPct = calcTradePnlPct(h.direction, h.entryPrice, h.tp1);
      dirty = true;
    } else if (hitSl && h.status !== 'win_tp1') {
      h.status = 'loss_sl';
      h.statusLabel = '触发止损';
      h.settledAt = nowMs;
      h.realizedPnlPct = calcTradePnlPct(h.direction, h.entryPrice, h.sl);
      dirty = true;
    } else if (h.enteredAt && nowMs - h.enteredAt > maxHoldMs) {
      if (h.status === 'win_tp1') continue;
      h.status = 'closed_timeout';
      h.realizedPnlPct = calcTradePnlPct(h.direction, h.entryPrice, price);
      h.statusLabel = h.realizedPnlPct >= 0 ? '到期小盈结束' : '到期小亏结束';
      h.settledAt = nowMs;
      dirty = true;
    }
  }

  if (dirty) store.save();
  return summarizeTrackRecord(history, contracts, nowMs);
}

export function summarizeTrackRecord(history = [], contracts = {}, nowMs = Date.now()) {
  const recent7d = history.filter((h) => nowMs - h.createdAt <= SEVEN_DAYS_MS);
  let wins = 0;
  let losses = 0;
  let active = 0;
  let waiting = 0;
  let pnlSum = 0;
  let settledCount = 0;

  const bySession = {};
  const byHorizon = {
    intraday: { wins: 0, losses: 0, total: 0 },
    swing: { wins: 0, losses: 0, total: 0 },
  };

  for (const h of recent7d) {
    if (h.status === 'waiting') waiting += 1;
    else if (h.status === 'active') active += 1;
    else if (h.status === 'win_tp1' || h.status === 'win_tp2') {
      wins += 1;
      settledCount += 1;
      pnlSum += h.realizedPnlPct || 0;
      if (byHorizon[h.horizon]) { byHorizon[h.horizon].wins += 1; byHorizon[h.horizon].total += 1; }
      if (!bySession[h.sessionName]) bySession[h.sessionName] = { wins: 0, losses: 0 };
      bySession[h.sessionName].wins += 1;
    } else if (h.status === 'loss_sl') {
      losses += 1;
      settledCount += 1;
      pnlSum += h.realizedPnlPct || 0;
      if (byHorizon[h.horizon]) { byHorizon[h.horizon].losses += 1; byHorizon[h.horizon].total += 1; }
      if (!bySession[h.sessionName]) bySession[h.sessionName] = { wins: 0, losses: 0 };
      bySession[h.sessionName].losses += 1;
    } else if (h.status === 'closed_timeout') {
      settledCount += 1;
      pnlSum += h.realizedPnlPct || 0;
      if ((h.realizedPnlPct || 0) >= 0) wins += 1;
      else losses += 1;
    }
  }

  const decided = wins + losses;
  const winRatePct = decided > 0 ? Number(((wins / decided) * 100).toFixed(1)) : null;
  const avgPnlPct = settledCount > 0 ? Number((pnlSum / settledCount).toFixed(2)) : null;

  const recentItems = recent7d.slice(0, 15).map((h) => {
    const liveP = contracts[h.symbol]?.lastPrice || h.lastPrice;
    const livePnlPct = h.realizedPnlPct !== null ? h.realizedPnlPct : (h.status === 'active' ? calcTradePnlPct(h.direction, h.entryPrice, liveP) : null);
    return { ...h, livePrice: liveP, livePnlPct };
  });

  return {
    totalTracked7d: recent7d.length,
    wins,
    losses,
    active,
    waiting,
    winRatePct,
    avgPnlPct,
    byHorizon,
    bySession,
    recentItems,
  };
}

// C5, C9: Watch user's manually logged orders against public Binance prices and notify Feishu on entry, TP, or SL hits.
export async function evaluateTrackedOrders(contracts, session, store, settings, dispatchFn, now = new Date()) {
  const orders = store.getTrackedOrders();
  const nowMs = now.getTime();
  let dirty = false;
  const triggered = [];

  for (const ord of orders) {
    const c = contracts[ord.symbol];
    const price = c?.lastPrice;
    if (!price) continue;
    ord.lastPrice = price;

    const isLong = ord.direction === 'long';
    if (ord.status === 'watching_entry') {
      if (didTouchEntry(ord.direction, ord.entryLow, ord.entryHigh, price)) {
        ord.status = 'in_position';
        ord.statusLabel = '预计已成交·盯止盈止损';
        ord.filledAt = nowMs;
        dirty = true;
        const rec = await dispatchFn(ord, 'entry_filled', price, session, store, settings, now);
        triggered.push(rec);
      }
    } else if (ord.status === 'in_position') {
      const hitTp1 = isLong ? price >= ord.tp1 : price <= ord.tp1;
      const hitSl = isLong ? price <= ord.sl : price >= ord.sl;
      if (hitTp1 && !ord.notifiedTp1) {
        ord.notifiedTp1 = true;
        ord.status = 'hit_tp1';
        ord.statusLabel = '已达第一止盈·可移损保本';
        dirty = true;
        const rec = await dispatchFn(ord, 'tp1_hit', price, session, store, settings, now);
        triggered.push(rec);
      } else if (hitSl && !ord.notifiedSl) {
        ord.notifiedSl = true;
        ord.status = 'hit_sl';
        ord.statusLabel = '已触及止损参考位';
        dirty = true;
        const rec = await dispatchFn(ord, 'sl_hit', price, session, store, settings, now);
        triggered.push(rec);
      }
    } else if (ord.status === 'hit_tp1') {
      const hitTp2 = isLong ? price >= ord.tp2 : price <= ord.tp2;
      if (hitTp2 && !ord.notifiedTp2) {
        ord.notifiedTp2 = true;
        ord.status = 'hit_tp2';
        ord.statusLabel = '已达第二止盈目标';
        dirty = true;
        const rec = await dispatchFn(ord, 'tp2_hit', price, session, store, settings, now);
        triggered.push(rec);
      }
    }
  }

  if (dirty) store.save();
  return triggered;
}

export function decorateTrackedOrders(orders = [], contracts = {}) {
  return orders.map((ord) => {
    const livePrice = contracts[ord.symbol]?.lastPrice || ord.lastPrice || ord.entryPrice;
    const pnlPct = ord.status === 'watching_entry' ? 0 : calcTradePnlPct(ord.direction, ord.entryPrice, livePrice);
    const pnlUsd = Number(((pnlPct / 100) * (ord.orderUsd || 300)).toFixed(2));
    return {
      ...ord,
      livePrice,
      pnlPct,
      pnlUsd,
    };
  });
}
