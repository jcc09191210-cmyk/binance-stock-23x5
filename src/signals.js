import { formatBjDateTime } from './sessions.js';

function roundPrice(p) {
  const n = Number(p);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n >= 100) return Number(n.toFixed(2));
  if (n >= 10) return Number(n.toFixed(3));
  return Number(n.toFixed(4));
}

function parseBars(klines = []) {
  return klines
    .map((k) => ({
      openTime: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
      quoteVolume: Number(k[7]),
    }))
    .filter((b) => b.open > 0 && b.high > 0 && b.low > 0 && b.close > 0);
}

export function calcEMA(values, period) {
  if (!values.length) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i += 1) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

export function calcRSI(closes, period = 14) {
  if (closes.length <= period) return 50;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = closes.length - period; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  if (lossSum === 0) return 100;
  const rs = (gainSum / period) / (lossSum / period);
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

export function calcATR(bars, period = 14) {
  if (bars.length < 2) return 0;
  const start = Math.max(1, bars.length - period);
  let sum = 0;
  let count = 0;
  for (let i = start; i < bars.length; i += 1) {
    const prevClose = bars[i - 1].close;
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - prevClose),
      Math.abs(bars[i].low - prevClose),
    );
    sum += tr;
    count += 1;
  }
  return count > 0 ? sum / count : 0;
}

export function calcVWAP(bars, lookback = 32) {
  const slice = bars.slice(-lookback);
  let pv = 0;
  let v = 0;
  for (const b of slice) {
    const typical = (b.high + b.low + b.close) / 3;
    const w = b.quoteVolume > 0 ? b.quoteVolume : b.volume * typical;
    pv += typical * w;
    v += w;
  }
  return v > 0 ? pv / v : (slice[slice.length - 1]?.close || 0);
}

function findStrongOrderWall(levels, midPrice, maxDistPct = 0.65) {
  if (!levels?.length || !midPrice) return null;
  let best = null;
  for (const [price, qty] of levels.slice(0, 15)) {
    const distPct = Math.abs(((price - midPrice) / midPrice) * 100);
    if (distPct > maxDistPct) continue;
    const usd = price * qty;
    if (!best || usd > best.usd) {
      best = { price, usd: Math.round(usd) };
    }
  }
  return best;
}

function pctDiff(target, base) {
  if (!base) return 0;
  return Number((((target - base) / base) * 100).toFixed(2));
}

// C11: Derive live US market direction from QQQ and SPY perpetuals to cross-check individual stock trades.
export function computeMarketRegime(checkups = [], klinesBySymbol = new Map()) {
  const qqq = checkups.find((c) => c.symbol === 'QQQUSDT');
  const spy = checkups.find((c) => c.symbol === 'SPYUSDT');

  const evalIndex = (item) => {
    if (!item) return { changePct: 0, vsVwapPct: 0, price: 0 };
    const kl = klinesBySymbol.get(item.symbol);
    const bars15 = parseBars(kl?.k15m || []);
    const vwap = bars15.length >= 8 ? calcVWAP(bars15, 24) : item.spreadFunding.lastPrice;
    return {
      price: item.spreadFunding.lastPrice,
      changePct: item.spreadFunding.vsOfficialClosePct || item.priceChangePercent24h || 0,
      vsVwapPct: vwap > 0 ? pctDiff(item.spreadFunding.lastPrice, vwap) : 0,
    };
  };

  const q = evalIndex(qqq);
  const s = evalIndex(spy);
  const composite = q.changePct * 0.6 + s.changePct * 0.4 + q.vsVwapPct * 0.6;

  let bias = 'neutral';
  let label = '大盘震荡';
  if (composite >= 0.45) {
    bias = 'bullish';
    label = '大盘偏强';
  } else if (composite <= -0.45) {
    bias = 'bearish';
    label = '大盘偏弱';
  }

  return {
    bias,
    label,
    qqqPrice: q.price,
    qqqChangePct: q.changePct,
    spyPrice: s.price,
    spyChangePct: s.changePct,
  };
}

