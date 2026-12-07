import { ORDERED_TRADING_SESSIONS, SESSIONS, etWallTimeToDate, formatBjDateTime, formatBjShort, getBjSchedule } from './sessions.js';

// C6, C7: Baseline session liquidity priors used until enough live 24h snapshots accumulate for a session.
const SESSION_PRIORS = {
  REGULAR: { spreadBps: 3.4, depthUsd: 26000, vol5mUsd: 95000, absMove5mPct: 0.32 },
  PRE_MARKET: { spreadBps: 7.0, depthUsd: 13500, vol5mUsd: 40000, absMove5mPct: 0.24 },
  AFTER_HOURS: { spreadBps: 8.4, depthUsd: 11200, vol5mUsd: 32000, absMove5mPct: 0.22 },
  OVERNIGHT: { spreadBps: 11.8, depthUsd: 8200, vol5mUsd: 22000, absMove5mPct: 0.19 },
  PAUSE: { spreadBps: 17.5, depthUsd: 5400, vol5mUsd: 13000, absMove5mPct: 0.15 },
  WEEKEND: { spreadBps: 19.5, depthUsd: 4800, vol5mUsd: 11000, absMove5mPct: 0.14 },
};

export function getSessionPrior(sessionId, baseWeight = 0.8) {
  const base = SESSION_PRIORS[sessionId] || SESSION_PRIORS.OVERNIGHT;
  const liq = 0.65 + baseWeight * 0.7;
  return {
    spreadBps: Number((base.spreadBps / liq).toFixed(2)),
    depthUsd: Math.round(base.depthUsd * baseWeight),
    vol5mUsd: Math.round(base.vol5mUsd * baseWeight * baseWeight),
    absMove5mPct: base.absMove5mPct,
  };
}

// C8: Walk the Binance perpetual order book to compute exact slippage and depth for a small order (e.g. 100-500 USD).
export function computeOrderBookMetrics(contract, orderUsd = 300, side = 'buy') {
  const safeOrderUsd = Math.max(50, Math.min(2000, Number(orderUsd) || 300));
  const bids = contract.bids || [];
  const asks = contract.asks || [];
  const bestBid = bids[0]?.[0] || contract.lastPrice || 0;
  const bestAsk = asks[0]?.[0] || contract.lastPrice || 0;
  const midPrice = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : contract.lastPrice || 0;

  const spreadUsd = bestAsk > 0 && bestBid > 0 ? Math.max(0, bestAsk - bestBid) : 0;
  const spreadPct = midPrice > 0 ? (spreadUsd / midPrice) * 100 : 0;
  const spreadBps = spreadPct * 100;

  const levels = side === 'sell' ? bids : asks;
  let remainingUsd = safeOrderUsd;
  let filledQty = 0;
  let filledUsd = 0;
  let levelsUsed = 0;

  for (const [price, qty] of levels) {
    if (price <= 0 || qty <= 0) continue;
    const levelUsd = price * qty;
    levelsUsed += 1;
    if (levelUsd >= remainingUsd) {
      filledQty += remainingUsd / price;
      filledUsd += remainingUsd;
      remainingUsd = 0;
      break;
    } else {
      filledQty += qty;
      filledUsd += levelUsd;
      remainingUsd -= levelUsd;
    }
  }

  const fullyFilled = remainingUsd <= 0.01 && filledQty > 0;
  const avgFillPrice = filledQty > 0 ? filledUsd / filledQty : (side === 'sell' ? bestBid : bestAsk);
  const bestTouch = side === 'sell' ? bestBid : bestAsk;

  const slipVsMidPct = midPrice > 0
    ? (side === 'sell' ? ((midPrice - avgFillPrice) / midPrice) * 100 : ((avgFillPrice - midPrice) / midPrice) * 100)
    : 0;
  const slipVsTouchPct = bestTouch > 0
    ? (side === 'sell' ? ((bestTouch - avgFillPrice) / bestTouch) * 100 : ((avgFillPrice - bestTouch) / bestTouch) * 100)
    : 0;

  const depthWithinPct = (pct) => {
    if (midPrice <= 0) return { bidUsd: 0, askUsd: 0, totalUsd: 0 };
    const low = midPrice * (1 - pct / 100);
    const high = midPrice * (1 + pct / 100);
    const bidUsd = bids.reduce((acc, [p, q]) => (p >= low ? acc + p * q : acc), 0);
    const askUsd = asks.reduce((acc, [p, q]) => (p <= high ? acc + p * q : acc), 0);
    return { bidUsd: Math.round(bidUsd), askUsd: Math.round(askUsd), totalUsd: Math.round(bidUsd + askUsd) };
  };

  const depth01 = depthWithinPct(0.1);
  const depth02 = depthWithinPct(0.2);
  const depth05 = depthWithinPct(0.5);
  const sideDepth02 = side === 'sell' ? depth02.bidUsd : depth02.askUsd;

  const top5Bids = bids.slice(0, 5).map(([price, qty]) => ({
    price,
    qty,
    usd: Math.round(price * qty),
  }));
  const top5Asks = asks.slice(0, 5).map(([price, qty]) => ({
    price,
    qty,
    usd: Math.round(price * qty),
  }));

  return {
    orderUsd: safeOrderUsd,
    side,
    bestBid,
    bestAsk,
    midPrice,
    spreadUsd: Number(spreadUsd.toFixed(4)),
    spreadPct: Number(spreadPct.toFixed(4)),
    spreadBps: Number(spreadBps.toFixed(2)),
    avgFillPrice: Number(avgFillPrice.toFixed(4)),
    slipVsMidBps: Number(Math.max(0, slipVsMidPct * 100).toFixed(2)),
    slipVsTouchBps: Number(Math.max(0, slipVsTouchPct * 100).toFixed(2)),
    estimatedCostUsd: Number(((Math.max(0, slipVsMidPct) / 100) * safeOrderUsd).toFixed(3)),
    levelsUsed,
    fullyFilled,
    depth01,
    depth02,
    depth05,
    depthCoverageMultiple: Number((sideDepth02 / safeOrderUsd).toFixed(1)),
    top5Bids,
    top5Asks,
  };
}

