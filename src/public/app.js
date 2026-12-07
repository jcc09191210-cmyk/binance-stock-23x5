const state = {
  tab: 'signals',
  symbol: 'NVDAUSDT',
  orderUsd: 300,
  side: 'buy',
  sigDir: 'all',
  sigHorizon: 'all',
  sigShowAll: false,
  sigStarOnly: false,
  hideLeveragedEtf: false,
  marketMode: 'liquidity',
  boardSearch: '',
  boardSort: 'volume',
  boardShowAll: false,
  boardStarOnly: false,
  calCategory: 'all',
  calWatchedOnly: false,
  alertFilter: 'all',
  snapshot: null,
  calendar: null,
  settingsLoaded: false,
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtUsd(num, digits = 2) {
  const n = Number(num);
  if (!Number.isFinite(n)) return '--';
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function fmtCompactUsd(num) {
  const n = Number(num) || 0;
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

function fmtSignedPct(num, digits = 2) {
  const n = Number(num);
  if (!Number.isFinite(n)) return '--';
  return `${n >= 0 ? '+' : ''}${n.toFixed(digits)}%`;
}

function fmtCountdown(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h${m}m` : `${m}m`;
}

function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab-panel').forEach((el) => {
    el.classList.toggle('active', el.id === `tab-${tab}`);
  });
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  if (tab === 'calendar' && !state.calendar) {
    loadCalendar();
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function selectSymbol(symbol, goCheckup = false) {
  state.symbol = symbol;
  if (goCheckup) switchTab('checkup');
  loadSnapshot();
}

async function toggleStar(symbol) {
  try {
    await fetch('/api/watchlist/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol }),
    });
    loadSnapshot();
  } catch (err) {
    console.error('star toggle error:', err);
  }
}

async function syncHideLeveraged(nextVal) {
  state.hideLeveragedEtf = nextVal;
  document.getElementById('sigHideLevBtn').classList.toggle('active', nextVal);
  document.getElementById('boardHideLevBtn').classList.toggle('active', nextVal);
  if (state.snapshot) {
    renderSignals(state.snapshot);
    renderMarket(state.snapshot);
  }
  // C12: Persist leveraged ETF filter so automatic Feishu signal pushes honor the same preference.
  fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hideLeveragedEtf: nextVal }),
  }).catch(() => {});
}

async function loadSnapshot() {
  try {
    const qs = new URLSearchParams({
      symbol: state.symbol,
      orderUsd: String(state.orderUsd),
      side: state.side,
    });
    const res = await fetch(`/api/snapshot?${qs}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.snapshot = data;
    syncSettingsOnce(data);
    renderHeader(data);
    renderPulseAndTrackers(data);
    renderSignals(data);
    renderCheckup(data);
    renderTiming(data);
    renderMarket(data);
    renderAlertsPanel(data);
  } catch (err) {
    console.error('snapshot error:', err);
  }
}

async function loadCalendar() {
  const listEl = document.getElementById('calendarList');
  if (listEl && !state.calendar) {
    listEl.innerHTML = '<div class="empty-card">正在拉取北京时间财经日历...</div>';
  }
  try {
    const res = await fetch('/api/calendar');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.calendar = await res.json();
    renderCalendar();
  } catch {
    if (listEl) listEl.innerHTML = '<div class="empty-card">日历暂时拉取失败，请稍后重试。</div>';
  }
}

function renderHeader(data) {
  const { session, dataStatus } = data;
  document.getElementById('sessionDot').style.background = session.color;
  document.getElementById('sessionLabel').textContent = `${session.name}`;
  document.getElementById('bjClockShort').textContent = `${session.bjTimeText.slice(14, 19)} · 距${session.nextSessionName} ${fmtCountdown(session.secondsUntilNext)}`;

  const liveEl = document.getElementById('liveIndicator');
  if (dataStatus.binanceMode === 'live') {
    liveEl.className = 'live-indicator mono';
    liveEl.textContent = `● ${dataStatus.binanceSymbolCount} 实盘${dataStatus.feishuConfigured ? ' · 飞书已连' : ''}`;
  } else {
    liveEl.className = 'live-indicator warn mono';
    liveEl.textContent = '● 行情重连中';
  }

  document.getElementById('clockFull').textContent = `北京 ${session.bjTimeText} ｜ 美东 ${session.etTimeText}`;
  document.getElementById('nextSessionText').textContent = `下个时段：${session.nextSessionName}（${session.nextSessionBjTime}，约 ${fmtCountdown(session.secondsUntilNext)} 后）`;
  document.getElementById('sourceSummary').textContent = `仅公开行情不连账户 · 币安 ${dataStatus.binanceSymbolCount} 只 · 纳斯达克参考 ${dataStatus.nasdaqLiveCount} 只`;

  // C7: Render the 5 Nasdaq 23/5 Beijing-time session slots in the expandable drawer.
  document.getElementById('timelineBar').innerHTML = session.schedule
    .map(
      (slot) => `
      <div class="tl-slot ${slot.id === session.id ? 'active' : ''}" style="--slot-color:${slot.id === session.id ? session.color : '#202c40'}">
        <span>${esc(slot.name)}</span>
        <span class="mono">${esc(slot.bjRange)}</span>
      </div>`,
    )
    .join('');

  const notice = document.getElementById('noticeBanner');
  const notices = [];
  if (session.cutoverNote) notices.push(session.cutoverNote);
  if (dataStatus.binanceMode !== 'live' && dataStatus.binanceError) {
    notices.push(`币安公开行情暂时连接受阻（${dataStatus.binanceError}），正在自动重试。`);
  }
  notice.hidden = notices.length === 0;
  notice.textContent = notices.join(' ｜ ');

  const minPush = data.settings?.signalPushMinScore || 82;
  const highCount = (data.recommendations || []).filter(
    (r) => r.score >= minPush && !r.eventBlocked && (!state.hideLeveragedEtf || !r.isLeveragedEtf),
  ).length;
  const sigBadge = document.getElementById('signalBadge');
  sigBadge.hidden = highCount === 0;
  sigBadge.textContent = String(highCount);

  const alertBadge = document.getElementById('alertBadge');
  const alertLen = data.recentAlerts?.length || 0;
  alertBadge.hidden = alertLen === 0;
  alertBadge.textContent = String(alertLen);
}

function renderPulseAndTrackers(data) {
  const reg = data.marketRegime || { bias: 'neutral', label: '大盘震荡', qqqChangePct: 0, spyChangePct: 0 };
  const movers = data.overnightMovers || [];
  const regCls = reg.bias === 'bullish' ? 'good' : reg.bias === 'bearish' ? 'warn' : 'caution';

  const pulseBar = document.getElementById('marketPulseBar');
  pulseBar.innerHTML = `
    <div class="pulse-group">
      <span class="score-pill ${regCls}">${esc(reg.label)}</span>
      <span class="mono">QQQ <strong class="${reg.qqqChangePct >= 0 ? 'pos' : 'neg'}">${fmtSignedPct(reg.qqqChangePct)}</strong></span>
      <span class="mono">SPY <strong class="${reg.spyChangePct >= 0 ? 'pos' : 'neg'}">${fmtSignedPct(reg.spyChangePct)}</strong></span>
    </div>
    <div class="pulse-group">
      <span class="dim">相对收盘主线：</span>
      ${movers
        .map(
          (m) => `
        <button type="button" class="mover-pill mono" data-mover-sym="${esc(m.symbol)}">
          ${esc(m.ticker)} <span class="${m.vsOfficialClosePct >= 0 ? 'pos' : 'neg'}">${fmtSignedPct(m.vsOfficialClosePct, 1)}</span>
        </button>`,
        )
        .join('')}
    </div>
  `;
  pulseBar.querySelectorAll('[data-mover-sym]').forEach((btn) => {
    btn.onclick = () => selectSymbol(btn.dataset.moverSym, true);
  });

  // C5: Render user's watch-only tracked orders (public price alerts only).
  const orders = data.trackedOrders || [];
  const ordersWrap = document.getElementById('watchedOrdersWrap');
  if (orders.length === 0) {
    ordersWrap.hidden = true;
    ordersWrap.innerHTML = '';
  } else {
    ordersWrap.hidden = false;
    ordersWrap.innerHTML = `
      <div class="watched-box">
        <div class="watched-head">
          <span class="cyan-txt">📌 我的跟单盯盘（${orders.length} 笔 · 仅盯公开价，到价自动推飞书）</span>
        </div>
        ${orders
          .map(
            (o) => `
          <div class="watched-row mono">
            <div>
              <span class="dir-badge ${o.direction}">${esc(o.directionLabel)}</span>
              <strong style="margin-left:5px;">${esc(o.symbol)}</strong>
              <span class="tag" style="margin-left:5px;">${esc(o.statusLabel)}</span>
            </div>
            <div>
              现价 <strong>$${o.livePrice}</strong> ｜ 挂单 $${o.entryPrice} ｜ 止盈 <span class="pos">$${o.tp1}</span> ｜ 止损 <span class="neg">$${o.sl}</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              ${o.status !== 'watching_entry' ? `<span class="${o.pnlPct >= 0 ? 'pos' : 'neg'}"><strong>${fmtSignedPct(o.pnlPct)} (${o.pnlUsd >= 0 ? '+' : ''}$${o.pnlUsd})</strong></span>` : '<span class="dim">等待成交</span>'}
              <button type="button" class="btn ghost sm" data-unwatch-id="${esc(o.id)}">结束盯盘</button>
            </div>
          </div>`,
          )
          .join('')}
      </div>
    `;
    ordersWrap.querySelectorAll('[data-unwatch-id]').forEach((btn) => {
      btn.onclick = async () => {
        await fetch('/api/orders/unwatch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: btn.dataset.unwatchId }),
        });
        loadSnapshot();
      };
    });
  }

  // C11: Render 7-day automated signal track record summary & history drawer.
  const tr = data.trackRecord;
  if (tr) {
    const wrText = tr.winRatePct !== null
      ? `7 日胜率 ${tr.winRatePct}%（${tr.wins} 胜 / ${tr.losses} 负 · 均收益 ${fmtSignedPct(tr.avgPnlPct)}）`
      : `7 日已收录 ${tr.totalTracked7d} 条高分推荐（进行中 ${tr.active} · 等成交 ${tr.waiting}，实盘结算后自动算胜率）`;
    document.getElementById('trackRecordSummary').textContent = wrText;

    const sessionBadges = Object.entries(tr.bySession || {})
      .map(([sn, v]) => `<span class="tag">${esc(sn)} ${v.wins}胜/${v.losses}负</span>`)
      .join(' ');

    const rowsHtml = tr.recentItems?.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>时间</th><th>标的 / 方向</th><th>挂单价 / 止盈 / 止损</th><th>状态</th><th>实盘表现</th></tr></thead><tbody>${tr.recentItems
          .map(
            (h) => `
          <tr data-tr-sym="${esc(h.symbol)}">
            <td class="mono small dim">${esc(h.createdBj.slice(5))}</td>
            <td><span class="dir-badge ${h.direction}">${esc(h.directionLabel)}</span> <strong>${esc(h.symbol)}</strong> <span class="tag ${h.horizon}">${esc(h.horizonLabel)}</span></td>
            <td class="mono small">$${h.entryPrice} / <span class="pos">$${h.tp1}</span> / <span class="neg">$${h.sl}</span></td>
            <td><span class="tag">${esc(h.statusLabel)}</span></td>
            <td class="mono ${h.livePnlPct > 0 ? 'pos' : h.livePnlPct < 0 ? 'neg' : 'dim'}">${h.livePnlPct !== null ? fmtSignedPct(h.livePnlPct) : '--'}</td>
          </tr>`,
          )
          .join('')}</tbody></table></div>`
      : '<div class="dim small">系统已启动自动战绩追踪，随着实盘行情推进会实时记录每条推荐的成交与盈亏兑现结果。</div>';

    document.getElementById('trackRecordBody').innerHTML = `
      <div class="tr-stats-row mono">
        <span>日内短线：${tr.byHorizon?.intraday?.wins || 0}胜/${tr.byHorizon?.intraday?.losses || 0}负</span>
        <span>几天波段：${tr.byHorizon?.swing?.wins || 0}胜/${tr.byHorizon?.swing?.losses || 0}负</span>
        <span>进行中：${tr.active} ｜ 等成交：${tr.waiting}</span>
        ${sessionBadges}
      </div>
      ${rowsHtml}
    `;
    document.getElementById('trackRecordBody').querySelectorAll('[data-tr-sym]').forEach((el) => {
      el.onclick = () => selectSymbol(el.dataset.trSym, true);
    });
  }
}

function renderScoreRing(score, minPush) {
  const r = 15;
  const circ = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, Number(score) || 0));
  const dash = ((pct / 100) * circ).toFixed(1);
  const stroke = pct >= minPush ? '#10d998' : pct >= 70 ? '#f7b731' : '#8496b5';
  return `
    <div class="score-ring" title="综合把握度 ${pct} 分">
      <svg viewBox="0 0 38 38">
        <circle cx="19" cy="19" r="${r}" fill="none" stroke="rgba(148,179,224,0.15)" stroke-width="3" />
        <circle cx="19" cy="19" r="${r}" fill="none" stroke="${stroke}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${dash} ${circ.toFixed(1)}" />
      </svg>
      <span class="score-ring-val mono" style="color:${stroke}">${pct}</span>
    </div>`;
}

// C11: Render compact inline SVG price sparkline with Entry band, TP1, and SL reference overlays.
function renderSignalSparkline(sig) {
  const pts = sig.chartPoints || [];
  if (pts.length < 4) return '';

  const w = 320;
  const h = 64;
  const padY = 8;
  const allVals = [...pts, sig.entryLow, sig.entryHigh, sig.tp1, sig.sl].filter((v) => Number.isFinite(v) && v > 0);
  const minV = Math.min(...allVals);
  const maxV = Math.max(...allVals);
  const span = Math.max(1e-6, maxV - minV);
  const mapY = (v) => Number((padY + ((maxV - v) / span) * (h - padY * 2)).toFixed(1));
  const mapX = (i) => Number((4 + (i / (pts.length - 1)) * (w - 46)).toFixed(1));

  const pathPts = pts.map((v, i) => `${mapX(i)},${mapY(v)}`);
  const lineD = `M ${pathPts.join(' L ')}`;
  const areaD = `${lineD} L ${mapX(pts.length - 1)},${h - 2} L ${mapX(0)},${h - 2} Z`;

  const yTp = mapY(sig.tp1);
  const ySl = mapY(sig.sl);
  const yEntryTop = Math.min(mapY(sig.entryLow), mapY(sig.entryHigh));
  const yEntryH = Math.max(3, Math.abs(mapY(sig.entryLow) - mapY(sig.entryHigh)));
  const lastX = mapX(pts.length - 1);
  const lastY = mapY(pts[pts.length - 1]);
  const gradId = `sg-${sig.id.replace(/[^a-zA-Z0-9]/g, '')}`;

  return `
    <div class="spark-wrap">
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="62" preserveAspectRatio="none">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.24" />
            <stop offset="100%" stop-color="#22d3ee" stop-opacity="0" />
          </linearGradient>
        </defs>
        <rect x="4" y="${yEntryTop}" width="${w - 46}" height="${yEntryH}" fill="rgba(34,211,238,0.18)" />
        <line x1="4" y1="${yTp}" x2="${w - 42}" y2="${yTp}" stroke="#10d998" stroke-width="1" stroke-dasharray="3 3" stroke-opacity="0.85" />
        <line x1="4" y1="${ySl}" x2="${w - 42}" y2="${ySl}" stroke="#ff5470" stroke-width="1" stroke-dasharray="3 3" stroke-opacity="0.85" />
        <path d="${areaD}" fill="url(#${gradId})" />
        <path d="${lineD}" fill="none" stroke="#38bdf8" stroke-width="1.6" stroke-linejoin="round" />
        <circle cx="${lastX}" cy="${lastY}" r="2.8" fill="#fff" stroke="#22d3ee" stroke-width="1.4" />
        <text x="${w - 38}" y="${Math.max(10, Math.min(h - 4, yTp + 3))}" fill="#10d998" font-size="8.5" font-weight="700">止盈</text>
        <text x="${w - 38}" y="${Math.max(10, Math.min(h - 4, ySl + 3))}" fill="#ff5470" font-size="8.5" font-weight="700">止损</text>
      </svg>
    </div>`;
}

// C11, C12: Render streamlined bidirectional intraday & multi-day swing price recommendation cards.
function renderSignals(data) {
  const all = data.recommendations || [];
  const minPush = data.settings?.signalPushMinScore || 82;
  const watchSet = new Set(data.watchlist || []);
  const activeWatchSyms = new Set((data.trackedOrders || []).map((o) => `${o.symbol}|${o.direction}`));

  let list = all;
  if (state.sigDir !== 'all') list = list.filter((r) => r.direction === state.sigDir);
  if (state.sigHorizon !== 'all') list = list.filter((r) => r.horizon === state.sigHorizon);
  if (state.hideLeveragedEtf) list = list.filter((r) => !r.isLeveragedEtf);
  if (state.sigStarOnly) list = list.filter((r) => watchSet.has(r.symbol));

  const highCnt = list.filter((r) => r.score >= minPush && !r.eventBlocked).length;
  document.getElementById('signalsMeta').textContent =
    `高把握 ${highCnt} 个（≥${minPush}分推飞书）· 匹配 ${list.length}`;

  const grid = document.getElementById('signalsGrid');
  const moreWrap = document.getElementById('signalsMoreWrap');
  const moreBtn = document.getElementById('signalsMoreBtn');

  if (list.length === 0) {
    grid.innerHTML = '<div class="empty-card">当前筛选条件下暂无满足流动性与盈亏比门槛的机会。</div>';
    moreWrap.hidden = true;
    return;
  }

  const visible = state.sigShowAll ? list : list.slice(0, 8);
  moreWrap.hidden = list.length <= 8;
  moreBtn.textContent = state.sigShowAll ? '收起多余候补' : `展开其余 ${list.length - 8} 个候补机会`;

  grid.innerHTML = visible
    .map((sig) => {
      const isLong = sig.direction === 'long';
      const isStarred = watchSet.has(sig.symbol);
      const isOrderWatched = activeWatchSyms.has(`${sig.symbol}|${sig.direction}`);
      const primaryReason = sig.reasons?.[0] || '';
      const execReason = sig.reasons?.[1] || '';
      const warnings = sig.warnings || [];
      const sz = sig.sizing || { orderUsd: state.orderUsd, estProfitUsd1: 0, estLossUsd: 0, suggestedMaxLeverage: 5 };
      const riskPctAbs = Math.max(0.2, Math.abs(sig.slPct));
      const rewPctAbs = Math.max(0.3, Math.abs(sig.tp1Pct));
      const riskFlex = Math.max(16, Math.min(42, Math.round((riskPctAbs / (riskPctAbs + rewPctAbs)) * 100)));
      const rewFlex = 100 - riskFlex;

      return `
      <article class="sig-card ${sig.direction}">
        <div class="sig-head">
          <div class="sig-head-left">
            <span class="dir-badge ${sig.direction}">${isLong ? '做多 LONG' : '做空 SHORT'}</span>
            <span class="sig-sym">${esc(sig.symbol)}</span>
            <button type="button" class="star-btn ${isStarred ? 'starred' : ''}" data-star-sym="${esc(sig.symbol)}" title="星标关注">${isStarred ? '★' : '☆'}</button>
            <span class="dim small">${esc(sig.name)}</span>
            <span class="tag ${sig.horizon}">${esc(sig.horizonLabel)}</span>
            ${sig.isLeveragedEtf ? `<span class="tag lev">含${esc(sig.etfLeverageLabel)}</span>` : ''}
            ${sig.regimeAlignment === 'aligned' ? `<span class="tag aligned">顺大盘</span>` : ''}
          </div>
          <div class="sig-head-right">
            <span class="dim small">${esc(sig.strategyName)}</span>
            ${renderScoreRing(sig.score, minPush)}
          </div>
        </div>

        <div class="sig-prices-wrap mono">
          <div class="sig-prices">
            <div class="sp-cell">
              <span class="sp-lbl">推荐挂单价 <button type="button" class="copy-btn" data-copy-price="${sig.entryPrice}">复制</button></span>
              <span class="sp-val cyan-txt">$${sig.entryLow}–${sig.entryHigh}</span>
              <span class="sp-sub">现价 $${sig.currentPrice}</span>
            </div>
            <div class="sp-cell">
              <span class="sp-lbl">参考止盈</span>
              <span class="sp-val pos">$${sig.tp1} (+${sig.tp1Pct}%)</span>
              <span class="sp-sub">TP2 $${sig.tp2} (+${sig.tp2Pct}%)</span>
            </div>
            <div class="sp-cell">
              <span class="sp-lbl">参考止损 · 盈亏比</span>
              <span class="sp-val neg">$${sig.sl} (${sig.slPct}%)</span>
              <span class="sp-sub pos">1 : ${sig.riskRewardRatio}</span>
            </div>
          </div>

          ${renderSignalSparkline(sig)}

          <div class="rr-bar-wrap">
            <div class="rr-bar">
              <div class="rr-risk" style="width:${riskFlex}%"></div>
              <div class="rr-entry-mark"></div>
              <div class="rr-reward" style="width:${rewFlex}%"></div>
            </div>
          </div>

          <div class="sizing-strip">
            <span>按 <strong>${sz.orderUsd}U</strong>：止盈约 <strong class="pos">+$${sz.estProfitUsd1}</strong> ｜ 止损约 <strong class="neg">-$${sz.estLossUsd}</strong></span>
            <span>建议杠杆 <strong class="${sz.suggestedMaxLeverage <= 2 ? 'warn-txt' : 'cyan-txt'}">≤${sz.suggestedMaxLeverage}x</strong></span>
          </div>
        </div>

        <div>
          <div class="sig-reason">${esc(primaryReason)}</div>
          <div class="sig-reason-sub mono">${esc(execReason)}</div>
        </div>

        ${warnings.map((w) => `<div class="sig-warn">⚠ ${esc(w)}</div>`).join('')}

        <div class="sig-foot">
          <span class="dim small mono" id="push-msg-${esc(sig.id)}">24h量 ${fmtCompactUsd(sig.quoteVolume24h)}</span>
          <div class="btn-row">
            <button class="btn sm ${isOrderWatched ? 'watch-active' : 'ghost'}" data-watch-sig="${esc(sig.id)}">${isOrderWatched ? '✓ 已盯单' : '盯这笔单'}</button>
            <button class="btn ghost sm" data-sig-checkup="${esc(sig.symbol)}" data-sig-side="${isLong ? 'buy' : 'sell'}">体检</button>
            <button class="btn sm" data-sig-push="${esc(sig.id)}">推飞书</button>
          </div>
        </div>
      </article>`;
    })
    .join('');

  grid.querySelectorAll('[data-star-sym]').forEach((btn) => {
    btn.onclick = () => toggleStar(btn.dataset.starSym);
  });

  grid.querySelectorAll('[data-copy-price]').forEach((btn) => {
    btn.onclick = async () => {
      const val = btn.dataset.copyPrice;
      try {
        await navigator.clipboard.writeText(val);
        btn.textContent = '已复制';
        setTimeout(() => { btn.textContent = '复制'; }, 1400);
      } catch {
        btn.textContent = val;
      }
    };
  });

  grid.querySelectorAll('[data-watch-sig]').forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.dataset.watchSig;
      const msgEl = document.getElementById(`push-msg-${id}`);
      try {
        const res = await fetch('/api/orders/watch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ signalId: id, orderUsd: state.orderUsd }),
        });
        if (!res.ok) throw new Error('添加失败');
        if (msgEl) {
          msgEl.className = 'small pos';
          msgEl.textContent = '已加入跟单盯盘，到价推飞书';
        }
        loadSnapshot();
      } catch (err) {
        if (msgEl) msgEl.textContent = err.message;
      }
    };
  });

  grid.querySelectorAll('[data-sig-checkup]').forEach((btn) => {
    btn.onclick = () => {
      state.side = btn.dataset.sigSide === 'sell' ? 'sell' : 'buy';
      document.querySelectorAll('#sideGroup .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.side === state.side));
      selectSymbol(btn.dataset.sigCheckup, true);
    };
  });

  grid.querySelectorAll('[data-sig-push]').forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.dataset.sigPush;
      const msgEl = document.getElementById(`push-msg-${id}`);
      if (msgEl) msgEl.textContent = '推送中...';
      try {
        const res = await fetch('/api/signals/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id }),
        });
        const out = await res.json();
        if (!res.ok) throw new Error(out.error || '推送失败');
        if (msgEl) {
          msgEl.className = 'small pos';
          msgEl.textContent = out.alert.deliveryStatus === 'sent' ? '已发往飞书' : '已记入飞书页';
        }
        loadSnapshot();
      } catch (err) {
        if (msgEl) {
          msgEl.className = 'small neg';
          msgEl.textContent = err.message;
        }
      }
    };
  });
}

function renderCheckup(data) {
  const watchSet = new Set(data.watchlist || []);
  const quickSel = document.getElementById('quickSymbolSelect');
  if (quickSel && quickSel.options.length !== data.items.length) {
    quickSel.innerHTML = data.items
      .map((i) => `<option value="${esc(i.symbol)}">${watchSet.has(i.symbol) ? '★ ' : ''}${esc(i.symbol)} · ${esc(i.name)} (${fmtCompactUsd(i.quoteVolume24h)})</option>`)
      .join('');
  }
  if (quickSel) quickSel.value = state.symbol;

  const chipItems = data.items.slice(0, 9);
  if (data.focusCheckup && !chipItems.some((x) => x.symbol === data.focusCheckup.symbol)) {
    chipItems.unshift(data.focusCheckup);
  }

  const strip = document.getElementById('symbolStrip');
  strip.innerHTML = chipItems
    .map(
      (item) => `
      <button class="sym-chip ${item.symbol === state.symbol ? 'active' : ''}" data-sym="${esc(item.symbol)}">
        <div class="sym-chip-top">
          <span>${watchSet.has(item.symbol) ? '★ ' : ''}${esc(item.ticker)}</span>
          <span class="dot ${item.verdict}"></span>
        </div>
        <div class="sym-chip-sub">
          <span class="sym-name-clip">${esc(item.name)}</span>
          <span class="mono">${fmtUsd(item.spreadFunding.lastPrice)}</span>
        </div>
      </button>`,
    )
    .join('');

  strip.querySelectorAll('.sym-chip').forEach((btn) => {
    btn.onclick = () => selectSymbol(btn.dataset.sym, false);
  });

  const c = data.focusCheckup;
  if (!c) return;
  const { book, band, spreadFunding } = c;
  const maxBidUsd = Math.max(1, ...book.top5Bids.map((b) => b.usd));
  const maxAskUsd = Math.max(1, ...book.top5Asks.map((a) => a.usd));
  const isStarred = watchSet.has(c.symbol);

  document.getElementById('checkupBody').innerHTML = `
    <div class="verdict-bar ${c.verdict}">
      <div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:5px;">
          <span class="score-pill ${c.verdict}">${esc(c.verdictLabel)} · ${c.score}分</span>
          <strong style="font-size:17px;">${esc(c.symbol)}</strong>
          <button type="button" class="star-btn ${isStarred ? 'starred' : ''}" id="checkupStarBtn" title="星标关注">${isStarred ? '★' : '☆'}</button>
          <span class="dim small">${esc(c.name)} · ${esc(c.sector)}</span>
          ${c.isLeveragedEtf ? `<span class="tag lev">含${esc(c.etfLeverageLabel)}</span>` : ''}
        </div>
        <div style="font-size:13px;">${esc(c.headline)}</div>
      </div>
      <div style="text-align:right;" class="mono">
        <div style="font-size:20px;font-weight:800;">${fmtUsd(spreadFunding.lastPrice)}</div>
        <div class="small ${c.priceChangePercent24h >= 0 ? 'pos' : 'neg'}">24h ${fmtSignedPct(c.priceChangePercent24h)} · 收盘 ${fmtUsd(band.officialClose)}</div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-box">
        <div class="dim small">买卖价差</div>
        <div class="kpi-val mono ${book.spreadBps <= 8 ? 'pos' : book.spreadBps <= 14 ? 'warn-txt' : 'neg'}">${book.spreadBps} bps</div>
        <div class="dim small">此时段正常 ${c.spreadRatio}x</div>
      </div>
      <div class="kpi-box">
        <div class="dim small">${book.orderUsd}U 预计滑点</div>
        <div class="kpi-val mono ${book.slipVsMidBps <= 6 ? 'pos' : book.slipVsMidBps <= 12 ? 'warn-txt' : 'neg'}">${book.slipVsMidBps} bps</div>
        <div class="dim small">约 ${fmtUsd(book.estimatedCostUsd, 2)} · 均价 ${fmtUsd(book.avgFillPrice, 3)}</div>
      </div>
      <div class="kpi-box">
        <div class="dim small">±0.2% 盘口深度</div>
        <div class="kpi-val mono">${fmtCompactUsd(book.side === 'sell' ? book.depth02.bidUsd : book.depth02.askUsd)}</div>
        <div class="dim small">覆盖单笔 ${book.depthCoverageMultiple} 倍</div>
      </div>
      <div class="kpi-box">
        <div class="dim small">美股偏离 / 资金费率</div>
        <div class="kpi-val mono">${fmtSignedPct(spreadFunding.vsUsRefPct)}</div>
        <div class="dim small">费率 ${fmtSignedPct(spreadFunding.fundingRatePct, 4)} · ${esc(spreadFunding.dividendInfo.statusLabel)}</div>
      </div>
    </div>

    <div class="band-strip">
      <div class="band-head">
        <span>纳斯达克 ±20% 夜盘价格带（收盘 ${fmtUsd(band.officialClose)}）</span>
        <span class="mono">下限 ${fmtUsd(band.lowerBand)} (-${band.distToLowerPct}%) ｜ 上限 ${fmtUsd(band.upperBand)} (+${band.distToUpperPct}%)</span>
      </div>
      <div class="band-track">
        <div class="band-mid"></div>
        <div class="band-pin" style="left:${band.positionPct}%"></div>
      </div>
    </div>

    <div class="two-col">
      <div class="card">
        <div class="card-title">
          <span>前 5 档实盘盘口</span>
          <span class="dim small mono">买一 ${fmtUsd(book.bestBid, 3)} / 卖一 ${fmtUsd(book.bestAsk, 3)}</span>
        </div>
        <div class="ob-grid">
          <div>
            ${book.top5Bids.map((b) => `<div class="ob-row bid mono"><div class="ob-fill" style="width:${Math.round((b.usd / maxBidUsd) * 100)}%"></div><span class="pos">${fmtUsd(b.price, 3)}</span><span>${fmtCompactUsd(b.usd)}</span></div>`).join('')}
          </div>
          <div>
            ${book.top5Asks.map((a) => `<div class="ob-row ask mono"><div class="ob-fill" style="width:${Math.round((a.usd / maxAskUsd) * 100)}%"></div><span class="neg">${fmtUsd(a.price, 3)}</span><span>${fmtCompactUsd(a.usd)}</span></div>`).join('')}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-title"><span>体检要点</span></div>
        <ul class="plain-list">
          ${c.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}
        </ul>
      </div>
    </div>
  `;

  document.getElementById('checkupStarBtn').onclick = () => toggleStar(c.symbol);
}

function renderTiming(data) {
  const t = data.timingAnalysis;
  const host = document.getElementById('timingBody');
  if (!t || !host) return;

  const maxSpread = Math.max(8, ...t.sessions.map((s) => s.avgSpreadBps));
  const chartW = 720;
  const chartH = 188;
  const barW = 72;
  const gap = 56;
  const startX = 62;

  const defsSvg = t.sessions
    .map((s, idx) => {
      const isBest = s.sessionId === t.bestSessionId;
      const topC = isBest ? '#10d998' : s.color;
      return `<linearGradient id="barGrad${idx}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${topC}" stop-opacity="${isBest ? '1' : '0.88'}"/><stop offset="100%" stop-color="${topC}" stop-opacity="0.18"/></linearGradient>`;
    })
    .join('');

  const barsSvg = t.sessions
    .map((s, idx) => {
      const x = startX + idx * (barW + gap);
      const h = Math.max(12, Math.round((s.avgSpreadBps / maxSpread) * 106));
      const y = 136 - h;
      const isBest = s.sessionId === t.bestSessionId;
      const stroke = isBest ? '#10d998' : s.color;
      return `
        <g>
          <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="7" fill="url(#barGrad${idx})" stroke="${stroke}" stroke-opacity="${isBest ? '0.9' : '0.45'}" stroke-width="1" />
          <text x="${x + barW / 2}" y="${y - 8}" text-anchor="middle" fill="${isBest ? '#10d998' : '#eef4ff'}" font-size="11.5" font-weight="800">${s.avgSpreadBps} bps</text>
          <text x="${x + barW / 2}" y="156" text-anchor="middle" fill="#eef4ff" font-size="12" font-weight="700">${esc(s.sessionName)}${isBest ? ' ★' : ''}</text>
          <text x="${x + barW / 2}" y="173" text-anchor="middle" fill="#8496b5" font-size="10">${esc(s.bjRange)}</text>
        </g>`;
    })
    .join('');

  host.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>${esc(t.symbol)} 分时段滑点与下单时机（按 ${t.orderUsd}U 测算）</span>
        <span class="score-pill good">最低成本：${esc(t.bestSessionName)}</span>
      </div>
      <div class="small" style="margin-bottom:10px;color:#cdd9ec;">${esc(t.summaryText)}</div>
      <div style="overflow-x:auto;margin-bottom:10px;">
        <svg viewBox="0 0 ${chartW} ${chartH}" width="100%" style="min-width:480px;max-height:195px;">
          <defs>${defsSvg}</defs>
          <line x1="36" y1="50" x2="${chartW - 20}" y2="50" stroke="rgba(148,179,224,0.08)" stroke-dasharray="4 4" />
          <line x1="36" y1="93" x2="${chartW - 20}" y2="93" stroke="rgba(148,179,224,0.08)" stroke-dasharray="4 4" />
          <line x1="36" y1="136" x2="${chartW - 20}" y2="136" stroke="rgba(148,179,224,0.18)" stroke-width="1" />
          ${barsSvg}
        </svg>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>时段</th><th>北京时间</th><th>均价差</th><th>均深度</th><th>${t.orderUsd}U 滑点成本</th><th>样本</th></tr>
          </thead>
          <tbody>
            ${t.sessions
              .map(
                (s) => `
              <tr>
                <td><strong style="color:${s.color}">${esc(s.sessionName)}</strong>${s.sessionId === t.bestSessionId ? ' ★' : ''}</td>
                <td class="mono">${esc(s.bjRange)}</td>
                <td class="mono">${s.avgSpreadBps} bps</td>
                <td class="mono">${fmtCompactUsd(s.avgDepthUsd)}</td>
                <td class="mono">${s.estSlippageBps} bps（${fmtUsd(s.estCostUsd, 2)}）</td>
                <td class="dim small">${esc(s.sourceLabel)}</td>
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderMarket(data) {
  const watchSet = new Set(data.watchlist || []);
  const q = state.boardSearch.trim().toLowerCase();
  let rows = data.items.filter((item) => {
    if (state.hideLeveragedEtf && item.isLeveragedEtf) return false;
    if (state.boardStarOnly && !watchSet.has(item.symbol)) return false;
    if (!q) return true;
    return (
      item.symbol.toLowerCase().includes(q) ||
      item.ticker.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q)
    );
  });

  if (state.marketMode === 'spread') {
    rows = [...rows].sort((a, b) => {
      if (a.spreadFunding.dividendInfo.inAdjustmentWindow !== b.spreadFunding.dividendInfo.inAdjustmentWindow) {
        return a.spreadFunding.dividendInfo.inAdjustmentWindow ? -1 : 1;
      }
      if (a.spreadFunding.dividendInfo.hasUpcoming !== b.spreadFunding.dividendInfo.hasUpcoming) {
        return a.spreadFunding.dividendInfo.hasUpcoming ? -1 : 1;
      }
      return Math.abs(b.spreadFunding.vsUsRefPct) - Math.abs(a.spreadFunding.vsUsRefPct);
    });
  } else {
    rows = [...rows].sort((a, b) => {
      if (state.boardSort === 'volume') return b.quoteVolume24h - a.quoteVolume24h;
      if (state.boardSort === 'spread') return a.book.spreadBps - b.book.spreadBps;
      if (state.boardSort === 'volRatio') return b.volRatio - a.volRatio;
      if (state.boardSort === 'deviation') return Math.abs(b.spreadFunding.vsUsRefPct) - Math.abs(a.spreadFunding.vsUsRefPct);
      if (state.boardSort === 'change') return Math.abs(b.priceChangePercent24h) - Math.abs(a.priceChangePercent24h);
      return b.score - a.score;
    });
  }

  document.getElementById('boardShowAllLabel').textContent = `全部 ${data.items.length} 只`;
  if (!q && !state.boardShowAll && !state.boardStarOnly && rows.length > 25) {
    rows = rows.slice(0, 25);
  }

  const insight = document.getElementById('marketInsight');
  if (state.marketMode === 'spread') {
    const maxDev = [...data.items].sort((a, b) => Math.abs(b.spreadFunding.vsUsRefPct) - Math.abs(a.spreadFunding.vsUsRefPct))[0];
    const maxFund = [...data.items].sort((a, b) => Math.abs(b.spreadFunding.fundingRatePct) - Math.abs(a.spreadFunding.fundingRatePct))[0];
    const divs = data.items.filter((i) => i.spreadFunding.dividendInfo.hasUpcoming);
    insight.hidden = false;
    insight.innerHTML = `
      <span>偏离最大：<strong>${maxDev ? esc(maxDev.symbol) : '--'}</strong> <span class="mono warn-txt">${maxDev ? fmtSignedPct(maxDev.spreadFunding.vsUsRefPct) : ''}</span></span>
      <span>最高费率：<strong>${maxFund ? esc(maxFund.symbol) : '--'}</strong> <span class="mono">${maxFund ? fmtSignedPct(maxFund.spreadFunding.fundingRatePct, 4) : ''}</span></span>
      <span>近期分红调整：<strong>${divs.length > 0 ? divs.map((d) => `${d.ticker}(${d.spreadFunding.dividendInfo.statusLabel})`).join('、') : '未来 14 天暂无'}</strong></span>
    `;
  } else {
    insight.hidden = true;
  }

  const container = document.getElementById('marketContainer');
  if (state.marketMode === 'liquidity') {
    container.innerHTML = `
      <div class="table-wrap desktop-table">
        <table class="data-table">
          <thead>
            <tr><th>合约</th><th>币安价 / 24h</th><th>美股收盘 / 对比</th><th>价差</th><th>±0.2% 深度</th><th>5m 量 / 倍数</th><th>±20% 价格带余量</th><th>流动性</th></tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr data-row-sym="${esc(r.symbol)}">
                <td>
                  <button type="button" class="star-btn ${watchSet.has(r.symbol) ? 'starred' : ''}" data-row-star="${esc(r.symbol)}">${watchSet.has(r.symbol) ? '★' : '☆'}</button>
                  <strong>${esc(r.symbol)}</strong> <span class="dim small">${esc(r.name)}</span>
                  ${r.isLeveragedEtf ? `<span class="tag lev" style="margin-left:4px;">${esc(r.etfLeverageLabel)}</span>` : ''}
                </td>
                <td class="mono"><strong>${fmtUsd(r.spreadFunding.lastPrice)}</strong> <span class="small ${r.priceChangePercent24h >= 0 ? 'pos' : 'neg'}">${fmtSignedPct(r.priceChangePercent24h)}</span></td>
                <td class="mono">${fmtUsd(r.band.officialClose)} <span class="small dim">${fmtSignedPct(r.spreadFunding.vsOfficialClosePct)}</span></td>
                <td class="mono ${r.book.spreadBps <= 8 ? 'pos' : r.book.spreadBps <= 14 ? 'warn-txt' : 'neg'}">${r.book.spreadBps} bps</td>
                <td class="mono">${fmtCompactUsd(r.book.depth02.totalUsd)}</td>
                <td class="mono">${fmtCompactUsd(r.intervalVolumeUsd)} <span class="small ${r.volRatio >= 2.2 ? 'warn-txt' : 'dim'}">${r.volRatio}x</span></td>
                <td class="mono small">+${r.band.distToUpperPct}% / -${r.band.distToLowerPct}%</td>
                <td><span class="score-pill ${r.verdict}">${esc(r.liquidityGrade)}</span></td>
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>

      <div class="mobile-cards">
        ${rows
          .map(
            (r) => `
          <div class="mob-card" data-row-sym="${esc(r.symbol)}">
            <div class="mob-card-head">
              <div>
                <button type="button" class="star-btn ${watchSet.has(r.symbol) ? 'starred' : ''}" data-row-star="${esc(r.symbol)}">${watchSet.has(r.symbol) ? '★' : '☆'}</button>
                <strong>${esc(r.symbol)}</strong> <span class="dim small">${esc(r.name)}</span>
              </div>
              <span class="score-pill ${r.verdict}">${esc(r.liquidityGrade)} · ${r.book.spreadBps} bps</span>
            </div>
            <div class="mob-card-grid mono">
              <div><span class="dim">币安价：</span>${fmtUsd(r.spreadFunding.lastPrice)}</div>
              <div><span class="dim">收盘价：</span>${fmtUsd(r.band.officialClose)}</div>
              <div><span class="dim">深度：</span>${fmtCompactUsd(r.book.depth02.totalUsd)}</div>
              <div><span class="dim">放量：</span>${r.volRatio}x</div>
            </div>
          </div>`,
          )
          .join('')}
      </div>
    `;
  } else {
    container.innerHTML = `
      <div class="table-wrap desktop-table">
        <table class="data-table">
          <thead>
            <tr><th>合约</th><th>币安价</th><th>指数价 / 基差</th><th>美股参考 / 偏离</th><th>资金费率（年化）</th><th>分红调整窗口</th></tr>
          </thead>
          <tbody>
            ${rows
              .map((r) => {
                const sf = r.spreadFunding;
                const dv = sf.dividendInfo;
                return `
                <tr data-row-sym="${esc(r.symbol)}">
                  <td>
                    <button type="button" class="star-btn ${watchSet.has(r.symbol) ? 'starred' : ''}" data-row-star="${esc(r.symbol)}">${watchSet.has(r.symbol) ? '★' : '☆'}</button>
                    <strong>${esc(r.symbol)}</strong> <span class="dim small">${esc(r.name)}</span>
                  </td>
                  <td class="mono"><strong>${fmtUsd(sf.lastPrice)}</strong></td>
                  <td class="mono">${fmtUsd(sf.indexPrice)} <span class="small ${sf.vsIndexPct >= 0 ? 'pos' : 'neg'}">${fmtSignedPct(sf.vsIndexPct, 3)}</span></td>
                  <td class="mono">${fmtUsd(sf.usRefPrice)} <span class="small ${Math.abs(sf.vsUsRefPct) > 0.5 ? 'warn-txt' : 'dim'}">${fmtSignedPct(sf.vsUsRefPct)}</span></td>
                  <td class="mono">${fmtSignedPct(sf.fundingRatePct, 4)} <span class="small dim">(${fmtSignedPct(sf.annualizedPct, 1)} · ${esc(sf.fundingDirection)})</span></td>
                  <td>
                    <span class="score-pill ${dv.inAdjustmentWindow ? 'warn' : dv.hasUpcoming ? 'caution' : 'good'}">${esc(dv.statusLabel)}</span>
                    ${dv.exDateBj ? `<span class="small dim" style="margin-left:5px;">${esc(dv.exDateBj.slice(5))}</span>` : ''}
                  </td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>

      <div class="mobile-cards">
        ${rows
          .map((r) => {
            const sf = r.spreadFunding;
            const dv = sf.dividendInfo;
            return `
            <div class="mob-card" data-row-sym="${esc(r.symbol)}">
              <div class="mob-card-head">
                <div>
                  <button type="button" class="star-btn ${watchSet.has(r.symbol) ? 'starred' : ''}" data-row-star="${esc(r.symbol)}">${watchSet.has(r.symbol) ? '★' : '☆'}</button>
                  <strong>${esc(r.symbol)}</strong> <span class="dim small">${esc(r.name)}</span>
                </div>
                <span class="score-pill ${dv.inAdjustmentWindow ? 'warn' : dv.hasUpcoming ? 'caution' : 'good'}">${esc(dv.statusLabel)}</span>
              </div>
              <div class="mob-card-grid mono">
                <div><span class="dim">合约价：</span>${fmtUsd(sf.lastPrice)}</div>
                <div><span class="dim">美股偏离：</span>${fmtSignedPct(sf.vsUsRefPct)}</div>
                <div><span class="dim">指数基差：</span>${fmtSignedPct(sf.vsIndexPct, 3)}</div>
                <div><span class="dim">费率：</span>${fmtSignedPct(sf.fundingRatePct, 4)}</div>
              </div>
            </div>`;
          })
          .join('')}
      </div>
    `;
  }

  container.querySelectorAll('[data-row-star]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      toggleStar(btn.dataset.rowStar);
    };
  });

  container.querySelectorAll('[data-row-sym]').forEach((el) => {
    el.onclick = () => selectSymbol(el.dataset.rowSym, true);
  });
}

function renderAlertsPanel(data) {
  document.getElementById('baselineSessionTag').textContent = `${data.session.name} · ${data.session.bjRange}`;
  document.getElementById('alertModeNote').textContent = data.dataStatus.feishuConfigured
    ? `飞书已连通 · ≥${data.settings.signalPushMinScore || 82} 分自动推推荐，间隔 ≥20 分钟防刷屏`
    : '未填飞书机器人地址：展开下方设置填入即可实时推送';
  document.getElementById('settingsSummaryTag').textContent = data.dataStatus.feishuConfigured ? '已连通' : '待填写';

  const topRows = data.items.slice(0, 8);
  document.getElementById('baselineTableWrap').innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr><th>标的</th><th>当前 5m 量</th><th>【${esc(data.session.name)}】正常基线</th><th>放量倍数</th><th>正常波动</th></tr>
        </thead>
        <tbody>
          ${topRows
            .map(
              (r) => `
            <tr>
              <td><strong>${esc(r.ticker)}</strong> <span class="dim small">${esc(r.name)}</span></td>
              <td class="mono">${fmtCompactUsd(r.intervalVolumeUsd)}</td>
              <td class="mono">${fmtCompactUsd(r.baseline.vol5mUsd)}</td>
              <td class="mono ${r.volRatio >= 2.2 ? 'warn-txt' : ''}">${r.volRatio}x</td>
              <td class="mono">±${r.baseline.absMove5mPct}%</td>
            </tr>`,
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  const list = document.getElementById('alertsList');
  let alerts = data.recentAlerts || [];
  if (state.alertFilter !== 'all') {
    alerts = alerts.filter((a) => (a.pushCategory || 'anomaly') === state.alertFilter);
  }
  if (alerts.length === 0) {
    list.innerHTML = '<div class="empty-card">当前分类暂无推送记录。</div>';
    return;
  }

  list.innerHTML = alerts
    .map((a) => {
      const cat = a.pushCategory || 'anomaly';
      const icon = cat === 'signal' ? '🎯' : cat === 'order_watch' ? '📌' : '⚡';
      return `
      <div class="alert-row ${esc(a.anomalyType)}">
        <div class="alert-row-head">
          <div>
            <strong>${icon} ${esc(a.symbol)} · ${esc(a.anomalyLabel)}</strong>
            <span class="tag" style="margin-left:6px;">${esc(a.sessionName)}</span>
          </div>
          <span class="mono small dim">${esc(a.bjTimeText)}</span>
        </div>
        <div style="font-size:12.8px;color:#d2dff1;margin-bottom:4px;">${esc(a.reason)}</div>
        <div class="small dim mono">
          现价 ${fmtUsd(a.lastPrice)}${a.spreadBps ? ` · 价差 ${a.spreadBps} bps` : ''} ｜
          <span class="${a.deliveryStatus === 'sent' ? 'pos' : a.deliveryStatus === 'failed' ? 'neg' : 'warn-txt'}">${esc(a.deliveryMessage)}</span>
        </div>
      </div>`;
    })
    .join('');
}

function syncSettingsOnce(data) {
  if (state.settingsLoaded) return;
  state.settingsLoaded = true;
  const s = data.settings;
  state.hideLeveragedEtf = Boolean(s.hideLeveragedEtf);
  document.getElementById('sigHideLevBtn').classList.toggle('active', state.hideLeveragedEtf);
  document.getElementById('boardHideLevBtn').classList.toggle('active', state.hideLeveragedEtf);
  document.getElementById('volMultInput').value = s.volumeAlertMultiplier;
  document.getElementById('moveMultInput').value = s.priceAlertZScore;
  document.getElementById('sigMinScoreInput').value = s.signalPushMinScore || 82;
  if (s.feishuConfigured) {
    document.getElementById('feishuWebhookInput').placeholder = `已保存（${s.feishuWebhookMasked}），更换请粘贴新地址`;
  } else {
    document.getElementById('settingsDrawer').open = true;
  }
}

function renderCalendar() {
  const container = document.getElementById('calendarList');
  if (!state.calendar) return;
  let events = state.calendar.events || [];
  if (state.calCategory !== 'all') events = events.filter((e) => e.category === state.calCategory);
  if (state.calWatchedOnly) events = events.filter((e) => e.isWatched || e.category === 'macro');

  if (events.length === 0) {
    container.innerHTML = '<div class="empty-card">当前筛选下未来两周暂无常规财经事件。</div>';
    return;
  }

  const grouped = new Map();
  for (const ev of events) {
    const dayKey = ev.bjTimeText.slice(0, 13);
    if (!grouped.has(dayKey)) grouped.set(dayKey, []);
    grouped.get(dayKey).push(ev);
  }

  const nowMs = Date.now();
  let html = '';
  for (const [dayKey, dayEvents] of grouped.entries()) {
    html += `<div class="cal-day-title">北京 ${esc(dayKey)}</div>`;
    for (const ev of dayEvents) {
      const diffHours = (ev.timestampMs - nowMs) / 3600000;
      const timeStatus = diffHours < 0 ? '已过' : diffHours < 24 ? `${Math.max(1, Math.round(diffHours))}h 后` : `${Math.ceil(diffHours / 24)} 天后`;
      html += `
        <div class="cal-row">
          <div class="mono cal-time-cell"><strong>${esc(ev.bjTimeText.slice(14))}</strong> <span class="dim small">${esc(ev.etTimeText.slice(11))}</span></div>
          <span class="session-pill-sm" style="background:${ev.sessionColor}">${esc(ev.sessionName)}</span>
          <div>
            <span class="tag" style="margin-right:6px;">${esc(ev.categoryLabel)}</span>
            <strong>${esc(ev.title)}</strong>
            <div class="small dim">${esc(ev.detail)}</div>
          </div>
          <div class="mono small ${diffHours >= 0 && diffHours <= 48 ? 'warn-txt' : 'dim'}">${esc(timeStatus)}</div>
        </div>`;
    }
  }
  container.innerHTML = html;
}

function syncOrderSizeUi(usd) {
  state.orderUsd = Number(usd) || 300;
  document.getElementById('sigOrderUsdSelect').value = String(state.orderUsd);
  document.querySelectorAll('#orderSizeGroup .seg-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.usd) === state.orderUsd);
  });
}

function bindEvents() {
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.onclick = () => switchTab(btn.dataset.tab);
  });

  document.getElementById('sessionToggle').onclick = () => {
    const drawer = document.getElementById('scheduleDrawer');
    drawer.hidden = !drawer.hidden;
  };

  document.querySelectorAll('#sigDirGroup .seg-btn').forEach((btn) => {
    btn.onclick = () => {
      state.sigDir = btn.dataset.dir;
      state.sigShowAll = false;
      document.querySelectorAll('#sigDirGroup .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      if (state.snapshot) renderSignals(state.snapshot);
    };
  });

  document.querySelectorAll('#sigHorizonGroup .seg-btn').forEach((btn) => {
    btn.onclick = () => {
      state.sigHorizon = btn.dataset.horizon;
      state.sigShowAll = false;
      document.querySelectorAll('#sigHorizonGroup .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      if (state.snapshot) renderSignals(state.snapshot);
    };
  });

  document.getElementById('sigStarOnlyBtn').onclick = () => {
    state.sigStarOnly = !state.sigStarOnly;
    document.getElementById('sigStarOnlyBtn').classList.toggle('active', state.sigStarOnly);
    if (state.snapshot) renderSignals(state.snapshot);
  };

  document.getElementById('sigHideLevBtn').onclick = () => syncHideLeveraged(!state.hideLeveragedEtf);
  document.getElementById('boardHideLevBtn').onclick = () => syncHideLeveraged(!state.hideLeveragedEtf);

  document.getElementById('sigOrderUsdSelect').onchange = (e) => {
    syncOrderSizeUi(e.target.value);
    loadSnapshot();
  };

  document.getElementById('signalsMoreBtn').onclick = () => {
    state.sigShowAll = !state.sigShowAll;
    if (state.snapshot) renderSignals(state.snapshot);
  };

  document.getElementById('quickSymbolSelect').onchange = (e) => selectSymbol(e.target.value, false);

  document.querySelectorAll('#sideGroup .seg-btn').forEach((btn) => {
    btn.onclick = () => {
      state.side = btn.dataset.side;
      document.querySelectorAll('#sideGroup .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      loadSnapshot();
    };
  });

  document.querySelectorAll('#orderSizeGroup .seg-btn').forEach((btn) => {
    btn.onclick = () => {
      syncOrderSizeUi(btn.dataset.usd);
      loadSnapshot();
    };
  });

  document.querySelectorAll('#marketModeGroup .seg-btn').forEach((btn) => {
    btn.onclick = () => {
      state.marketMode = btn.dataset.mode;
      document.querySelectorAll('#marketModeGroup .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      if (state.snapshot) renderMarket(state.snapshot);
    };
  });

  document.getElementById('boardStarOnlyBtn').onclick = () => {
    state.boardStarOnly = !state.boardStarOnly;
    document.getElementById('boardStarOnlyBtn').classList.toggle('active', state.boardStarOnly);
    if (state.snapshot) renderMarket(state.snapshot);
  };

  document.getElementById('boardSearch').oninput = (e) => {
    state.boardSearch = e.target.value;
    if (state.snapshot) renderMarket(state.snapshot);
  };

  document.getElementById('boardSort').onchange = (e) => {
    state.boardSort = e.target.value;
    if (state.snapshot) renderMarket(state.snapshot);
  };

  document.getElementById('boardShowAll').onchange = (e) => {
    state.boardShowAll = e.target.checked;
    if (state.snapshot) renderMarket(state.snapshot);
  };

  document.querySelectorAll('#calFilterPills .seg-btn').forEach((pill) => {
    pill.onclick = () => {
      state.calCategory = pill.dataset.cat;
      document.querySelectorAll('#calFilterPills .seg-btn').forEach((p) => p.classList.toggle('active', p === pill));
      renderCalendar();
    };
  });

  document.getElementById('calWatchedOnly').onchange = (e) => {
    state.calWatchedOnly = e.target.checked;
    renderCalendar();
  };

  document.querySelectorAll('#alertFilterGroup .seg-btn').forEach((btn) => {
    btn.onclick = () => {
      state.alertFilter = btn.dataset.af;
      document.querySelectorAll('#alertFilterGroup .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      if (state.snapshot) renderAlertsPanel(state.snapshot);
    };
  });

  document.getElementById('settingsForm').onsubmit = async (e) => {
    e.preventDefault();
    const msg = document.getElementById('settingsMsg');
    msg.textContent = '保存中...';
    const payload = {
      volumeAlertMultiplier: Number(document.getElementById('volMultInput').value),
      priceAlertZScore: Number(document.getElementById('moveMultInput').value),
      signalPushMinScore: Number(document.getElementById('sigMinScoreInput').value || 82),
      hideLeveragedEtf: state.hideLeveragedEtf,
    };
    const wh = document.getElementById('feishuWebhookInput').value.trim();
    const sec = document.getElementById('feishuSecretInput').value.trim();
    if (wh) payload.feishuWebhookUrl = wh;
    if (sec) payload.feishuSecret = sec;

    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || '保存失败');
      msg.className = 'form-msg pos';
      msg.textContent = '配置已保存';
      document.getElementById('feishuWebhookInput').value = '';
      state.settingsLoaded = false;
      loadSnapshot();
    } catch (err) {
      msg.className = 'form-msg neg';
      msg.textContent = err.message;
    }
  };

  document.getElementById('testFeishuBtn').onclick = async () => {
    const msg = document.getElementById('settingsMsg');
    msg.className = 'form-msg dim';
    msg.textContent = '发送中...';
    try {
      const res = await fetch('/api/alerts/test-feishu', { method: 'POST' });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || '发送失败');
      msg.className = 'form-msg pos';
      msg.textContent = '测试消息已发往飞书';
    } catch (err) {
      msg.className = 'form-msg neg';
      msg.textContent = err.message;
    }
  };

  document.getElementById('simSigBtn').onclick = async () => {
    await fetch('/api/signals/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    loadSnapshot();
  };

  document.getElementById('simVolBtn').onclick = async () => {
    await fetch('/api/alerts/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: state.symbol, kind: 'volume_spike' }),
    });
    loadSnapshot();
  };
}

bindEvents();
loadSnapshot();
loadCalendar();
setInterval(loadSnapshot, 8000);