// C6: Rank top active movers vs official US close (falling back to 24h move when official close is unavailable) so users see the true session leaders.
export function computeOvernightMovers(checkups = [], hideLeveragedEtf = false) {
  return checkups
    .filter((c) => c.quoteVolume24h >= 10_000_000 && (!hideLeveragedEtf || !c.isLeveragedEtf))
    .map((c) => {
      const hasDistinctClose = Math.abs(c.spreadFunding.vsOfficialClosePct) >= 0.4;
      const movePct = hasDistinctClose ? c.spreadFunding.vsOfficialClosePct : c.priceChangePercent24h;
      return {
        symbol: c.symbol,
        ticker: c.ticker,
        name: c.name,
        lastPrice: c.spreadFunding.lastPrice,
        vsOfficialClosePct: movePct,
        quoteVolume24h: c.quoteVolume24h,
        isLeveragedEtf: c.isLeveragedEtf,
      };
    })
    .sort((a, b) => Math.abs(b.vsOfficialClosePct) - Math.abs(a.vsOfficialClosePct))
    .slice(0, 5);
}

// C12: Check whether a high-impact macro release (CPI/NFP/FOMC/PCE/GDP) or ticker earnings is imminent.
export function evaluateEventProtection(ticker, horizon, calendarEvents = [], nowMs = Date.now()) {
  const highMacroRe = /CPI|非农|FOMC|利率决议|PCE|GDP/i;

  for (const ev of calendarEvents) {
    const diffMin = (ev.timestampMs - nowMs) / 60_000;
    if (ev.category === 'macro' && highMacroRe.test(ev.title || '') && diffMin >= -30 && diffMin <= 120) {
      return {
        blocked: true,
        penalty: 12,
        warning: `距【${ev.title}】仅剩 ${Math.max(1, Math.round(diffMin))} 分钟，已自动降权并暂停推送防扫损`,
      };
    }
    if (ev.category === 'earnings' && ev.ticker === ticker) {
      const windowMin = horizon === 'swing' ? 24 * 60 : 12 * 60;
      if (diffMin >= -60 && diffMin <= windowMin) {
        const hrs = Math.max(1, Math.round(diffMin / 60));
        return {
          blocked: true,
          penalty: 12,
          warning: `${ticker} ${diffMin <= 0 ? '刚发布财报' : `${hrs}小时内发布财报`}，已降权并暂停自动推送防剧烈跳空`,
        };
      }
    }
  }

  const upcoming = calendarEvents.find(
    (ev) =>
      ev.ticker === ticker &&
      (ev.category === 'earnings' || ev.category === 'dividend') &&
      ev.timestampMs >= nowMs &&
      ev.timestampMs <= nowMs + 72 * 3600 * 1000,
  );
  if (upcoming) {
    return {
      blocked: false,
      penalty: 0,
      warning: `临近事件：${upcoming.bjTimeText}（${upcoming.sessionName}）${upcoming.title}`,
    };
  }
  return { blocked: false, penalty: 0, warning: null };
}

// C8, C11, C12: Compute concrete USD profit/loss for user's typical order amount and safe maximum leverage.
export function computePositionSizing(orderUsd, tp1Pct, tp2Pct, slPct, isLeveragedEtf, etfLeverageMult = 1) {
  const notional = Math.max(50, Number(orderUsd) || 300);
  const slAbs = Math.max(0.25, Math.abs(slPct));
  const estProfitUsd1 = Number(((Math.abs(tp1Pct) / 100) * notional).toFixed(2));
  const estProfitUsd2 = Number(((Math.abs(tp2Pct) / 100) * notional).toFixed(2));
  const estLossUsd = Number(((slAbs / 100) * notional).toFixed(2));

  const rawMaxLev = Math.floor(35 / (slAbs * (isLeveragedEtf ? Math.max(2, etfLeverageMult) : 1)));
  const cap = isLeveragedEtf ? 2 : 10;
  const suggestedMaxLeverage = Math.max(1, Math.min(cap, rawMaxLev));

  return {
    orderUsd: notional,
    estProfitUsd1,
    estProfitUsd2,
    estLossUsd,
    suggestedMaxLeverage,
  };
}