// C6, C7: Compute Nasdaq 23/5 overnight +-20% price band from official close and after-hours reference price.
export function computePriceBand(lastPrice, nasdaqQuote) {
  const officialClose = nasdaqQuote?.officialClose || lastPrice || 0;
  const afterHoursRef = nasdaqQuote?.afterHoursRef || officialClose;
  const refHigh = Math.max(officialClose, afterHoursRef);
  const refLow = Math.min(officialClose, afterHoursRef);
  const upperBand = Number((refHigh * 1.2).toFixed(2));
  const lowerBand = Number((refLow * 0.8).toFixed(2));

  const distToUpperPct = lastPrice > 0 ? Number((((upperBand - lastPrice) / lastPrice) * 100).toFixed(2)) : 0;
  const distToLowerPct = lastPrice > 0 ? Number((((lastPrice - lowerBand) / lastPrice) * 100).toFixed(2)) : 0;
  const span = upperBand - lowerBand;
  const positionPct = span > 0 ? Math.max(0, Math.min(100, Number((((lastPrice - lowerBand) / span) * 100).toFixed(1)))) : 50;

  return {
    officialClose,
    afterHoursRef,
    upperBand,
    lowerBand,
    distToUpperPct,
    distToLowerPct,
    positionPct,
    nearBoundary: distToUpperPct <= 3 || distToLowerPct <= 3,
  };
}

