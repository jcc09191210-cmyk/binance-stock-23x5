import { KNOWN_STOCK_PERPS, filterBinanceStockPerps } from './symbols.js';
import { getNasdaqSession } from './sessions.js';

async function fetchJson(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const reason = res.status === 451 || text.includes('restricted location')
        ? '当前所在地区受币安合约限制'
        : `币安接口异常 (HTTP ${res.status})`;
      const err = new Error(reason);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('连接币安公开行情超时');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await fn(items[current], current);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

function median(arr) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

// C7, C9: Bucket real 24-hour 5m Binance klines into Nasdaq 23/5 sessions to build authentic per-session baselines.
export function computeKlineSessionBaselines(klines = []) {
  const buckets = {};
  for (let i = 0; i < Math.max(0, klines.length - 1); i += 1) {
    const bar = klines[i];
    const openTime = Number(bar[0]);
    const open = Number(bar[1]);
    const close = Number(bar[4]);
    const quoteVol = Number(bar[7]);
    if (!openTime || !open || !Number.isFinite(quoteVol)) continue;
    const sid = getNasdaqSession(new Date(openTime)).id;
    if (!buckets[sid]) buckets[sid] = { vols: [], moves: [] };
    buckets[sid].vols.push(quoteVol);
    buckets[sid].moves.push(Math.abs(((close - open) / open) * 100));
  }

  const out = {};
  for (const [sid, b] of Object.entries(buckets)) {
    if (b.vols.length === 0) continue;
    out[sid] = {
      vol5mUsd: Math.round(median(b.vols)),
      absMove5mPct: Number(Math.max(0.05, median(b.moves)).toFixed(3)),
      barsCount: b.vols.length,
    };
  }
  return out;
}

// C4, C5, C6: Strictly public market-data-only Binance USD-M Futures client (no API keys, no account or order endpoints).
export class BinancePublicClient {
  constructor() {
    this.mode = 'connecting';
    this.lastError = null;
    this.exchangeFetchedAt = 0;
    this.discoveredSymbols = KNOWN_STOCK_PERPS;
    this.depthCache = new Map();
    this.klineCache = new Map();
    this.klineBaselines = new Map();
    this.signalKlines = new Map();
    this.lastSnapshot = null;
    this.coreSymbols = [];
  }

  getKlineBaseline(symbol, sessionId) {
    return this.klineBaselines.get(symbol)?.[sessionId] || null;
  }

  getSignalKlinesMap() {
    return this.signalKlines;
  }

  async fetchSnapshot(baseUrl = 'https://fapi.binance.com', activeSymbol = 'NVDAUSDT') {
    const cleanBase = (baseUrl || 'https://fapi.binance.com').replace(/\/+$/, '');
    try {
      const nowMs = Date.now();
      if (this.discoveredSymbols.length <= KNOWN_STOCK_PERPS.length || nowMs - this.exchangeFetchedAt > 15 * 60 * 1000) {
        const exchangeInfo = await fetchJson(`${cleanBase}/fapi/v1/exchangeInfo`);
        this.discoveredSymbols = filterBinanceStockPerps(exchangeInfo.symbols || []);
        this.exchangeFetchedAt = nowMs;
      }

      const symbols = this.discoveredSymbols;
      const symbolSet = new Set(symbols.map((s) => s.symbol));

      const [premiumList, tickerList, bookList] = await Promise.all([
        fetchJson(`${cleanBase}/fapi/v1/premiumIndex`),
        fetchJson(`${cleanBase}/fapi/v1/ticker/24hr`),
        fetchJson(`${cleanBase}/fapi/v1/ticker/bookTicker`),
      ]);

      const premiumMap = new Map(premiumList.filter((x) => symbolSet.has(x.symbol)).map((x) => [x.symbol, x]));
      const tickerMap = new Map(tickerList.filter((x) => symbolSet.has(x.symbol)).map((x) => [x.symbol, x]));
      const bookMap = new Map(bookList.filter((x) => symbolSet.has(x.symbol)).map((x) => [x.symbol, x]));

      const sortedSymbols = [...symbols].sort((a, b) => {
        const va = Number(tickerMap.get(a.symbol)?.quoteVolume || 0);
        const vb = Number(tickerMap.get(b.symbol)?.quoteVolume || 0);
        return vb - va;
      });

      const deepSet = new Set();
      for (const s of sortedSymbols.slice(0, 36)) deepSet.add(s.symbol);
      for (const s of sortedSymbols) {
        if (s.core) deepSet.add(s.symbol);
      }
      if (activeSymbol && symbolSet.has(activeSymbol)) deepSet.add(activeSymbol);
      this.coreSymbols = sortedSymbols.filter((s) => deepSet.has(s.symbol));

      const needDepth = this.coreSymbols.filter((s) => {
        const cached = this.depthCache.get(s.symbol);
        return !cached || nowMs - cached.fetchedAt > 14_000 || s.symbol === activeSymbol;
      });

      await mapWithConcurrency(needDepth, 6, async (item) => {
        try {
          const depth = await fetchJson(`${cleanBase}/fapi/v1/depth?symbol=${item.symbol}&limit=20`, 5000);
          this.depthCache.set(item.symbol, {
            bids: (depth.bids || []).map(([p, q]) => [Number(p), Number(q)]),
            asks: (depth.asks || []).map(([p, q]) => [Number(p), Number(q)]),
            fetchedAt: Date.now(),
          });
        } catch {
          // C6: Keep prior orderbook level snapshot if a single symbol depth request hiccups.
        }
      });

      const needKlines = this.coreSymbols.filter((s) => {
        const cached = this.klineCache.get(s.symbol);
        return !cached || nowMs - cached.fetchedAt > 120_000;
      });

      await mapWithConcurrency(needKlines, 5, async (item) => {
        try {
          const klines = await fetchJson(`${cleanBase}/fapi/v1/klines?symbol=${item.symbol}&interval=5m&limit=288`, 6000);
          const closedBar = klines.length >= 2 ? klines[klines.length - 2] : klines[0];
          const liveBar = klines[klines.length - 1];
          const closedVol = closedBar ? Number(closedBar[7]) : 0;
          const liveVol = liveBar ? Number(liveBar[7]) : 0;
          const useBar = liveVol > closedVol ? liveBar : closedBar;
          const barOpen = useBar ? Number(useBar[1]) : 0;
          const barClose = useBar ? Number(useBar[4]) : 0;

          this.klineCache.set(item.symbol, {
            intervalVolumeUsd: Math.max(closedVol, liveVol),
            intervalReturnPct: barOpen > 0 ? Number((((barClose - barOpen) / barOpen) * 100).toFixed(3)) : 0,
            fetchedAt: Date.now(),
          });
          this.klineBaselines.set(item.symbol, computeKlineSessionBaselines(klines));
        } catch {
          // C9: Retain prior kline baseline if a single symbol kline fetch hiccups.
        }
      });

      // C11: Refresh real 15m (intraday) and 4h (multi-day swing) klines across liquid contracts for bidirectional price recommendations.
      const signalTargets = this.coreSymbols.filter((s) => Number(tickerMap.get(s.symbol)?.quoteVolume || 0) >= 1_500_000).slice(0, 40);
      const need15m = signalTargets.filter((s) => {
        const entry = this.signalKlines.get(s.symbol);
        return !entry || nowMs - (entry.k15mFetchedAt || 0) > 120_000;
      });
      await mapWithConcurrency(need15m, 6, async (item) => {
        try {
          const k15m = await fetchJson(`${cleanBase}/fapi/v1/klines?symbol=${item.symbol}&interval=15m&limit=96`, 6000);
          const prev = this.signalKlines.get(item.symbol) || {};
          this.signalKlines.set(item.symbol, { ...prev, k15m, k15mFetchedAt: Date.now() });
        } catch {
          // C11: Retain previous 15m klines if a single request fails.
        }
      });

      const need4h = signalTargets.filter((s) => {
        const entry = this.signalKlines.get(s.symbol);
        return !entry || nowMs - (entry.k4hFetchedAt || 0) > 600_000;
      });
      await mapWithConcurrency(need4h, 6, async (item) => {
        try {
          const k4h = await fetchJson(`${cleanBase}/fapi/v1/klines?symbol=${item.symbol}&interval=4h&limit=90`, 6000);
          const prev = this.signalKlines.get(item.symbol) || {};
          this.signalKlines.set(item.symbol, { ...prev, k4h, k4hFetchedAt: Date.now() });
        } catch {
          // C11: Retain previous 4h klines if a single request fails.
        }
      });

      const contracts = {};
      for (const item of sortedSymbols) {
        const prem = premiumMap.get(item.symbol) || {};
        const tick = tickerMap.get(item.symbol) || {};
        const btick = bookMap.get(item.symbol) || {};
        const depth = this.depthCache.get(item.symbol);
        const kl = this.klineCache.get(item.symbol);

        const bids = depth?.bids?.length
          ? depth.bids
          : (Number(btick.bidPrice) > 0 ? [[Number(btick.bidPrice), Number(btick.bidQty) || 0]] : []);
        const asks = depth?.asks?.length
          ? depth.asks
          : (Number(btick.askPrice) > 0 ? [[Number(btick.askPrice), Number(btick.askQty) || 0]] : []);

        const lastPrice = Number(tick.lastPrice) || Number(prem.markPrice) || bids[0]?.[0] || 0;
        const quoteVol24h = Number(tick.quoteVolume) || 0;

        contracts[item.symbol] = {
          symbol: item.symbol,
          ticker: item.ticker,
          lastPrice,
          markPrice: Number(prem.markPrice) || lastPrice,
          indexPrice: Number(prem.indexPrice) || lastPrice,
          lastFundingRate: Number(prem.lastFundingRate) || 0,
          nextFundingTime: Number(prem.nextFundingTime) || 0,
          priceChangePercent24h: Number(tick.priceChangePercent) || 0,
          quoteVolume24h: quoteVol24h,
          high24h: Number(tick.highPrice) || lastPrice,
          low24h: Number(tick.lowPrice) || lastPrice,
          intervalVolumeUsd: kl ? kl.intervalVolumeUsd : Math.round(quoteVol24h / 288),
          intervalReturnPct: kl ? kl.intervalReturnPct : 0,
          bids,
          asks,
          hasFullDepth: Boolean(depth?.bids?.length >= 5),
          updatedAt: Date.now(),
        };
      }

      const snap = {
        mode: 'live',
        error: null,
        symbols: sortedSymbols,
        coreSymbols: this.coreSymbols,
        contracts,
        fetchedAt: Date.now(),
      };
      this.mode = 'live';
      this.lastError = null;
      this.lastSnapshot = snap;
      return snap;
    } catch (err) {
      this.mode = 'error';
      this.lastError = err.message || '暂时无法连接币安公开行情';
      if (this.lastSnapshot) {
        return { ...this.lastSnapshot, mode: 'stale', error: this.lastError };
      }
      return {
        mode: 'error',
        error: this.lastError,
        symbols: this.discoveredSymbols,
        coreSymbols: this.discoveredSymbols.slice(0, 20),
        contracts: {},
        fetchedAt: Date.now(),
      };
    }
  }

  async ensureSymbolDeepData(baseUrl, symbol) {
    const cleanBase = (baseUrl || 'https://fapi.binance.com').replace(/\/+$/, '');
    const nowMs = Date.now();
    const cachedDepth = this.depthCache.get(symbol);
    const cachedKline = this.klineCache.get(symbol);
    const tasks = [];

    if (!cachedDepth || nowMs - cachedDepth.fetchedAt > 12_000) {
      tasks.push(
        fetchJson(`${cleanBase}/fapi/v1/depth?symbol=${symbol}&limit=20`, 5000)
          .then((depth) => {
            this.depthCache.set(symbol, {
              bids: (depth.bids || []).map(([p, q]) => [Number(p), Number(q)]),
              asks: (depth.asks || []).map(([p, q]) => [Number(p), Number(q)]),
              fetchedAt: Date.now(),
            });
          })
          .catch(() => {}),
      );
    }

    if (!cachedKline || nowMs - cachedKline.fetchedAt > 120_000) {
      tasks.push(
        fetchJson(`${cleanBase}/fapi/v1/klines?symbol=${symbol}&interval=5m&limit=288`, 6000)
          .then((klines) => {
            const closedBar = klines.length >= 2 ? klines[klines.length - 2] : klines[0];
            const liveBar = klines[klines.length - 1];
            const closedVol = closedBar ? Number(closedBar[7]) : 0;
            const liveVol = liveBar ? Number(liveBar[7]) : 0;
            const useBar = liveVol > closedVol ? liveBar : closedBar;
            const barOpen = useBar ? Number(useBar[1]) : 0;
            const barClose = useBar ? Number(useBar[4]) : 0;
            this.klineCache.set(symbol, {
              intervalVolumeUsd: Math.max(closedVol, liveVol),
              intervalReturnPct: barOpen > 0 ? Number((((barClose - barOpen) / barOpen) * 100).toFixed(3)) : 0,
              fetchedAt: Date.now(),
            });
            this.klineBaselines.set(symbol, computeKlineSessionBaselines(klines));
          })
          .catch(() => {}),
      );
    }

    if (tasks.length > 0) {
      await Promise.all(tasks);
      if (this.lastSnapshot?.contracts?.[symbol]) {
        const d = this.depthCache.get(symbol);
        const k = this.klineCache.get(symbol);
        if (d?.bids?.length) {
          this.lastSnapshot.contracts[symbol].bids = d.bids;
          this.lastSnapshot.contracts[symbol].asks = d.asks;
          this.lastSnapshot.contracts[symbol].hasFullDepth = d.bids.length >= 5;
        }
        if (k) {
          this.lastSnapshot.contracts[symbol].intervalVolumeUsd = k.intervalVolumeUsd;
          this.lastSnapshot.contracts[symbol].intervalReturnPct = k.intervalReturnPct;
        }
      }
    }
  }
}