function finalizeCandidate({
  checkup,
  session,
  direction,
  horizon,
  strategyName,
  entryLow,
  entryHigh,
  tp1,
  tp2,
  sl,
  rawScore,
  coreReason,
  levelReason,
  chartPoints,
  marketRegime,
  calendarEvents,
  now,
}) {
  const isLong = direction === 'long';
  const cur = checkup.spreadFunding.lastPrice;
  const maxEntryDist = horizon === 'intraday' ? 0.018 : 0.032;
  let eLow = roundPrice(Math.min(entryLow, entryHigh));
  let eHigh = roundPrice(Math.max(entryLow, entryHigh));
  if (isLong && eLow < cur * (1 - maxEntryDist)) {
    eLow = roundPrice(cur * (1 - maxEntryDist * 0.85));
    eHigh = roundPrice(Math.min(cur, Math.max(eLow, cur * 0.998)));
  } else if (!isLong && eHigh > cur * (1 + maxEntryDist)) {
    eHigh = roundPrice(cur * (1 + maxEntryDist * 0.85));
    eLow = roundPrice(Math.max(cur, Math.min(eHigh, cur * 1.002)));
  }
  const entryMid = roundPrice((eLow + eHigh) / 2);
  let rSl = roundPrice(sl);
  let rTp1 = roundPrice(tp1);
  let rTp2 = roundPrice(tp2);

  const maxTp1Mult = horizon === 'intraday' ? 0.075 : 0.135;
  const maxTp2Mult = horizon === 'intraday' ? 0.115 : 0.21;

  if (isLong) {
    if (rSl >= entryMid) return null;
    const risk = entryMid - rSl;
    const minRisk = entryMid * (horizon === 'intraday' ? 0.005 : 0.015);
    const maxRisk = entryMid * (horizon === 'intraday' ? 0.032 : 0.055);
    if (risk < minRisk) rSl = roundPrice(entryMid - minRisk);
    else if (risk > maxRisk) rSl = roundPrice(entryMid - maxRisk);
    const adjRisk = entryMid - rSl;
    const minRr = horizon === 'intraday' ? 1.6 : 1.8;
    const maxTp1 = roundPrice(Math.min(entryMid * (1 + maxTp1Mult), entryMid + adjRisk * 3.8));
    const maxTp2 = roundPrice(Math.min(entryMid * (1 + maxTp2Mult), entryMid + adjRisk * 5.4));
    if (rTp1 < entryMid + adjRisk * minRr) rTp1 = roundPrice(entryMid + adjRisk * minRr);
    if (rTp1 > maxTp1) rTp1 = maxTp1;
    if (rTp2 < rTp1 + adjRisk * 0.75) rTp2 = roundPrice(rTp1 + adjRisk * 0.9);
    if (rTp2 > maxTp2) rTp2 = Math.max(roundPrice(rTp1 + adjRisk * 0.5), maxTp2);
  } else {
    if (rSl <= entryMid) return null;
    const risk = rSl - entryMid;
    const minRisk = entryMid * (horizon === 'intraday' ? 0.005 : 0.015);
    const maxRisk = entryMid * (horizon === 'intraday' ? 0.032 : 0.055);
    if (risk < minRisk) rSl = roundPrice(entryMid + minRisk);
    else if (risk > maxRisk) rSl = roundPrice(entryMid + maxRisk);
    const adjRisk = rSl - entryMid;
    const minRr = horizon === 'intraday' ? 1.6 : 1.8;
    const maxTp1 = roundPrice(Math.max(entryMid * (1 - maxTp1Mult), entryMid - adjRisk * 3.8));
    const maxTp2 = roundPrice(Math.max(entryMid * (1 - maxTp2Mult), entryMid - adjRisk * 5.4));
    if (rTp1 > entryMid - adjRisk * minRr) rTp1 = roundPrice(entryMid - adjRisk * minRr);
    if (rTp1 < maxTp1) rTp1 = maxTp1;
    if (rTp2 > rTp1 - adjRisk * 0.75) rTp2 = roundPrice(rTp1 - adjRisk * 0.9);
    if (rTp2 < maxTp2) rTp2 = Math.min(roundPrice(rTp1 - adjRisk * 0.5), maxTp2);
  }

  const riskAbs = Math.abs(entryMid - rSl);
  const reward1Abs = Math.abs(rTp1 - entryMid);
  if (riskAbs <= 0 || reward1Abs <= 0) return null;
  const rr = Number((reward1Abs / riskAbs).toFixed(2));
  if (rr < (horizon === 'intraday' ? 1.55 : 1.75)) return null;

  const sf = checkup.spreadFunding;
  const bk = checkup.book;

  // C11, C12: Score combining R:R, liquidity, funding/basis edge, QQQ/SPY regime alignment, and event protection.
  let score = rawScore;
  if (rr >= 2.5) score += 5;
  else if (rr >= 2.0) score += 2;

  if (bk.spreadBps <= 3) score += 3;
  else if (bk.spreadBps <= 8) score += 1;
  else if (bk.spreadBps > 15) score -= 8;

  if (checkup.quoteVolume24h >= 80_000_000) score += 3;
  else if (checkup.quoteVolume24h >= 25_000_000) score += 1;

  if (isLong && sf.fundingRatePct < -0.005) score += 3;
  if (!isLong && sf.fundingRatePct > 0.01) score += 3;
  if (isLong && sf.vsIndexPct <= -0.25) score += 3;
  if (!isLong && sf.vsIndexPct >= 0.35) score += 3;
  if (session.id === 'PAUSE' || session.id === 'WEEKEND') score -= 5;

  let regimeAlignment = 'neutral';
  let regimeNote = null;
  if (marketRegime && checkup.symbol !== 'QQQUSDT' && checkup.symbol !== 'SPYUSDT') {
    const aligned =
      (isLong && marketRegime.bias === 'bullish') || (!isLong && marketRegime.bias === 'bearish');
    const counter =
      (isLong && marketRegime.bias === 'bearish') || (!isLong && marketRegime.bias === 'bullish');
    if (aligned) {
      regimeAlignment = 'aligned';
      score += 4;
      regimeNote = `顺大盘（${marketRegime.label}）`;
    } else if (counter) {
      regimeAlignment = 'counter';
      score -= 4;
      regimeNote = `逆大盘操作（当前${marketRegime.label}，注意控仓）`;
    }
  }

  const eventGuard = evaluateEventProtection(checkup.ticker, horizon, calendarEvents, now.getTime());
  score -= eventGuard.penalty;

  score = Math.max(40, Math.min(94, Math.round(score)));
  const confidenceLabel = score >= 82 ? '高把握' : score >= 70 ? '值得关注' : '观察候补';

  const distPct = pctDiff(entryMid, cur);
  const absDist = Math.abs(distPct);
  const entryActionText = absDist <= 0.18
    ? `现价附近挂限价（$${eLow}–$${eHigh}）`
    : isLong && entryMid < cur
      ? `回踩 $${eLow}–$${eHigh} 挂限价接多`
      : !isLong && entryMid > cur
        ? `反抽 $${eLow}–$${eHigh} 挂限价接空`
        : `在 $${eLow}–$${eHigh} 分批挂限价`;

  // C11: Express TP as positive expected profit (%) and SL as negative risk (%) for both long and short trades.
  const tp1Pct = Number(Math.abs(pctDiff(rTp1, entryMid)).toFixed(2));
  const tp2Pct = Number(Math.abs(pctDiff(rTp2, entryMid)).toFixed(2));
  const slPct = Number((-Math.abs(pctDiff(rSl, entryMid))).toFixed(2));

  const sizing = computePositionSizing(bk.orderUsd, tp1Pct, tp2Pct, slPct, checkup.isLeveragedEtf, checkup.etfLeverageMult);

  const fundEdge =
    sf.fundingRatePct === 0
      ? '费率 0%'
      : (isLong && sf.fundingRatePct < 0) || (!isLong && sf.fundingRatePct > 0)
        ? `费率 ${sf.fundingRatePct > 0 ? '+' : ''}${sf.fundingRatePct}%（顺费率）`
        : `费率 ${sf.fundingRatePct > 0 ? '+' : ''}${sf.fundingRatePct}%（${sf.fundingDirection}）`;

  const basisNote = Math.abs(sf.vsIndexPct) >= 0.15
    ? `指数偏离 ${sf.vsIndexPct >= 0 ? '+' : ''}${sf.vsIndexPct}%`
    : '贴近指数';

  const summaryReason = `${coreReason} ${levelReason}`;
  const executionReason = `【${session.name}】价差 ${bk.spreadBps} bps（${sizing.orderUsd}U 滑点 $${bk.estimatedCostUsd.toFixed(2)}），${basisNote}，${fundEdge}${regimeAlignment === 'aligned' ? `，${regimeNote}` : ''}。`;

  const reasons = [summaryReason, executionReason];
  const warnings = [];
  if (checkup.isLeveragedEtf) {
    warnings.push(`内置杠杆 ETF（${checkup.etfLeverageLabel}）：请勿叠加高倍合约杠杆，建议 ≤${sizing.suggestedMaxLeverage}x。`);
  }
  if (regimeAlignment === 'counter' && regimeNote) {
    warnings.push(regimeNote);
  }
  if (eventGuard.warning) {
    warnings.push(eventGuard.warning);
  }
  if (sf.dividendInfo?.inAdjustmentWindow) {
    warnings.push(`美股除息调整窗口中，预计触发特殊分红费率 ${sf.dividendInfo.specialFundingPct ?? ''}%（空头付多头）。`);
  }

  return {
    id: `sig-${checkup.symbol}-${horizon}-${direction}`,
    dedupeKey: `sig|${checkup.symbol}|${horizon}|${direction}`,
    symbol: checkup.symbol,
    ticker: checkup.ticker,
    name: checkup.name,
    sector: checkup.sector,
    assetKind: checkup.assetKind || 'stock',
    isLeveragedEtf: Boolean(checkup.isLeveragedEtf),
    etfLeverageLabel: checkup.etfLeverageLabel || null,
    direction,
    directionLabel: isLong ? '做多' : '做空',
    horizon,
    horizonLabel: horizon === 'intraday' ? '日内短线' : '几天波段',
    holdText: horizon === 'intraday' ? '数十分钟至数小时' : '1 至 5 天',
    strategyName,
    score,
    confidenceLabel,
    regimeAlignment,
    eventBlocked: eventGuard.blocked,
    currentPrice: cur,
    entryPrice: entryMid,
    entryLow: eLow,
    entryHigh: eHigh,
    entryDistancePct: distPct,
    entryActionText,
    tp1: rTp1,
    tp1Pct,
    tp2: rTp2,
    tp2Pct,
    sl: rSl,
    slPct,
    riskRewardRatio: rr,
    sizing,
    spreadBps: bk.spreadBps,
    estimatedCostUsd: bk.estimatedCostUsd,
    orderUsd: sizing.orderUsd,
    fundingRatePct: sf.fundingRatePct,
    vsIndexPct: sf.vsIndexPct,
    vsOfficialClosePct: sf.vsOfficialClosePct,
    quoteVolume24h: checkup.quoteVolume24h,
    sessionId: session.id,
    sessionName: session.name,
    bjRange: session.bjRange,
    bjTimeText: formatBjDateTime(now),
    chartPoints: (chartPoints || []).slice(-36),
    reasons,
    warnings,
    timestampMs: now.getTime(),
  };
}