// C6: Compute Binance perpetual vs Binance index price and public US stock close/reference price, plus funding and dividend adjustment window.
export function computeSpreadAndFunding(contract, nasdaqQuote, orderUsd = 300, now = new Date()) {
  const lastPrice = contract.lastPrice || 0;
  const indexPrice = contract.indexPrice || lastPrice;
  const usOfficialClose = nasdaqQuote?.officialClose || indexPrice;
  const usRefPrice = nasdaqQuote?.usRefPrice || usOfficialClose;

  const vsIndexPct = indexPrice > 0 ? Number((((lastPrice - indexPrice) / indexPrice) * 100).toFixed(3)) : 0;
  const vsOfficialClosePct = usOfficialClose > 0 ? Number((((lastPrice - usOfficialClose) / usOfficialClose) * 100).toFixed(2)) : 0;
  const vsUsRefPct = usRefPrice > 0 ? Number((((lastPrice - usRefPrice) / usRefPrice) * 100).toFixed(2)) : 0;

  const fundingRate = contract.lastFundingRate || 0;
  const fundingRatePct = Number((fundingRate * 100).toFixed(4));
  const annualizedPct = Number((fundingRate * 3 * 365 * 100).toFixed(1));
  const fundingCostUsd = Number((Math.abs(fundingRate) * orderUsd).toFixed(4));
  const fundingDirection = fundingRate > 0 ? '多头付空头' : fundingRate < 0 ? '空头付多头' : '持平';

  const nextFundingBj = contract.nextFundingTime > 0
    ? formatBjShort(new Date(contract.nextFundingTime))
    : '按周期结算';

  let dividendInfo = {
    hasUpcoming: false,
    statusLabel: '近期无除息',
    exDateBj: null,
    adjStartBj: null,
    amountUsd: null,
    specialFundingPct: null,
    inAdjustmentWindow: false,
    daysUntilEx: null,
  };

  if (nasdaqQuote?.dividend?.exDateParsed) {
    const p = nasdaqQuote.dividend.exDateParsed;
    const exDate = etWallTimeToDate(p.year, p.month, p.day, 9, 30);
    const adjStart = new Date(exDate.getTime() - 86400 * 1000);
    const daysUntilEx = Number(((exDate.getTime() - now.getTime()) / 86400000).toFixed(1));
    const amountUsd = nasdaqQuote.dividend.amountUsd;
    const specialFundingPct = amountUsd && contract.markPrice > 0
      ? Number((-(amountUsd / contract.markPrice) * 100).toFixed(3))
      : null;

    const inAdjustmentWindow = daysUntilEx >= -0.5 && daysUntilEx <= 1.5;
    const isSoon = daysUntilEx > 1.5 && daysUntilEx <= 14;
    const isRecent = daysUntilEx < -0.5 && daysUntilEx >= -7;

    dividendInfo = {
      hasUpcoming: inAdjustmentWindow || isSoon,
      statusLabel: inAdjustmentWindow
        ? '分红调整窗口中'
        : isSoon
          ? `${Math.ceil(daysUntilEx)} 天后除息`
          : isRecent
            ? '近期刚除息'
            : '近期无除息',
      exDateBj: formatBjDateTime(exDate),
      adjStartBj: formatBjDateTime(adjStart),
      amountUsd,
      specialFundingPct,
      inAdjustmentWindow,
      daysUntilEx,
    };
  }

  return {
    lastPrice,
    markPrice: contract.markPrice || lastPrice,
    indexPrice,
    usOfficialClose,
    usRefPrice,
    vsIndexPct,
    vsOfficialClosePct,
    vsUsRefPct,
    fundingRatePct,
    annualizedPct,
    fundingCostUsd,
    fundingDirection,
    nextFundingBj,
    nextFundingTime: contract.nextFundingTime,
    dividendInfo,
  };
}

export function getEffectiveSessionBaseline(symbolMeta, sessionId, store, klineBaseline = null) {
  const prior = getSessionPrior(sessionId, symbolMeta.baseWeight);
  const bucket = store?.getSessionStats(symbolMeta.symbol)?.[sessionId];
  const baseVol = klineBaseline?.vol5mUsd > 0 ? klineBaseline.vol5mUsd : prior.vol5mUsd;
  const baseMove = klineBaseline?.absMove5mPct > 0 ? klineBaseline.absMove5mPct : prior.absMove5mPct;

  if (!bucket || bucket.count === 0) {
    return {
      ...prior,
      vol5mUsd: baseVol,
      absMove5mPct: baseMove,
      sampleCount: klineBaseline?.barsCount || 0,
      sourceLabel: klineBaseline?.barsCount
        ? `币安近24h ${klineBaseline.barsCount} 根实盘K线 + 盘口采集中`
        : '初始基线（持续采集中）',
    };
  }

  const liveWeight = Math.min(1, bucket.count / 12);
  const avgSpread = bucket.sumSpreadBps / bucket.count;
  const avgDepth = bucket.sumDepthUsd / bucket.count;
  const avgVol = bucket.sumIntervalVolUsd / bucket.count;
  const avgMove = bucket.sumAbsReturnPct / bucket.count;

  return {
    spreadBps: Number((avgSpread * liveWeight + prior.spreadBps * (1 - liveWeight)).toFixed(2)),
    depthUsd: Math.round(avgDepth * liveWeight + prior.depthUsd * (1 - liveWeight)),
    vol5mUsd: Math.round(avgVol * liveWeight + baseVol * (1 - liveWeight)),
    absMove5mPct: Number((avgMove * liveWeight + baseMove * (1 - liveWeight)).toFixed(3)),
    sampleCount: bucket.count,
    sourceLabel: bucket.count >= 12 ? `实盘累计 ${bucket.count} 次盘口采样` : `累计 ${bucket.count} 次实盘盘口采样`,
  };
}

