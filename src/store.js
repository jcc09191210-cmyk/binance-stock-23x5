import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

const DEFAULT_STATE = {
  settings: {
    feishuWebhookUrl: process.env.FEISHU_WEBHOOK_URL || '',
    feishuSecret: process.env.FEISHU_SECRET || '',
    binanceBaseUrl: process.env.BINANCE_FAPI_BASE || 'https://fapi.binance.com',
    defaultOrderUsd: 300,
    volumeAlertMultiplier: 2.8,
    priceAlertZScore: 2.8,
    signalPushMinScore: 82,
    hideLeveragedEtf: false,
  },
  watchlist: ['NVDAUSDT', 'TSLAUSDT', 'AAPLUSDT', 'MSFTUSDT', 'MSTRUSDT', 'COINUSDT', 'QQQUSDT'],
  sessionStats: {},
  baselines: {},
  alerts: [],
  signalHistory: [],
  trackedOrders: [],
  lastAlertKeyAt: {},
};

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export class Store {
  constructor(filePath = STATE_FILE) {
    this.filePath = filePath;
    this.state = structuredClone(DEFAULT_STATE);
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        this.state = {
          ...structuredClone(DEFAULT_STATE),
          ...parsed,
          settings: {
            ...DEFAULT_STATE.settings,
            ...(parsed.settings || {}),
          },
        };
      }
    } catch {
      this.state = structuredClone(DEFAULT_STATE);
    }
    if (process.env.FEISHU_WEBHOOK_URL && !this.state.settings.feishuWebhookUrl) {
      this.state.settings.feishuWebhookUrl = process.env.FEISHU_WEBHOOK_URL;
    }
    if (process.env.BINANCE_FAPI_BASE) {
      this.state.settings.binanceBaseUrl = process.env.BINANCE_FAPI_BASE;
    }
  }

  save() {
    ensureDir();
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  getSettings() {
    return { ...this.state.settings };
  }

  updateSettings(patch) {
    // C8: Keep default order amount bounded within the user's typical few-hundred-dollar range.
    const next = { ...this.state.settings };
    if (typeof patch.feishuWebhookUrl === 'string') {
      next.feishuWebhookUrl = patch.feishuWebhookUrl.trim();
    }
    if (typeof patch.feishuSecret === 'string') {
      next.feishuSecret = patch.feishuSecret.trim();
    }
    if (typeof patch.binanceBaseUrl === 'string' && patch.binanceBaseUrl.trim()) {
      next.binanceBaseUrl = patch.binanceBaseUrl.trim().replace(/\/+$/, '');
    }
    if (patch.defaultOrderUsd !== undefined) {
      const val = Number(patch.defaultOrderUsd);
      if (Number.isFinite(val) && val >= 50 && val <= 1000) {
        next.defaultOrderUsd = Math.round(val);
      }
    }
    if (patch.volumeAlertMultiplier !== undefined) {
      const val = Number(patch.volumeAlertMultiplier);
      if (Number.isFinite(val) && val >= 1.5 && val <= 10) {
        next.volumeAlertMultiplier = Number(val.toFixed(1));
      }
    }
    if (patch.priceAlertZScore !== undefined) {
      const val = Number(patch.priceAlertZScore);
      if (Number.isFinite(val) && val >= 1.5 && val <= 8) {
        next.priceAlertZScore = Number(val.toFixed(1));
      }
    }
    if (patch.signalPushMinScore !== undefined) {
      const val = Number(patch.signalPushMinScore);
      if (Number.isFinite(val) && val >= 65 && val <= 95) {
        next.signalPushMinScore = Math.round(val);
      }
    }
    if (typeof patch.hideLeveragedEtf === 'boolean') {
      next.hideLeveragedEtf = patch.hideLeveragedEtf;
    }
    this.state.settings = next;
    this.save();
    return this.getSettings();
  }

  getWatchlist() {
    return Array.isArray(this.state.watchlist) ? [...this.state.watchlist] : [];
  }

  toggleWatchlist(symbol) {
    const sym = String(symbol || '').toUpperCase().trim();
    if (!sym) return this.getWatchlist();
    const set = new Set(this.getWatchlist());
    if (set.has(sym)) set.delete(sym);
    else set.add(sym);
    this.state.watchlist = [...set];
    this.save();
    return this.getWatchlist();
  }

  getSignalHistory() {
    if (!Array.isArray(this.state.signalHistory)) this.state.signalHistory = [];
    return this.state.signalHistory;
  }

  addSignalHistory(entry) {
    const list = this.getSignalHistory();
    list.unshift(entry);
    if (list.length > 200) list.length = 200;
    this.save();
  }

  getTrackedOrders() {
    if (!Array.isArray(this.state.trackedOrders)) this.state.trackedOrders = [];
    return this.state.trackedOrders;
  }

  addTrackedOrder(order) {
    // C5: Store user's manual watch-only order levels locally without touching any Binance account.
    const list = this.getTrackedOrders();
    list.unshift(order);
    if (list.length > 50) list.length = 50;
    this.save();
    return order;
  }

  removeTrackedOrder(id) {
    const list = this.getTrackedOrders();
    const idx = list.findIndex((o) => o.id === id);
    if (idx !== -1) {
      list.splice(idx, 1);
      this.save();
      return true;
    }
    return false;
  }

  recordSessionSample(symbol, sessionId, sample) {
    if (!this.state.sessionStats[symbol]) {
      this.state.sessionStats[symbol] = {};
    }
    const bucket = this.state.sessionStats[symbol][sessionId] || {
      count: 0,
      sumSpreadBps: 0,
      sumSlippageBps300: 0,
      sumDepthUsd: 0,
      sumIntervalVolUsd: 0,
      sumAbsReturnPct: 0,
      recentVolumes: [],
      recentAbsReturns: [],
      updatedAt: 0,
    };

    bucket.count += 1;
    bucket.sumSpreadBps += sample.spreadBps;
    bucket.sumSlippageBps300 += sample.slippageBps300;
    bucket.sumDepthUsd += sample.depthUsd;
    bucket.sumIntervalVolUsd += sample.intervalVolUsd;
    bucket.sumAbsReturnPct += Math.abs(sample.returnPct);
    bucket.recentVolumes.push(sample.intervalVolUsd);
    if (bucket.recentVolumes.length > 120) bucket.recentVolumes.shift();
    bucket.recentAbsReturns.push(Math.abs(sample.returnPct));
    if (bucket.recentAbsReturns.length > 120) bucket.recentAbsReturns.shift();
    bucket.updatedAt = Date.now();

    this.state.sessionStats[symbol][sessionId] = bucket;
  }

  getSessionStats(symbol) {
    return this.state.sessionStats[symbol] || {};
  }

  addAlert(alert) {
    // C9: Persist recent anomaly alert records (including T2 preview records) for inspection.
    this.state.alerts.unshift(alert);
    if (this.state.alerts.length > 200) {
      this.state.alerts.length = 200;
    }
    if (alert.dedupeKey) {
      this.state.lastAlertKeyAt[alert.dedupeKey] = alert.timestampMs;
    }
    this.save();
  }

  getLastAlertTime(dedupeKey) {
    return this.state.lastAlertKeyAt[dedupeKey] || 0;
  }

  getAlerts(limit = 50) {
    return this.state.alerts.slice(0, limit);
  }
}
