import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { getNasdaqSession, etWallTimeToDate, formatBjDateTime } from '../src/sessions.js';
import { filterBinanceStockPerps, KNOWN_STOCK_PERPS } from '../src/symbols.js';
import { computeKlineSessionBaselines } from '../src/binance.js';
import { computeOrderBookMetrics, computePriceBand, computeSpreadAndFunding, buildPreTradeCheckup } from '../src/analytics.js';
import { evaluateSessionAnomalies, buildFeishuAnomalyCard, buildFeishuSignalCard, buildFeishuOrderWatchCard, dispatchOrderWatchAlert, evaluateAndPushSignals } from '../src/anomaly.js';
import { generateTradeRecommendations, computePositionSizing, evaluateEventProtection } from '../src/signals.js';
import { updateSignalTrackRecord, evaluateTrackedOrders } from '../src/tracker.js';
import { enrichAssetClassification } from '../src/symbols.js';
import { Store } from '../src/store.js';
import { createAppContext } from '../src/server.js';
import { fetchNasdaqCalendar } from '../src/nasdaq.js';

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsp-test-'));
  return new Store(path.join(dir, 'state.json'));
}

// C4: Only Binance TradFi US equity perpetual contracts are selected; crypto, commodities, and non-US equities are excluded.
test('C4: filterBinanceStockPerps keeps US EQUITY TRADIFI_PERPETUAL and excludes crypto, commodities, HK/TW stocks', () => {
  const result = filterBinanceStockPerps([
    { symbol: 'NVDAUSDT', baseAsset: 'NVDA', quoteAsset: 'USDT', contractType: 'TRADIFI_PERPETUAL', status: 'TRADING', underlyingType: 'EQUITY', underlyingSubType: ['TradFi'] },
    { symbol: 'XAUUSDT', baseAsset: 'XAU', quoteAsset: 'USDT', contractType: 'TRADIFI_PERPETUAL', status: 'TRADING', underlyingType: 'COMMODITY', underlyingSubType: ['TradFi'] },
    { symbol: 'XIAOMIUSDT', baseAsset: 'XIAOMI', quoteAsset: 'USDT', contractType: 'TRADIFI_PERPETUAL', status: 'TRADING', underlyingType: 'HK_EQUITY', underlyingSubType: ['TradFi'] },
    { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING', underlyingType: 'COIN', underlyingSubType: ['Layer-1'] },
    { symbol: 'TSLAUSDT', baseAsset: 'TSLA', quoteAsset: 'USDT', contractType: 'TRADIFI_PERPETUAL', status: 'TRADING', underlyingType: 'EQUITY', underlyingSubType: ['TradFi'] },
  ]);
  const syms = result.map((x) => x.symbol);
  assert.deepEqual(syms, ['NVDAUSDT', 'TSLAUSDT']);
});

// C7: Exact Nasdaq 23/5 Beijing-time sessions in both US Winter (EST) and US Summer (EDT).
test('C7: getNasdaqSession accurately classifies all 5 sessions in US Winter and Summer DST', () => {
  // Winter (EST, Dec 7 2026 Monday Beijing time):
  // 10:00 BJT = Sun 21:00 EST -> OVERNIGHT
  assert.equal(getNasdaqSession(new Date('2026-12-07T02:00:00Z')).id, 'OVERNIGHT');
  // 16:56 BJT = Mon 03:56 EST -> OVERNIGHT with cutover flag
  const cutover = getNasdaqSession(new Date('2026-12-07T08:56:00Z'));
  assert.equal(cutover.id, 'OVERNIGHT');
  assert.equal(cutover.isOvernightCutover, true);
  // 17:00 BJT = Mon 04:00 EST -> PRE_MARKET
  assert.equal(getNasdaqSession(new Date('2026-12-07T09:00:00Z')).id, 'PRE_MARKET');
  // 22:30 BJT = Mon 09:30 EST -> REGULAR
  assert.equal(getNasdaqSession(new Date('2026-12-07T14:30:00Z')).id, 'REGULAR');
  // Tue 05:00 BJT = Mon 16:00 EST -> AFTER_HOURS
  assert.equal(getNasdaqSession(new Date('2026-12-07T21:00:00Z')).id, 'AFTER_HOURS');
  // Tue 09:00 BJT = Mon 20:00 EST -> PAUSE
  assert.equal(getNasdaqSession(new Date('2026-12-08T01:00:00Z')).id, 'PAUSE');
  // Sun 20:00 BJT = Sun 07:00 EST -> WEEKEND
  assert.equal(getNasdaqSession(new Date('2026-12-06T12:00:00Z')).id, 'WEEKEND');

  // Summer DST (EDT, Jul 7 2026 Tuesday Beijing time): shifted 1 hour earlier
  // 09:00 BJT = Mon 21:00 EDT -> OVERNIGHT
  const summerOvernight = getNasdaqSession(new Date('2026-07-07T01:00:00Z'));
  assert.equal(summerOvernight.id, 'OVERNIGHT');
  assert.equal(summerOvernight.isDst, true);
  // 21:30 BJT = Tue 09:30 EDT -> REGULAR
  assert.equal(getNasdaqSession(new Date('2026-07-07T13:30:00Z')).id, 'REGULAR');

  // C7: US CPI at 08:30 EST on 2026-12-11 maps to 21:30 Beijing Time inside PRE_MARKET.
  const cpiDate = etWallTimeToDate(2026, 12, 11, 8, 30);
  assert.ok(formatBjDateTime(cpiDate).includes('2026-12-11') && formatBjDateTime(cpiDate).includes('21:30'));
  assert.equal(getNasdaqSession(cpiDate).id, 'PRE_MARKET');
});

// C6, C8: Orderbook slippage walks real levels for 100-500 USD orders and computes +-20% price band and dividend timing.
test('C6, C8: Orderbook slippage, price band, and dividend adjustment calculations', () => {
  const contract = {
    symbol: 'NVDAUSDT',
    ticker: 'NVDA',
    lastPrice: 140.0,
    markPrice: 140.05,
    indexPrice: 139.9,
    lastFundingRate: 0.0001,
    nextFundingTime: Date.parse('2026-12-07T08:00:00Z'),
    intervalVolumeUsd: 15000,
    intervalReturnPct: 0.1,
    quoteVolume24h: 12000000,
    priceChangePercent24h: 1.2,
    bids: [[139.95, 10], [139.9, 20], [139.8, 30]],
    asks: [[140.05, 1.5], [140.15, 5], [140.3, 10]],
    isSimulated: false,
  };

  const bookBuy300 = computeOrderBookMetrics(contract, 300, 'buy');
  assert.equal(bookBuy300.orderUsd, 300);
  assert.equal(bookBuy300.fullyFilled, true);
  assert.equal(bookBuy300.levelsUsed, 2);
  assert.ok(bookBuy300.avgFillPrice > 140.05 && bookBuy300.avgFillPrice < 140.15);
  assert.ok(bookBuy300.spreadBps > 6 && bookBuy300.spreadBps < 8);
  assert.ok(bookBuy300.estimatedCostUsd > 0);

  const nasdaqQuote = {
    officialClose: 138.63,
    afterHoursRef: 139.2,
    usRefPrice: 139.2,
    dividend: {
      exDateRaw: '12/07/2026',
      exDateParsed: { year: 2026, month: 12, day: 7 },
      amountUsd: 0.25,
    },
  };
  const band = computePriceBand(140.0, nasdaqQuote);
  assert.equal(band.upperBand, Number((139.2 * 1.2).toFixed(2)));
  assert.equal(band.lowerBand, Number((138.63 * 0.8).toFixed(2)));

  const sf = computeSpreadAndFunding(contract, nasdaqQuote, 300, new Date('2026-12-06T12:00:00Z'));
  assert.equal(sf.dividendInfo.inAdjustmentWindow, true);
  assert.ok(sf.dividendInfo.specialFundingPct < 0);
});

// C9: 24-hour anomaly detection normalizes strictly by current session (no overnight false positives, works at 03:00 AM BJT).
test('C9: Session-normalized anomaly detection avoids false alarms and runs 24 hours without quiet hours', async () => {
  const store = tempStore();
  const settings = store.getSettings();
  const nvdaMeta = KNOWN_STOCK_PERPS.find((s) => s.symbol === 'NVDAUSDT');

  // 03:00 BJT (Regular session) - confirm no quiet hours suppress alerts
  const lateNightDate = new Date('2026-12-07T19:00:00Z');
  const regularSession = getNasdaqSession(lateNightDate);
  assert.equal(regularSession.id, 'REGULAR');

  // Overnight session (11:00 BJT)
  const overnightDate = new Date('2026-12-07T03:00:00Z');
  const overnightSession = getNasdaqSession(overnightDate);
  assert.equal(overnightSession.id, 'OVERNIGHT');

  const normalOvernightContract = {
    symbol: 'NVDAUSDT',
    ticker: 'NVDA',
    lastPrice: 140,
    markPrice: 140,
    indexPrice: 140,
    lastFundingRate: 0.0001,
    nextFundingTime: overnightDate.getTime() + 3600000,
    intervalVolumeUsd: 24000,
    intervalReturnPct: 0.15,
    quoteVolume24h: 8000000,
    priceChangePercent24h: 0.3,
    bids: [[139.9, 20]],
    asks: [[140.1, 20]],
    isSimulated: true,
  };
  const normalCheckup = buildPreTradeCheckup(nvdaMeta, normalOvernightContract, null, overnightSession, store, 300, 'buy', overnightDate);
  const noneTriggered = await evaluateSessionAnomalies([normalCheckup], [nvdaMeta], overnightSession, store, settings, overnightDate);
  assert.equal(noneTriggered.length, 0);

  // Spike volume to 80,000 USD: still BELOW Regular baseline (95,000), yet >3.5x Overnight baseline (22,000) -> MUST trigger in Overnight!
  const spikeOvernightContract = { ...normalOvernightContract, intervalVolumeUsd: 80000 };
  const spikeCheckup = buildPreTradeCheckup(nvdaMeta, spikeOvernightContract, null, overnightSession, store, 300, 'buy', overnightDate);
  const overnightAlerts = await evaluateSessionAnomalies([spikeCheckup], [nvdaMeta], overnightSession, store, settings, overnightDate);
  assert.equal(overnightAlerts.length, 1);
  assert.equal(overnightAlerts[0].anomalyType, 'volume_spike');
  assert.equal(overnightAlerts[0].sessionId, 'OVERNIGHT');
  assert.equal(overnightAlerts[0].deliveryStatus, 'preview_t2');

  // Same 80,000 USD in Regular session -> must NOT trigger (below Regular normal 95,000)!
  const regularNormalCheckup = buildPreTradeCheckup(nvdaMeta, spikeOvernightContract, null, regularSession, store, 300, 'buy', lateNightDate);
  const regularNone = await evaluateSessionAnomalies([regularNormalCheckup], [nvdaMeta], regularSession, store, settings, lateNightDate);
  assert.equal(regularNone.length, 0);

  // 03:00 AM BJT strong price move in Regular session -> MUST trigger (no quiet hours C9)!
  const lateNightSpike = { ...normalOvernightContract, intervalReturnPct: 2.2 };
  const lateCheckup = buildPreTradeCheckup(nvdaMeta, lateNightSpike, null, regularSession, store, 300, 'buy', lateNightDate);
  const lateAlerts = await evaluateSessionAnomalies([lateCheckup], [nvdaMeta], regularSession, store, settings, lateNightDate);
  assert.equal(lateAlerts.length, 1);
  assert.equal(lateAlerts[0].anomalyType, 'price_move');

  const card = buildFeishuAnomalyCard(lateAlerts[0]);
  assert.equal(card.msg_type, 'interactive');
  assert.ok(card.card.header.title.content.includes('NVDAUSDT'));

  // C7, C9: Real 5m klines bucket accurately into separate Nasdaq 23/5 session baselines.
  const kb = computeKlineSessionBaselines([
    [Date.parse('2026-12-07T03:00:00Z'), '140', '141', '139.5', '140.2', '100', 0, '20000'],
    [Date.parse('2026-12-07T03:05:00Z'), '140.2', '141', '140', '140.4', '100', 0, '24000'],
    [Date.parse('2026-12-07T15:00:00Z'), '140', '142', '139', '141', '1000', 0, '180000'],
    [Date.parse('2026-12-07T15:05:00Z'), '141', '141.5', '140.5', '141.2', '1000', 0, '190000'],
  ]);
  assert.equal(kb.OVERNIGHT.vol5mUsd, 22000);
  assert.equal(kb.REGULAR.vol5mUsd, 180000);
});

// C5, T2: HTTP API rejects account credentials, serves public snapshot, and flags T2 honestly.
test('C5, T2: Server rejects Binance account credentials and exposes transparent T2 status', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsp-srv-'));
  const app = createAppContext({ storePath: path.join(dir, 'state.json'), disableBackground: true });
  app.cache.binanceSnapshot = {
    mode: 'live',
    error: null,
    symbols: KNOWN_STOCK_PERPS.slice(0, 2),
    coreSymbols: KNOWN_STOCK_PERPS.slice(0, 2),
    contracts: {
      NVDAUSDT: {
        symbol: 'NVDAUSDT',
        ticker: 'NVDA',
        lastPrice: 135.58,
        markPrice: 135.55,
        indexPrice: 135.22,
        lastFundingRate: 0,
        nextFundingTime: 0,
        priceChangePercent24h: -2.1,
        quoteVolume24h: 312000000,
        intervalVolumeUsd: 450000,
        intervalReturnPct: 0.2,
        bids: [[135.57, 140], [135.56, 108]],
        asks: [[135.58, 88], [135.59, 112]],
        hasFullDepth: true,
      },
      TSLAUSDT: {
        symbol: 'TSLAUSDT',
        ticker: 'TSLA',
        lastPrice: 410.37,
        markPrice: 410.35,
        indexPrice: 410.09,
        lastFundingRate: 0,
        nextFundingTime: 0,
        priceChangePercent24h: 0.4,
        quoteVolume24h: 20450000,
        intervalVolumeUsd: 120000,
        intervalReturnPct: 0.1,
        bids: [[410.36, 40], [410.35, 50]],
        asks: [[410.38, 40], [410.39, 50]],
        hasFullDepth: true,
      },
    },
    fetchedAt: Date.now(),
  };
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // C5: Reject private Binance API key submission.
    const badRes = await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: 'secret-key' }),
    });
    assert.equal(badRes.status, 400);

    // T2: Snapshot serves real live contracts and reports Feishu T2 status transparently.
    const snapRes = await fetch(`${base}/api/snapshot?symbol=NVDAUSDT&orderUsd=300&side=buy`);
    assert.equal(snapRes.status, 200);
    const snap = await snapRes.json();
    assert.equal(snap.dataStatus.accountMode, 'public_only_c5');
    assert.equal(snap.dataStatus.binanceMode, 'live');
    assert.equal(snap.dataStatus.temporaryFlags.T2, true);
    assert.equal(snap.focusCheckup.symbol, 'NVDAUSDT');
    assert.equal(snap.timingAnalysis.sessions.length, 5);

    // T2, C9: Simulated anomaly preview works end-to-end.
    const simRes = await fetch(`${base}/api/alerts/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'TSLAUSDT', kind: 'volume_spike' }),
    });
    assert.equal(simRes.status, 200);
    const simData = await simRes.json();
    assert.equal(simData.alert.symbol, 'TSLAUSDT');
    assert.equal(simData.alert.deliveryStatus, 'preview_t2');
  } finally {
    app.stopLoops();
    await new Promise((resolve) => app.server.close(resolve));
  }
});

// C10: Financial event calendar only includes standard financial categories labeled in Beijing Time and Nasdaq session.
test('C10: Calendar only contains standard financial events with Beijing Time and Nasdaq session labels', async () => {
  const result = await fetchNasdaqCalendar(KNOWN_STOCK_PERPS.slice(0, 6), {});
  const allowed = new Set(['macro', 'earnings', 'dividend', 'lockup']);
  assert.ok(result.events.length > 0, 'Expected live financial events from Nasdaq public calendar');
  for (const ev of result.events) {
    assert.ok(allowed.has(ev.category), `Unexpected category: ${ev.category}`);
    assert.match(ev.bjTimeText, /^\d{4}-\d{2}-\d{2}/);
    assert.ok(ev.sessionName.length > 0);
    assert.notEqual(ev.sessionId, 'WEEKEND', `Unexpected weekend event: ${ev.title} (${ev.bjTimeText})`);
    if (ev.category === 'lockup') {
      assert.equal(ev.sessionId, 'REGULAR', `Lockup should fall in REGULAR session: ${ev.title} (${ev.bjTimeText})`);
    }
  }
});

// C9, C11: Bidirectional intraday and multi-day swing price recommendations filter illiquid contracts, enforce entry/TP/SL order, and distinguish Feishu push cards.
test('C9, C11: Trade recommendations produce valid long/short intraday/swing prices and distinct Feishu cards', async () => {
  const store = tempStore();
  const now = new Date('2026-12-07T06:55:00Z');
  const session = getNasdaqSession(now);
  const nvdaMeta = KNOWN_STOCK_PERPS.find((s) => s.symbol === 'NVDAUSDT');
  const mstrMeta = KNOWN_STOCK_PERPS.find((s) => s.symbol === 'MSTRUSDT');
  const illiquidMeta = KNOWN_STOCK_PERPS.find((s) => s.symbol === 'OXYUSDT');

  const mkBars = (prices, stepMs) =>
    prices.map((p, i) => [
      now.getTime() - (prices.length - i) * stepMs,
      String(p),
      String(p * 1.006),
      String(p * 0.994),
      String(p),
      '1000',
      0,
      String(p * 1000),
    ]);

  // Oversold pullback prices for NVDA (Long setup)
  const nvda15 = mkBars([...Array(25).fill(142), 141.5, 140.8, 139.9, 139.1, 138.2, 137.4, 136.8, 136.2, 135.9], 15 * 60 * 1000);
  const nvda4h = mkBars([...Array(25).fill(130), ...Array(15).fill(138), 140, 141, 139, 137.5, 136.5, 136.0, 135.9], 4 * 3600 * 1000);

  // Overbought rally + premium for MSTR (Short setup)
  const mstr15 = mkBars([...Array(25).fill(60), 60.5, 61.2, 62.0, 62.8, 63.6, 64.5, 65.4, 66.1, 66.8], 15 * 60 * 1000);
  const mstr4h = mkBars([...Array(25).fill(72), ...Array(15).fill(68), 66, 65, 64, 65.2, 66.0, 66.5, 66.8], 4 * 3600 * 1000);

  const nvdaCheckup = buildPreTradeCheckup(
    nvdaMeta,
    {
      symbol: 'NVDAUSDT', ticker: 'NVDA', lastPrice: 135.9, markPrice: 135.85, indexPrice: 136.2,
      lastFundingRate: -0.0001, nextFundingTime: now.getTime() + 3600000, intervalVolumeUsd: 800000,
      intervalReturnPct: -0.4, quoteVolume24h: 280_000_000, priceChangePercent24h: -2.1,
      bids: [[135.88, 150], [135.85, 220]], asks: [[135.91, 120], [135.95, 180]], hasFullDepth: true,
    },
    { officialClose: 138.63, afterHoursRef: 138.63, usRefPrice: 138.63 },
    session, store, 300, 'buy', now,
  );

  const mstrCheckup = buildPreTradeCheckup(
    mstrMeta,
    {
      symbol: 'MSTRUSDT', ticker: 'MSTR', lastPrice: 66.8, markPrice: 66.8, indexPrice: 66.1,
      lastFundingRate: 0.0005, nextFundingTime: now.getTime() + 3600000, intervalVolumeUsd: 600000,
      intervalReturnPct: 0.8, quoteVolume24h: 210_000_000, priceChangePercent24h: 4.5,
      bids: [[66.78, 200], [66.75, 250]], asks: [[66.81, 220], [66.84, 300]], hasFullDepth: true,
    },
    { officialClose: 63.0, afterHoursRef: 63.0, usRefPrice: 63.0 },
    session, store, 300, 'sell', now,
  );

  const illiquidCheckup = buildPreTradeCheckup(
    illiquidMeta,
    {
      symbol: 'OXYUSDT', ticker: 'OXY', lastPrice: 50, markPrice: 50, indexPrice: 50,
      lastFundingRate: 0, nextFundingTime: 0, intervalVolumeUsd: 1000, intervalReturnPct: 0,
      quoteVolume24h: 200_000, priceChangePercent24h: 0, bids: [[49.8, 10]], asks: [[50.2, 10]], hasFullDepth: true,
    },
    null, session, store, 300, 'buy', now,
  );

  const klMap = new Map([
    ['NVDAUSDT', { k15m: nvda15, k4h: nvda4h }],
    ['MSTRUSDT', { k15m: mstr15, k4h: mstr4h }],
    ['OXYUSDT', { k15m: nvda15, k4h: nvda4h }],
  ]);

  const recs = generateTradeRecommendations([nvdaCheckup, mstrCheckup, illiquidCheckup], klMap, session, [], now);
  assert.ok(recs.length >= 2, 'Expected at least 2 valid trade recommendations');
  assert.equal(recs.some((r) => r.symbol === 'OXYUSDT'), false, 'Illiquid symbol must be filtered out');
  assert.ok(recs.some((r) => r.direction === 'long'), 'Expected a long recommendation');
  assert.ok(recs.some((r) => r.direction === 'short'), 'Expected a short recommendation');
  assert.ok(recs.some((r) => r.horizon === 'intraday'), 'Expected an intraday recommendation');
  assert.ok(recs.some((r) => r.horizon === 'swing'), 'Expected a multi-day swing recommendation');

  for (const r of recs) {
    assert.ok(r.reasons.length >= 2);
    assert.ok(r.riskRewardRatio >= 1.45);
    assert.ok(r.tp1Pct <= (r.horizon === 'intraday' ? 8.0 : 14.0), `TP1 too extreme for ${r.symbol}: ${r.tp1Pct}%`);
    assert.ok(Math.abs(r.entryDistancePct) <= 3.5, `Entry too far from live price for ${r.symbol}: ${r.entryDistancePct}%`);
    if (r.direction === 'long') {
      assert.ok(r.sl < r.entryPrice && r.entryPrice < r.tp1 && r.tp1 < r.tp2, `Invalid long prices for ${r.symbol}`);
    } else {
      assert.ok(r.sl > r.entryPrice && r.entryPrice > r.tp1 && r.tp1 > r.tp2, `Invalid short prices for ${r.symbol}`);
    }
  }

  const sigCard = buildFeishuSignalCard(recs[0]);
  const anomCard = buildFeishuAnomalyCard({
    symbol: 'NVDAUSDT', name: '英伟达', bjTimeText: '2026-12-07 14:55', sessionName: '夜盘', bjRange: '10:00–16:55',
    anomalyType: 'volume_spike', anomalyLabel: '分时段放量异动', reason: 'test', lastPrice: 136, spreadBps: 1, vsUsRefPct: 0,
  });
  assert.ok(sigCard.card.header.title.content.startsWith('🎯【下单推荐'));
  assert.ok(anomCard.card.header.title.content.startsWith('⚡【分时段异动】'));

  const topTwo = recs.slice(0, 2);
  const pushed1 = await evaluateAndPushSignals(topTwo, store, { ...store.getSettings(), signalPushMinScore: 65 }, now);
  assert.ok(pushed1.length >= 1);
  assert.equal(pushed1[0].pushCategory, 'signal');
  const pushed2 = await evaluateAndPushSignals(topTwo, store, { ...store.getSettings(), signalPushMinScore: 65 }, now);
  assert.equal(pushed2.length, 0, 'Signal cooldown must prevent duplicate Feishu spam');
});

// C5, C9, C11, C12: Leveraged ETF classification, pre-event blackout protection, USD sizing, 7d win-rate tracking, and watch-only order alerts.
test('C5, C9, C11, C12: Leveraged ETF cap, pre-event protection, track record, and manual order alerts', async () => {
  // C12: Classify leveraged ETF vs regular stock & cap max leverage strictly.
  const soxl = enrichAssetClassification({ symbol: 'SOXLUSDT', ticker: 'SOXL', name: 'SOXL' });
  const nvda = enrichAssetClassification({ symbol: 'NVDAUSDT', ticker: 'NVDA', name: 'NVDA' });
  assert.equal(soxl.isLeveragedEtf, true);
  assert.equal(nvda.isLeveragedEtf, false);
  const szSoxl = computePositionSizing(300, 3.0, 5.0, -1.5, true, 3);
  const szNvda = computePositionSizing(300, 3.0, 5.0, -1.5, false, 1);
  assert.equal(szSoxl.estProfitUsd1, 9);
  assert.equal(szSoxl.estLossUsd, 4.5);
  assert.ok(szSoxl.suggestedMaxLeverage <= 2, 'Leveraged ETF must cap suggested leverage <= 2x');
  assert.ok(szNvda.suggestedMaxLeverage >= 5);

  // C12: Pre-event protection blocks high-impact CPI within 2h and same-ticker earnings within 12h.
  const nowMs = Date.parse('2026-12-11T12:30:00Z');
  const cpiGuard = evaluateEventProtection('NVDA', 'intraday', [
    { category: 'macro', title: '美国核心 CPI 通胀', ticker: 'US', timestampMs: nowMs + 60 * 60 * 1000 },
  ], nowMs);
  assert.equal(cpiGuard.blocked, true);
  assert.ok(cpiGuard.penalty >= 10);

  // C11: Track record transitions waiting -> active -> win_tp1 and computes win rate.
  const store = tempStore();
  const t0 = new Date('2026-12-07T03:00:00Z');
  const sig = {
    symbol: 'NVDAUSDT', ticker: 'NVDA', name: '英伟达', direction: 'long', directionLabel: '做多',
    horizon: 'intraday', horizonLabel: '日内短线', strategyName: '日内超跌回踩做多',
    sessionId: 'OVERNIGHT', sessionName: '夜盘', score: 84, eventBlocked: false,
    currentPrice: 136.5, entryLow: 135.8, entryHigh: 136.2, entryPrice: 136.0, tp1: 138.0, tp2: 139.5, sl: 134.8,
  };
  let tr = updateSignalTrackRecord([sig], { NVDAUSDT: { lastPrice: 136.5 } }, store, t0);
  assert.equal(tr.waiting, 1);
  tr = updateSignalTrackRecord([], { NVDAUSDT: { lastPrice: 136.0 } }, store, new Date(t0.getTime() + 60_000));
  assert.equal(tr.active, 1);
  tr = updateSignalTrackRecord([], { NVDAUSDT: { lastPrice: 138.2 } }, store, new Date(t0.getTime() + 180_000));
  assert.equal(tr.wins, 1);
  assert.equal(tr.winRatePct, 100);

  // C5, C9: Watch-only manual order fires entry_filled and tp1_hit alerts cleanly with distinct Feishu card header.
  store.addTrackedOrder({
    id: 'ord-test-1', symbol: 'NVDAUSDT', ticker: 'NVDA', name: '英伟达', direction: 'long', directionLabel: '做多',
    entryLow: 135.8, entryHigh: 136.2, entryPrice: 136.0, tp1: 138.0, tp2: 139.5, sl: 134.8, orderUsd: 300,
    status: 'watching_entry', statusLabel: '等触及挂单价', notifiedTp1: false, notifiedTp2: false, notifiedSl: false, createdAt: t0.getTime(),
  });
  const session = getNasdaqSession(t0);
  const fillAlerts = await evaluateTrackedOrders({ NVDAUSDT: { lastPrice: 136.0 } }, session, store, store.getSettings(), dispatchOrderWatchAlert, t0);
  assert.equal(fillAlerts.length, 1);
  assert.equal(fillAlerts[0].pushCategory, 'order_watch');
  const tpAlerts = await evaluateTrackedOrders({ NVDAUSDT: { lastPrice: 138.1 } }, session, store, store.getSettings(), dispatchOrderWatchAlert, new Date(t0.getTime() + 60_000));
  assert.equal(tpAlerts.length, 1);
  assert.ok(tpAlerts[0].anomalyLabel.includes('TP1'));
  const owCard = buildFeishuOrderWatchCard(store.getTrackedOrders()[0], 'tp1_hit', 138.1, session);
  assert.ok(owCard.card.header.title.content.startsWith('💰【跟单提醒'));
});