// C7, C8: Pre-trade checkup combining current Nasdaq session, Binance spread, orderbook slippage for 100-500 USD, depth coverage, and basis.
export function buildPreTradeCheckup(symbolMeta, contract, nasdaqQuote, session, store, orderUsd = 300, side = 'buy', now = new Date(), klineBaseline = null) {
  const book = computeOrderBookMetrics(contract, orderUsd, side);
  const band = computePriceBand(contract.lastPrice, nasdaqQuote);
  const spreadFunding = computeSpreadAndFunding(contract, nasdaqQuote, orderUsd, now);
  const baseline = getEffectiveSessionBaseline(symbolMeta, session.id, store, klineBaseline);

  const spreadRatio = baseline.spreadBps > 0 ? Number((book.spreadBps / baseline.spreadBps).toFixed(2)) : 1;
  const volRatio = baseline.vol5mUsd > 0 ? Number((contract.intervalVolumeUsd / baseline.vol5mUsd).toFixed(2)) : 1;

  let score = 100;
  if (book.spreadBps > 18) score -= 40;
  else if (book.spreadBps > 11) score -= 24;
  else if (book.spreadBps > 6) score -= 10;

  if (book.slipVsMidBps > 15) score -= 28;
  else if (book.slipVsMidBps > 8) score -= 14;

  if (!book.fullyFilled || book.depthCoverageMultiple < 3) score -= 30;
  else if (book.depthCoverageMultiple < 10) score -= 12;

  if (Math.abs(spreadFunding.vsIndexPct) > 0.5) score -= 15;
  if (session.id === 'PAUSE' || session.id === 'WEEKEND') score -= 15;
  if (band.nearBoundary) score -= 15;

  score = Math.max(0, Math.min(100, Math.round(score)));

  let verdict = 'good';
  let verdictLabel = '适合下单';
  let headline = `当前${session.name}盘口紧凑，按 ${book.orderUsd} U ${side === 'sell' ? '卖出' : '买入'}预计滑点约 ${book.slipVsMidBps} bps（约 $${book.estimatedCostUsd.toFixed(2)}），市价或贴盘限价均可。`;

  if (score < 55) {
    verdict = 'warn';
    verdictLabel = '谨慎市价单';
    headline = `当前${session.name}盘口偏宽或深度偏薄（价差 ${book.spreadBps} bps），${book.orderUsd} U 直接吃单预计成本 $${book.estimatedCostUsd.toFixed(2)}，强烈建议拆单或挂限价单。`;
  } else if (score < 78) {
    verdict = 'caution';
    verdictLabel = '建议限价单';
    headline = `当前处于${session.name}，买卖价差 ${book.spreadBps} bps、${book.orderUsd} U 预计滑点 ${book.slipVsMidBps} bps（约 $${book.estimatedCostUsd.toFixed(2)}），贴买一/卖一挂限价单更省成本。`;
  }

  const liquidityGrade = score >= 78 ? '优' : score >= 55 ? '良' : '偏薄';

  const reasons = [
    `交易时段：当前为【${session.name}】(${session.bjRange} 北京时间)，${session.liquidityHint}`,
    `买卖价差：当前 ${book.spreadBps} bps（${book.spreadPct.toFixed(3)}%），为该时段正常水平（${baseline.spreadBps} bps）的 ${spreadRatio} 倍。`,
    `下单深度：±0.2% 内${side === 'sell' ? '买盘' : '卖盘'}深度约 $${(side === 'sell' ? book.depth02.bidUsd : book.depth02.askUsd).toLocaleString()}，可覆盖你 ${book.orderUsd} U 单笔体量的 ${book.depthCoverageMultiple} 倍。`,
    `锚定与费率：相对币安指数价偏离 ${spreadFunding.vsIndexPct >= 0 ? '+' : ''}${spreadFunding.vsIndexPct}% ，当前资金费率 ${spreadFunding.fundingRatePct >= 0 ? '+' : ''}${spreadFunding.fundingRatePct}%（${spreadFunding.fundingDirection}）。`,
  ];

  if (spreadFunding.dividendInfo.inAdjustmentWindow) {
    reasons.push(`分红提示：该标的处于美股分红除息调整窗口，币安预计触发一次性特殊分红资金费率 ${spreadFunding.dividendInfo.specialFundingPct ?? ''}%。`);
  }
  if (band.nearBoundary) {
    reasons.push(`价格带警示：当前价距纳斯达克夜盘 ±20% 价格带边界不足 3%，注意剧烈波动风险。`);
  }

  return {
    symbol: symbolMeta.symbol,
    ticker: symbolMeta.ticker,
    name: symbolMeta.name,
    enName: symbolMeta.enName,
    sector: symbolMeta.sector,
    assetKind: symbolMeta.assetKind || 'stock',
    isLeveragedEtf: Boolean(symbolMeta.isLeveragedEtf),
    etfLeverageLabel: symbolMeta.etfLeverageLabel || null,
    etfLeverageMult: symbolMeta.etfLeverageMult || 1,
    score,
    verdict,
    verdictLabel,
    liquidityGrade,
    headline,
    reasons,
    book,
    band,
    spreadFunding,
    baseline,
    spreadRatio,
    volRatio,
    intervalVolumeUsd: contract.intervalVolumeUsd,
    intervalReturnPct: contract.intervalReturnPct,
    quoteVolume24h: contract.quoteVolume24h,
    priceChangePercent24h: contract.priceChangePercent24h,
    hasFullDepth: Boolean(contract.hasFullDepth),
  };
}

