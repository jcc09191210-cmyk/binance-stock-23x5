import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { getNasdaqSession } from './sessions.js';
import { KNOWN_STOCK_PERPS } from './symbols.js';
import { Store } from './store.js';
import { BinancePublicClient } from './binance.js';
import { fetchNasdaqQuotes, fetchSingleNasdaqQuote, fetchNasdaqCalendar } from './nasdaq.js';
import { buildPreTradeCheckup, buildSessionTimingAnalysis } from './analytics.js';
import { evaluateSessionAnomalies, evaluateAndPushSignals, dispatchSignalAlert, dispatchOrderWatchAlert, sendFeishuTestMessage, triggerSimulatedAnomaly } from './anomaly.js';
import { generateTradeRecommendations, computeMarketRegime, computeOvernightMovers, computePositionSizing } from './signals.js';
import { updateSignalTrackRecord, summarizeTrackRecord, evaluateTrackedOrders, decorateTrackedOrders } from './tracker.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function getLanIps() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function createAppContext({ storePath, disableBackground = false } = {}) {
  const store = new Store(storePath);
  const binance = new BinancePublicClient();

  const cache = {
    symbols: KNOWN_STOCK_PERPS,
    coreSymbols: KNOWN_STOCK_PERPS.slice(0, 25),
    nasdaqQuotes: {},
    nasdaqOkCount: 0,
    nasdaqFetchedAt: 0,
    binanceSnapshot: null,
    calendar: { events: [], fetchedAt: 0 },
    recommendations: [],
    marketRegime: null,
    overnightMovers: [],
    activeSymbol: 'NVDAUSDT',
    refreshingQuotes: false,
    refreshingCalendar: false,
  };

  async function refreshNasdaqQuotes() {
    if (cache.refreshingQuotes) return;
    cache.refreshingQuotes = true;
    try {
      const targets = cache.coreSymbols.length > 0 ? cache.coreSymbols : cache.symbols.slice(0, 35);
      const result = await fetchNasdaqQuotes(targets);
      if (result.okCount > 0) {
        cache.nasdaqQuotes = { ...cache.nasdaqQuotes, ...result.quotes };
        cache.nasdaqOkCount = Object.values(cache.nasdaqQuotes).filter(Boolean).length;
        cache.nasdaqFetchedAt = result.fetchedAt;
      }
    } finally {
      cache.refreshingQuotes = false;
    }
  }

  async function refreshCalendar() {
    if (cache.refreshingCalendar) return;
    cache.refreshingCalendar = true;
    try {
      const targets = cache.coreSymbols.length > 0 ? cache.coreSymbols : cache.symbols.slice(0, 35);
      const result = await fetchNasdaqCalendar(targets, cache.nasdaqQuotes);
      cache.calendar = result;
    } finally {
      cache.refreshingCalendar = false;
    }
  }

  async function refreshMarketAndAnomalies() {
    const now = new Date();
    const settings = store.getSettings();
    const session = getNasdaqSession(now);
    const snap = await binance.fetchSnapshot(settings.binanceBaseUrl, cache.activeSymbol);
    cache.binanceSnapshot = snap;
    cache.symbols = snap.symbols;
    if (snap.coreSymbols?.length) cache.coreSymbols = snap.coreSymbols;

    const coreCheckups = (snap.coreSymbols || snap.symbols.slice(0, 30))
      .map((meta) => {
        const contract = snap.contracts[meta.symbol];
        if (!contract) return null;
        const klBase = binance.getKlineBaseline(meta.symbol, session.id);
        return buildPreTradeCheckup(meta, contract, cache.nasdaqQuotes[meta.ticker], session, store, settings.defaultOrderUsd, 'buy', now, klBase);
      })
      .filter(Boolean);

    // C6, C7: Persist rolling per-session microstructure samples from live Binance order books.
    for (const c of coreCheckups) {
      if (!c.hasFullDepth) continue;
      store.recordSessionSample(c.symbol, session.id, {
        spreadBps: c.book.spreadBps,
        slippageBps300: c.book.slipVsMidBps,
        depthUsd: c.book.depth02.totalUsd,
        intervalVolUsd: c.intervalVolumeUsd,
        returnPct: c.intervalReturnPct,
      });
    }
    store.save();

    // C9: Evaluate 24h session-normalized volume and price anomalies without quiet hours.
    await evaluateSessionAnomalies(coreCheckups, snap.symbols, session, store, settings, now);

    // C11, C12, C9: Generate bidirectional intraday & swing recommendations with QQQ/SPY regime and event protection, track win rate, and evaluate manual watch-only orders.
    const regime = computeMarketRegime(coreCheckups, binance.getSignalKlinesMap());
    cache.marketRegime = regime;
    cache.overnightMovers = computeOvernightMovers(coreCheckups, settings.hideLeveragedEtf);
    const recs = generateTradeRecommendations(coreCheckups, binance.getSignalKlinesMap(), session, cache.calendar.events, now, regime);
    cache.recommendations = recs;
    updateSignalTrackRecord(recs, snap.contracts, store, now);
    await evaluateAndPushSignals(recs, store, settings, now);
    await evaluateTrackedOrders(snap.contracts, session, store, settings, dispatchOrderWatchAlert, now);
    return snap;
  }

  function buildFullPayload(selectedSymbol, orderUsd, side) {
    const now = new Date();
    const settings = store.getSettings();
    const session = getNasdaqSession(now);
    const snap = cache.binanceSnapshot || {
      mode: 'connecting',
      error: null,
      symbols: cache.symbols,
      coreSymbols: cache.coreSymbols,
      contracts: {},
      fetchedAt: 0,
    };
    const safeOrderUsd = Number(orderUsd) || settings.defaultOrderUsd || 300;
    const safeSide = side === 'sell' ? 'sell' : 'buy';

    const items = snap.symbols
      .map((meta) => {
        const contract = snap.contracts[meta.symbol];
        if (!contract) return null;
        const klBase = binance.getKlineBaseline(meta.symbol, session.id);
        return buildPreTradeCheckup(meta, contract, cache.nasdaqQuotes[meta.ticker], session, store, safeOrderUsd, safeSide, now, klBase);
      })
      .filter(Boolean);

    const focusMeta = snap.symbols.find((s) => s.symbol === selectedSymbol) || snap.symbols[0];
    const focusCheckup = items.find((i) => i.symbol === focusMeta?.symbol) || items[0] || null;
    const timingAnalysis = focusMeta
      ? buildSessionTimingAnalysis(focusMeta, store, safeOrderUsd, now, (sym, sid) => binance.getKlineBaseline(sym, sid))
      : null;
    const watchlist = store.getWatchlist();
    const watchSet = new Set(watchlist);

    const sizedRecommendations = cache.recommendations.map((sig) => ({
      ...sig,
      isWatched: watchSet.has(sig.symbol),
      sizing: computePositionSizing(safeOrderUsd, sig.tp1Pct, sig.tp2Pct, sig.slPct, sig.isLeveragedEtf, sig.isLeveragedEtf ? 2 : 1),
    }));

    return {
      nowMs: now.getTime(),
      session,
      marketRegime: cache.marketRegime || computeMarketRegime(items, binance.getSignalKlinesMap()),
      overnightMovers: cache.overnightMovers.length ? cache.overnightMovers : computeOvernightMovers(items, settings.hideLeveragedEtf),
      watchlist,
      trackRecord: summarizeTrackRecord(store.getSignalHistory(), snap.contracts, now.getTime()),
      trackedOrders: decorateTrackedOrders(store.getTrackedOrders(), snap.contracts),
      dataStatus: {
        binanceMode: snap.mode,
        binanceError: snap.error,
        binanceSymbolCount: items.length,
        nasdaqLiveCount: cache.nasdaqOkCount,
        nasdaqTotalCount: cache.coreSymbols.length,
        nasdaqFetchedAt: cache.nasdaqFetchedAt,
        feishuConfigured: Boolean(settings.feishuWebhookUrl),
        accountMode: 'public_only_c5',
        // T2: Feishu webhook remains temporary until user configures their custom bot URL.
        temporaryFlags: {
          T2: !settings.feishuWebhookUrl,
        },
      },
      settings: {
        defaultOrderUsd: settings.defaultOrderUsd,
        volumeAlertMultiplier: settings.volumeAlertMultiplier,
        priceAlertZScore: settings.priceAlertZScore,
        signalPushMinScore: settings.signalPushMinScore,
        hideLeveragedEtf: Boolean(settings.hideLeveragedEtf),
        binanceBaseUrl: settings.binanceBaseUrl,
        feishuConfigured: Boolean(settings.feishuWebhookUrl),
        feishuWebhookMasked: settings.feishuWebhookUrl
          ? `${settings.feishuWebhookUrl.slice(0, 32)}...${settings.feishuWebhookUrl.slice(-6)}`
          : '',
      },
      recommendations: sizedRecommendations,
      focusCheckup,
      timingAnalysis,
      items,
      recentAlerts: store.getAlerts(40),
    };
  }

  let timers = [];

  async function startLoops() {
    await refreshMarketAndAnomalies().catch(() => {});
    await refreshNasdaqQuotes().catch(() => {});
    refreshCalendar().catch(() => {});

    if (!disableBackground) {
      // C2, C9: Continuous 24-hour background refresh and session-normalized anomaly watcher.
      timers.push(setInterval(() => refreshMarketAndAnomalies().catch(() => {}), 10_000));
      timers.push(setInterval(() => refreshNasdaqQuotes().catch(() => {}), 120_000));
      timers.push(setInterval(() => refreshCalendar().catch(() => {}), 15 * 60 * 1000));
    }
  }

  function stopLoops() {
    for (const t of timers) clearInterval(t);
    timers = [];
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = url.pathname;

      if (pathname === '/api/snapshot' && req.method === 'GET') {
        const symbol = (url.searchParams.get('symbol') || 'NVDAUSDT').toUpperCase();
        const orderUsd = Number(url.searchParams.get('orderUsd')) || store.getSettings().defaultOrderUsd;
        const side = url.searchParams.get('side') || 'buy';
        cache.activeSymbol = symbol;

        const meta = cache.symbols.find((s) => s.symbol === symbol);
        if (!disableBackground && meta && cache.binanceSnapshot?.mode === 'live') {
          await binance.ensureSymbolDeepData(store.getSettings().binanceBaseUrl, symbol);
          if (!cache.nasdaqQuotes[meta.ticker]) {
            const q = await fetchSingleNasdaqQuote(meta).catch(() => null);
            if (q) {
              cache.nasdaqQuotes[meta.ticker] = q;
              cache.nasdaqOkCount = Object.values(cache.nasdaqQuotes).filter(Boolean).length;
            }
          }
        }
        return sendJson(res, 200, buildFullPayload(symbol, orderUsd, side));
      }

      if (pathname === '/api/calendar' && req.method === 'GET') {
        if (cache.calendar.events.length === 0 && !cache.refreshingCalendar) {
          await refreshCalendar().catch(() => {});
        }
        return sendJson(res, 200, {
          events: cache.calendar.events,
          fetchedAt: cache.calendar.fetchedAt,
          session: getNasdaqSession(new Date()),
        });
      }

      if (pathname === '/api/alerts' && req.method === 'GET') {
        return sendJson(res, 200, {
          alerts: store.getAlerts(50),
          feishuConfigured: Boolean(store.getSettings().feishuWebhookUrl),
        });
      }

      if (pathname === '/api/watchlist/toggle' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const symbol = String(body.symbol || '').toUpperCase().trim();
        if (!symbol) return sendJson(res, 400, { ok: false, error: '缺少标的代码' });
        const watchlist = store.toggleWatchlist(symbol);
        return sendJson(res, 200, { ok: true, watchlist });
      }

      if (pathname === '/api/orders/watch' && req.method === 'POST') {
        // C5: Register a purely public-price manual watch order; never connects to or places orders on Binance.
        const body = await readJsonBody(req);
        const sig = body.signalId ? cache.recommendations.find((r) => r.id === body.signalId) : null;
        const symbol = String(sig?.symbol || body.symbol || '').toUpperCase();
        const direction = (sig?.direction || body.direction) === 'short' ? 'short' : 'long';
        const entryLow = Number(sig?.entryLow ?? body.entryLow ?? body.entryPrice);
        const entryHigh = Number(sig?.entryHigh ?? body.entryHigh ?? body.entryPrice);
        const entryPrice = Number(sig?.entryPrice ?? ((entryLow + entryHigh) / 2));
        const tp1 = Number(sig?.tp1 ?? body.tp1);
        const tp2 = Number(sig?.tp2 ?? body.tp2 ?? tp1);
        const sl = Number(sig?.sl ?? body.sl);
        const orderUsd = Math.max(50, Math.min(2000, Number(body.orderUsd) || store.getSettings().defaultOrderUsd || 300));

        if (!symbol || !entryPrice || !tp1 || !sl) {
          return sendJson(res, 400, { ok: false, error: '请提供完整的标的、挂单价、止盈价和止损价' });
        }

        const livePrice = cache.binanceSnapshot?.contracts?.[symbol]?.lastPrice || sig?.currentPrice || entryPrice;
        const order = store.addTrackedOrder({
          id: `ord-${Date.now()}-${symbol}`,
          symbol,
          ticker: sig?.ticker || symbol.replace(/USDT$/, ''),
          name: sig?.name || symbol.replace(/USDT$/, ''),
          direction,
          directionLabel: direction === 'long' ? '做多' : '做空',
          horizonLabel: sig?.horizonLabel || '手动盯盘',
          entryLow,
          entryHigh,
          entryPrice,
          tp1,
          tp2,
          sl,
          orderUsd,
          status: 'watching_entry',
          statusLabel: '等触及挂单价',
          notifiedTp1: false,
          notifiedTp2: false,
          notifiedSl: false,
          createdAt: Date.now(),
          lastPrice: livePrice,
        });
        return sendJson(res, 200, { ok: true, order });
      }

      if (pathname === '/api/orders/unwatch' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const removed = store.removeTrackedOrder(String(body.id || ''));
        return sendJson(res, 200, { ok: true, removed });
      }

      if (pathname === '/api/signals/push' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const sigId = String(body.id || '');
        const signal = cache.recommendations.find((r) => r.id === sigId) || cache.recommendations[0];
        if (!signal) {
          return sendJson(res, 404, { ok: false, error: '当前暂无可推送的下单推荐，请稍候行情刷新' });
        }
        const alert = await dispatchSignalAlert(signal, store, store.getSettings(), true);
        return sendJson(res, 200, { ok: true, alert });
      }

      if (pathname === '/api/alerts/simulate' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const symbol = String(body.symbol || 'NVDAUSDT').toUpperCase();
        const kind = body.kind === 'price_move' ? 'price_move' : 'volume_spike';
        const payload = buildFullPayload(symbol, store.getSettings().defaultOrderUsd, 'buy');
        const target = payload.items.find((x) => x.symbol === symbol) || payload.focusCheckup;
        if (!target) return sendJson(res, 503, { ok: false, error: '行情正在初始化，请稍后再试' });
        const alert = await triggerSimulatedAnomaly(target, payload.session, store, store.getSettings(), kind);
        return sendJson(res, 200, { ok: true, alert });
      }

      if (pathname === '/api/alerts/test-feishu' && req.method === 'POST') {
        const result = await sendFeishuTestMessage(store.getSettings());
        return sendJson(res, 200, { ok: true, result });
      }

      if (pathname === '/api/settings' && req.method === 'GET') {
        const s = store.getSettings();
        return sendJson(res, 200, {
          defaultOrderUsd: s.defaultOrderUsd,
          volumeAlertMultiplier: s.volumeAlertMultiplier,
          priceAlertZScore: s.priceAlertZScore,
          signalPushMinScore: s.signalPushMinScore,
          hideLeveragedEtf: Boolean(s.hideLeveragedEtf),
          binanceBaseUrl: s.binanceBaseUrl,
          feishuConfigured: Boolean(s.feishuWebhookUrl),
        });
      }

      if (pathname === '/api/settings' && req.method === 'POST') {
        const body = await readJsonBody(req);
        // C5: Reject any attempt to store Binance account credentials or trading keys.
        if ('apiKey' in body || 'apiSecret' in body || 'binanceApiKey' in body) {
          return sendJson(res, 400, { ok: false, error: '严格只看公开行情，不接受任何币安账户密钥' });
        }
        const updated = store.updateSettings(body);
        if (typeof body.binanceBaseUrl === 'string' && body.binanceBaseUrl.trim()) {
          await refreshMarketAndAnomalies().catch(() => {});
        }
        return sendJson(res, 200, {
          ok: true,
          settings: {
            defaultOrderUsd: updated.defaultOrderUsd,
            volumeAlertMultiplier: updated.volumeAlertMultiplier,
            priceAlertZScore: updated.priceAlertZScore,
            signalPushMinScore: updated.signalPushMinScore,
            hideLeveragedEtf: Boolean(updated.hideLeveragedEtf),
            binanceBaseUrl: updated.binanceBaseUrl,
            feishuConfigured: Boolean(updated.feishuWebhookUrl),
          },
        });
      }

      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          binanceMode: cache.binanceSnapshot?.mode || binance.mode,
          symbolCount: Object.keys(cache.binanceSnapshot?.contracts || {}).length,
          uptimeSec: Math.round(process.uptime()),
        });
      }

      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const fullPath = path.resolve(PUBLIC_DIR, relPath);
      if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        const indexHtml = path.join(PUBLIC_DIR, 'index.html');
        if (fs.existsSync(indexHtml)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return fs.createReadStream(indexHtml).pipe(res);
        }
        res.writeHead(404);
        return res.end('Not Found');
      }

      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message || 'Internal Server Error' });
    }
  });

  return { server, store, binance, cache, startLoops, stopLoops, refreshMarketAndAnomalies, refreshNasdaqQuotes, refreshCalendar };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const PORT = Number(process.env.PORT) || 3880;
  const HOST = process.env.HOST || '0.0.0.0';
  const app = createAppContext();
  app.server.listen(PORT, HOST, () => {
    const lans = getLanIps();
    console.log(`币安股票永续 23/5 交易助手已启动：`);
    console.log(`  本机电脑访问: http://localhost:${PORT}`);
    for (const ip of lans) {
      console.log(`  同Wi-Fi手机访问: http://${ip}:${PORT}`);
    }
    app.startLoops().catch((err) => console.error('Initial refresh error:', err.message));
  });
}