// C11, C12: Generate bidirectional intraday and multi-day swing price recommendations across liquid Binance US stock perpetuals.
export function generateTradeRecommendations(checkups, klinesBySymbol, session, calendarEvents = [], now = new Date(), marketRegime = null) {
  const regime = marketRegime || computeMarketRegime(checkups, klinesBySymbol);
  const candidates = [];

  for (const c of checkups) {
    if (c.quoteVolume24h < 1_500_000) continue;
    if (c.book.spreadBps > 25 || c.book.bestBid <= 0 || c.book.bestAsk <= 0) continue;

    const kl = klinesBySymbol.get(c.symbol);
    const bars15 = parseBars(kl?.k15m || []);
    const bars4h = parseBars(kl?.k4h || []);
    const cur = c.spreadFunding.lastPrice;
    if (!cur || bars15.length < 24) continue;

    const closes15 = bars15.map((b) => b.close);
    const rsi15 = calcRSI(closes15, 14);
    const ema20_15 = calcEMA(closes15.slice(-48), 20);
    const ema50_15 = calcEMA(closes15.slice(-80), 50);
    const atr15 = calcATR(bars15, 14) || cur * 0.006;
    const vwap15 = calcVWAP(bars15, 32);
    const recent15 = bars15.slice(-24);
    const high15 = Math.max(...recent15.map((b) => b.high));
    const low15 = Math.min(...recent15.map((b) => b.low));
    const vwapDistAtr = atr15 > 0 ? (cur - vwap15) / atr15 : 0;
    const sf = c.spreadFunding;

    const bidWall = findStrongOrderWall(c.book.top5Bids.map((x) => [x.price, x.usd / x.price]), cur);
    const askWall = findStrongOrderWall(c.book.top5Asks.map((x) => [x.price, x.usd / x.price]), cur);

    const intradaySetups = [];

    if (rsi15 <= 38 || vwapDistAtr <= -1.15 || (cur - low15 <= atr15 * 0.9 && sf.vsIndexPct <= 0.15)) {
      const anchor = bidWall ? Math.min(c.book.bestBid, bidWall.price) : c.book.bestBid;
      const eLow = Math.max(low15, anchor - atr15 * 0.35);
      const eHigh = Math.min(cur, c.book.bestBid);
      const sl = Math.min(low15, eLow) - atr15 * 0.75;
      const tp1 = Math.max(vwap15, eHigh + atr15 * 1.6);
      const tp2 = Math.max((vwap15 + high15) / 2, eHigh + atr15 * 2.7);
      const strength = 58 + (rsi15 <= 26 ? 14 : rsi15 <= 32 ? 9 : 4) + (vwapDistAtr <= -1.7 ? 8 : vwapDistAtr <= -1.25 ? 4 : 1);

      const cand = finalizeCandidate({
        checkup: c, session, direction: 'long', horizon: 'intraday', strategyName: '日内超跌回踩做多',
        entryLow: eLow, entryHigh: eHigh, tp1, tp2, sl, rawScore: strength,
        coreReason: `低于日内均价 $${roundPrice(vwap15)} 约 ${Math.abs(pctDiff(cur, vwap15))}%，短周期超卖（${rsi15}），具备反抽修复空间。`,
        levelReason: `下方支撑 $${roundPrice(low15)}${bidWall ? `，盘口 $${roundPrice(bidWall.price)} 有 $${bidWall.usd.toLocaleString()} 买盘托单` : ''}。`,
        chartPoints: closes15, marketRegime: regime, calendarEvents, now,
      });
      if (cand) intradaySetups.push(cand);
    }

    if (rsi15 >= 62 || vwapDistAtr >= 1.15 || sf.vsIndexPct >= 0.45) {
      const anchor = askWall ? Math.max(c.book.bestAsk, askWall.price) : c.book.bestAsk;
      const eLow = Math.max(cur, c.book.bestAsk);
      const eHigh = Math.min(high15, anchor + atr15 * 0.35);
      const sl = Math.max(high15, eHigh) + atr15 * 0.75;
      const tp1 = Math.min(vwap15, eLow - atr15 * 1.6);
      const tp2 = Math.min((vwap15 + low15) / 2, eLow - atr15 * 2.7);
      const strength = 58 + (rsi15 >= 74 ? 14 : rsi15 >= 68 ? 9 : 4) + (sf.vsIndexPct >= 0.6 ? 8 : vwapDistAtr >= 1.7 ? 7 : 2);

      const cand = finalizeCandidate({
        checkup: c, session, direction: 'short', horizon: 'intraday', strategyName: sf.vsIndexPct >= 0.45 ? '高溢价回归做空' : '日内冲高遇阻做空',
        entryLow: eLow, entryHigh: eHigh, tp1, tp2, sl, rawScore: strength,
        coreReason: sf.vsIndexPct >= 0.45
          ? `合约相对指数溢价 +${sf.vsIndexPct}% 且高于日内均价 $${roundPrice(vwap15)}，溢价回吐压力大。`
          : `高于日内均价 $${roundPrice(vwap15)} 约 +${Math.abs(pctDiff(cur, vwap15))}%，短周期偏热（${rsi15}），逼近上方阻力。`,
        levelReason: `上方阻力 $${roundPrice(high15)}${askWall ? `，盘口 $${roundPrice(askWall.price)} 压单 $${askWall.usd.toLocaleString()}` : ''}。`,
        chartPoints: closes15, marketRegime: regime, calendarEvents, now,
      });
      if (cand) intradaySetups.push(cand);
    }

    if (c.volRatio >= 1.75 && ema20_15 > ema50_15 && cur >= high15 - atr15 * 0.65 && rsi15 < 76) {
      const pivot = Math.min(cur, high15 - atr15 * 0.2);
      const cand = finalizeCandidate({
        checkup: c, session, direction: 'long', horizon: 'intraday', strategyName: `${session.name}放量突破做多`,
        entryLow: pivot - atr15 * 0.25, entryHigh: c.book.bestBid, tp1: cur + atr15 * 2.0, tp2: cur + atr15 * 3.2, sl: pivot - atr15 * 1.15,
        rawScore: 62 + Math.min(14, Math.round((c.volRatio - 1.5) * 6)),
        coreReason: `【${session.name}】5m 成交量放大至平时 ${c.volRatio}x，均线多头排列并逼近突破 $${roundPrice(high15)}。`,
        levelReason: `优先回踩挂限价跟进，避免追高吃滑点。`,
        chartPoints: closes15, marketRegime: regime, calendarEvents, now,
      });
      if (cand) intradaySetups.push(cand);
    }

    if (c.volRatio >= 1.75 && ema20_15 < ema50_15 && cur <= low15 + atr15 * 0.65 && rsi15 > 24) {
      const pivot = Math.max(cur, low15 + atr15 * 0.2);
      const cand = finalizeCandidate({
        checkup: c, session, direction: 'short', horizon: 'intraday', strategyName: `${session.name}放量破位做空`,
        entryLow: c.book.bestAsk, entryHigh: pivot + atr15 * 0.25, tp1: cur - atr15 * 2.0, tp2: cur - atr15 * 3.2, sl: pivot + atr15 * 1.15,
        rawScore: 62 + Math.min(14, Math.round((c.volRatio - 1.5) * 6)),
        coreReason: `【${session.name}】5m 成交量放大至平时 ${c.volRatio}x，均线空头排列并测试跌破 $${roundPrice(low15)}。`,
        levelReason: `优先反抽破位口挂限价做空，避免追空吃滑点。`,
        chartPoints: closes15, marketRegime: regime, calendarEvents, now,
      });
      if (cand) intradaySetups.push(cand);
    }

    if (intradaySetups.length > 0) {
      intradaySetups.sort((a, b) => b.score - a.score);
      candidates.push(intradaySetups[0]);
    }

    if (bars4h.length >= 30) {
      const closes4h = bars4h.map((b) => b.close);
      const rsi4h = calcRSI(closes4h, 14);
      const ema20_4h = calcEMA(closes4h.slice(-60), 20);
      const ema50_4h = calcEMA(closes4h.slice(-90), 50);
      const atr4h = calcATR(bars4h, 14) || cur * 0.022;
      const recent4h = bars4h.slice(-48);
      const swingHigh = Math.max(...recent4h.map((b) => b.high));
      const swingLow = Math.min(...recent4h.map((b) => b.low));
      const swingSetups = [];

      const distToSupport4h = (cur - swingLow) / atr4h;
      const distToResist4h = (swingHigh - cur) / atr4h;
      const nearEma20 = Math.abs(cur - ema20_4h) <= atr4h * 0.95;

      if ((ema20_4h >= ema50_4h * 0.992 && (nearEma20 || distToSupport4h <= 1.35) && rsi4h <= 60) || rsi4h <= 34) {
        const refSupport = rsi4h <= 34
          ? Math.max(cur * 0.982, Math.min(cur, cur - atr4h * 0.3))
          : Math.max(cur * 0.978, Math.max(swingLow, Math.min(cur, ema20_4h)));
        const eLow = Math.max(cur * 0.972, refSupport - atr4h * 0.25);
        const eHigh = Math.min(cur, refSupport + atr4h * 0.2);
        const sl = Math.max(eLow - atr4h * 1.35, Math.min(swingLow, eLow) - atr4h * 0.45);
        const tp1 = Math.max(ema20_4h, Math.min(swingHigh, cur + atr4h * 2.2));
        const tp2 = Math.max(swingHigh, cur + atr4h * 3.4);
        const strength = 58 + (rsi4h <= 30 ? 12 : ema20_4h > ema50_4h ? 7 : 3) + (distToSupport4h <= 0.85 ? 6 : 2);

        const cand = finalizeCandidate({
          checkup: c, session, direction: 'long', horizon: 'swing', strategyName: rsi4h <= 34 ? '多日超跌抄底波段' : '多日趋势支撑做多',
          entryLow: eLow, entryHigh: eHigh, tp1, tp2, sl, rawScore: strength,
          coreReason: rsi4h <= 34
            ? `4 小时级别深度超卖（${rsi4h}），短中期回撤充分，适合现价下方分批接多博波段反弹。`
            : `4 小时均线保持多头结构，价格回踩关键支撑区附近，顺势低吸。`,
          levelReason: `阶段支撑参考 $${roundPrice(swingLow)} / 上方前高 $${roundPrice(swingHigh)}。`,
          chartPoints: closes4h, marketRegime: regime, calendarEvents, now,
        });
        if (cand) swingSetups.push(cand);
      }

      if ((ema20_4h <= ema50_4h * 1.008 && (nearEma20 || distToResist4h <= 1.35) && rsi4h >= 40) || rsi4h >= 68) {
        const refResist = rsi4h >= 68
          ? Math.min(cur * 1.018, Math.max(cur, cur + atr4h * 0.3))
          : Math.min(cur * 1.022, Math.min(swingHigh, Math.max(cur, ema20_4h)));
        const eLow = Math.max(cur, refResist - atr4h * 0.2);
        const eHigh = Math.min(cur * 1.028, refResist + atr4h * 0.25);
        const sl = Math.min(eHigh + atr4h * 1.35, Math.max(swingHigh, eHigh) + atr4h * 0.45);
        const tp1 = Math.min(ema20_4h, Math.max(swingLow, cur - atr4h * 2.2));
        const tp2 = Math.min(swingLow, cur - atr4h * 3.4);
        const strength = 58 + (rsi4h >= 72 ? 12 : ema20_4h < ema50_4h ? 7 : 3) + (distToResist4h <= 0.85 ? 6 : 2);

        const cand = finalizeCandidate({
          checkup: c, session, direction: 'short', horizon: 'swing', strategyName: rsi4h >= 68 ? '多日高位超买做空' : '多日弱势压力做空',
          entryLow: eLow, entryHigh: eHigh, tp1, tp2, sl, rawScore: strength,
          coreReason: rsi4h >= 68
            ? `4 小时级别超买（${rsi4h}），短中期涨幅偏大，适合现价上方分批接空博波段回调。`
            : `4 小时均线呈空头压制，反弹至压力带附近易再次承压回落。`,
          levelReason: `上方压力参考 $${roundPrice(swingHigh)} / 下方前低 $${roundPrice(swingLow)}。`,
          chartPoints: closes4h, marketRegime: regime, calendarEvents, now,
        });
        if (cand) swingSetups.push(cand);
      }

      if (swingSetups.length > 0) {
        swingSetups.sort((a, b) => b.score - a.score);
        candidates.push(swingSetups[0]);
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score || b.quoteVolume24h - a.quoteVolume24h);
  return candidates.slice(0, 30);
}