// C6, C7, C8: Analyze average spread, orderbook depth, and estimated order slippage across all 5 Nasdaq 23/5 sessions.
export function buildSessionTimingAnalysis(symbolMeta, store, orderUsd = 300, now = new Date(), klineBaselineFn = null) {
  const safeOrderUsd = Math.max(50, Math.min(2000, Number(orderUsd) || 300));
  const bjSchedule = getBjSchedule(now).slots;
  const slotMap = new Map(bjSchedule.map((s) => [s.id, s]));

  const rows = ORDERED_TRADING_SESSIONS.map((sessionId) => {
    const klBase = klineBaselineFn ? klineBaselineFn(symbolMeta.symbol, sessionId) : null;
    const base = getEffectiveSessionBaseline(symbolMeta, sessionId, store, klBase);
    const meta = SESSIONS[sessionId];
    const slot = slotMap.get(sessionId);
    const halfSpreadBps = base.spreadBps / 2;
    const impactBps = base.depthUsd > 0 ? Math.min(20, (safeOrderUsd / base.depthUsd) * 20) : 10;
    const estSlippageBps = Number((halfSpreadBps + impactBps).toFixed(2));
    const estCostUsd = Number(((estSlippageBps / 10000) * safeOrderUsd).toFixed(3));

    return {
      sessionId,
      sessionName: meta.name,
      bjRange: slot?.bjRange || '',
      etRange: meta.etRange,
      color: meta.color,
      avgSpreadBps: base.spreadBps,
      avgDepthUsd: base.depthUsd,
      estSlippageBps,
      estCostUsd,
      sampleCount: base.sampleCount,
      sourceLabel: base.sourceLabel,
    };
  });

  const sortedByCost = [...rows].sort((a, b) => a.estSlippageBps - b.estSlippageBps);
  const best = sortedByCost[0];
  const worst = sortedByCost[sortedByCost.length - 1];
  const overnight = rows.find((r) => r.sessionId === 'OVERNIGHT');

  const ratioVsOvernight = best && overnight && best.avgSpreadBps > 0
    ? Number((overnight.avgSpreadBps / best.avgSpreadBps).toFixed(1))
    : 1;

  return {
    symbol: symbolMeta.symbol,
    ticker: symbolMeta.ticker,
    name: symbolMeta.name,
    orderUsd: safeOrderUsd,
    bestSessionId: best.sessionId,
    bestSessionName: best.sessionName,
    bestBjRange: best.bjRange,
    summaryText: `${symbolMeta.symbol} 在【${best.sessionName}】（北京时间 ${best.bjRange}）下单成本最低，均价差约 ${best.avgSpreadBps} bps、${safeOrderUsd} U 预计滑点约 $${best.estCostUsd.toFixed(2)}；白天夜盘（${overnight?.bjRange}）价差约为最佳时段的 ${ratioVsOvernight} 倍，【${worst.sessionName}】成本最高。`,
    sessions: rows,
  };
}
