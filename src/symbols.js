// C12: Explicit catalog of 2x/3x leveraged US ETFs traded on Binance TradFi so users never stack hidden leverage unknowingly.
export const LEVERAGED_ETF_MAP = {
  SOXL: { label: '3x做多半导体', mult: 3 },
  SOXS: { label: '3x做空半导体', mult: 3 },
  TQQQ: { label: '3x做多纳指', mult: 3 },
  SQQQ: { label: '3x做空纳指', mult: 3 },
  KORU: { label: '3x做多韩国', mult: 3 },
  UPRO: { label: '3x做多标普', mult: 3 },
  SPXU: { label: '3x做空标普', mult: 3 },
  SPXL: { label: '3x做多标普', mult: 3 },
  LABU: { label: '3x做多生物医药', mult: 3 },
  LABD: { label: '3x做空生物医药', mult: 3 },
  TMF: { label: '3x做多美债', mult: 3 },
  TMV: { label: '3x做空美债', mult: 3 },
  YINN: { label: '3x做多富时中国', mult: 3 },
  YANG: { label: '3x做空富时中国', mult: 3 },
  FNGU: { label: '3x做多科技龙头', mult: 3 },
  BULZ: { label: '3x做多创新科技', mult: 3 },
  MSTU: { label: '2x做多MSTR', mult: 2 },
  MSTX: { label: '2x做多MSTR', mult: 2 },
  MSTZ: { label: '2x做空MSTR', mult: 2 },
  MUU: { label: '2x做多美光', mult: 2 },
  NVDL: { label: '2x做多英伟达', mult: 2 },
  NVDX: { label: '2x做多英伟达', mult: 2 },
  NVDS: { label: '1.5x做空英伟达', mult: 2 },
  NVD: { label: '2x做空英伟达', mult: 2 },
  TSLL: { label: '2x做多特斯拉', mult: 2 },
  TSLQ: { label: '2x做空特斯拉', mult: 2 },
  TSLZ: { label: '2x做空特斯拉', mult: 2 },
  CONL: { label: '2x做多Coinbase', mult: 2 },
  PLTU: { label: '2x做多Palantir', mult: 2 },
  AMDL: { label: '2x做多AMD', mult: 2 },
  AMZU: { label: '2x做多亚马逊', mult: 2 },
  METU: { label: '2x做多Meta', mult: 2 },
  GGLL: { label: '2x做多谷歌', mult: 2 },
  AAPU: { label: '2x做多苹果', mult: 2 },
  MSFU: { label: '2x做多微软', mult: 2 },
  SNXX: { label: '2x杠杆ETF', mult: 2 },
  BITX: { label: '2x做多比特币', mult: 2 },
  BITU: { label: '2x做多比特币', mult: 2 },
  SBIT: { label: '2x做空比特币', mult: 2 },
  ETHU: { label: '2x做多以太坊', mult: 2 },
  SSO: { label: '2x做多标普', mult: 2 },
  QLD: { label: '2x做多纳指', mult: 2 },
  QID: { label: '2x做空纳指', mult: 2 },
  UVXY: { label: '1.5x做多恐慌指数', mult: 2 },
};

export const REGULAR_ETF_SET = new Set([
  'QQQ', 'SPY', 'IWM', 'DIA', 'VOO', 'VTI', 'IBIT', 'FBTC', 'ETHA', 'SOXX', 'SMH', 'XLK', 'XLF', 'XLE', 'XLV', 'ARKK', 'EWY', 'EWJ', 'EWZ', 'EWZS', 'EIDO', 'FXI', 'KWEB', 'IGV', 'ARTY', 'TLT', 'GLD', 'SLV',
]);

// C4: Curated metadata for major Binance TradFi US stock and ETF perpetual contracts.
export const KNOWN_STOCK_PERPS = [
  { symbol: 'NVDAUSDT', ticker: 'NVDA', name: '英伟达', enName: 'NVIDIA', assetClass: 'stocks', sector: '半导体/AI', baseWeight: 1.0, core: true },
  { symbol: 'TSLAUSDT', ticker: 'TSLA', name: '特斯拉', enName: 'Tesla', assetClass: 'stocks', sector: '电动车/AI', baseWeight: 0.96, core: true },
  { symbol: 'AAPLUSDT', ticker: 'AAPL', name: '苹果', enName: 'Apple', assetClass: 'stocks', sector: '消费电子', baseWeight: 0.92, core: true },
  { symbol: 'MSFTUSDT', ticker: 'MSFT', name: '微软', enName: 'Microsoft', assetClass: 'stocks', sector: '云计算/AI', baseWeight: 0.9, core: true },
  { symbol: 'AMZNUSDT', ticker: 'AMZN', name: '亚马逊', enName: 'Amazon', assetClass: 'stocks', sector: '电商/云', baseWeight: 0.88, core: true },
  { symbol: 'GOOGLUSDT', ticker: 'GOOGL', name: '谷歌', enName: 'Alphabet', assetClass: 'stocks', sector: '搜索/AI', baseWeight: 0.88, core: true },
  { symbol: 'METAUSDT', ticker: 'META', name: 'Meta', enName: 'Meta Platforms', assetClass: 'stocks', sector: '社交/AI', baseWeight: 0.85, core: true },
  { symbol: 'AMDUSDT', ticker: 'AMD', name: 'AMD', enName: 'AMD', assetClass: 'stocks', sector: '半导体/AI', baseWeight: 0.86, core: true },
  { symbol: 'MUUSDT', ticker: 'MU', name: '美光科技', enName: 'Micron', assetClass: 'stocks', sector: '存储芯片', baseWeight: 0.86, core: true },
  { symbol: 'PLTRUSDT', ticker: 'PLTR', name: 'Palantir', enName: 'Palantir', assetClass: 'stocks', sector: 'AI软件', baseWeight: 0.82, core: true },
  { symbol: 'COINUSDT', ticker: 'COIN', name: 'Coinbase', enName: 'Coinbase', assetClass: 'stocks', sector: '加密概念', baseWeight: 0.84, core: true },
  { symbol: 'MSTRUSDT', ticker: 'MSTR', name: 'Strategy', enName: 'Strategy (MSTR)', assetClass: 'stocks', sector: '加密概念', baseWeight: 0.9, core: true },
  { symbol: 'CRCLUSDT', ticker: 'CRCL', name: 'Circle', enName: 'Circle', assetClass: 'stocks', sector: '稳定币/加密', baseWeight: 0.84, core: true },
  { symbol: 'HOODUSDT', ticker: 'HOOD', name: 'Robinhood', enName: 'Robinhood', assetClass: 'stocks', sector: '互联网券商', baseWeight: 0.78, core: true },
  { symbol: 'INTCUSDT', ticker: 'INTC', name: '英特尔', enName: 'Intel', assetClass: 'stocks', sector: '半导体', baseWeight: 0.78, core: true },
  { symbol: 'AVGOUSDT', ticker: 'AVGO', name: '博通', enName: 'Broadcom', assetClass: 'stocks', sector: '半导体', baseWeight: 0.8, core: true },
  { symbol: 'TSMUSDT', ticker: 'TSM', name: '台积电', enName: 'TSMC', assetClass: 'stocks', sector: '晶圆代工', baseWeight: 0.78, core: true },
  { symbol: 'MRVLUSDT', ticker: 'MRVL', name: '迈威尔科技', enName: 'Marvell', assetClass: 'stocks', sector: '半导体', baseWeight: 0.76, core: true },
  { symbol: 'SMCIUSDT', ticker: 'SMCI', name: '超微电脑', enName: 'Super Micro', assetClass: 'stocks', sector: 'AI服务器', baseWeight: 0.72, core: true },
  { symbol: 'SNDKUSDT', ticker: 'SNDK', name: '闪迪', enName: 'SanDisk', assetClass: 'stocks', sector: '存储芯片', baseWeight: 0.86, core: true },
  { symbol: 'NBISUSDT', ticker: 'NBIS', name: 'Nebius', enName: 'Nebius Group', assetClass: 'stocks', sector: 'AI算力云', baseWeight: 0.75, core: false },
  { symbol: 'QQQUSDT', ticker: 'QQQ', name: '纳指100 ETF', enName: 'Invesco QQQ', assetClass: 'etf', sector: '美股指数ETF', baseWeight: 0.9, core: true },
  { symbol: 'SPYUSDT', ticker: 'SPY', name: '标普500 ETF', enName: 'SPDR S&P 500', assetClass: 'etf', sector: '美股指数ETF', baseWeight: 0.9, core: true },
  { symbol: 'SOXLUSDT', ticker: 'SOXL', name: '3倍做多半导体', enName: 'Direxion SOXL', assetClass: 'etf', sector: '杠杆ETF', baseWeight: 0.94, core: true },
  { symbol: 'SOXSUSDT', ticker: 'SOXS', name: '3倍做空半导体', enName: 'Direxion SOXS', assetClass: 'etf', sector: '杠杆ETF', baseWeight: 0.88, core: false },
  { symbol: 'TQQQUSDT', ticker: 'TQQQ', name: '3倍做多纳指', enName: 'ProShares TQQQ', assetClass: 'etf', sector: '杠杆ETF', baseWeight: 0.84, core: false },
  { symbol: 'SQQQUSDT', ticker: 'SQQQ', name: '3倍做空纳指', enName: 'ProShares SQQQ', assetClass: 'etf', sector: '杠杆ETF', baseWeight: 0.8, core: false },
  { symbol: 'IBITUSDT', ticker: 'IBIT', name: '贝莱德BTC ETF', enName: 'iShares IBIT', assetClass: 'etf', sector: '加密ETF', baseWeight: 0.8, core: false },
  { symbol: 'SOXXUSDT', ticker: 'SOXX', name: '费城半导体ETF', enName: 'iShares SOXX', assetClass: 'etf', sector: '行业ETF', baseWeight: 0.76, core: false },
  { symbol: 'EWYUSDT', ticker: 'EWY', name: '韩国MSCI ETF', enName: 'iShares EWY', assetClass: 'etf', sector: '海外ETF', baseWeight: 0.76, core: false },
  { symbol: 'KORUUSDT', ticker: 'KORU', name: '3倍做多韩国', enName: 'Direxion KORU', assetClass: 'etf', sector: '杠杆ETF', baseWeight: 0.76, core: false },
  { symbol: 'MSTUUSDT', ticker: 'MSTU', name: '2倍做多MSTR', enName: 'T-Rex MSTU', assetClass: 'etf', sector: '杠杆ETF', baseWeight: 0.76, core: false },
  { symbol: 'MUUUSDT', ticker: 'MUU', name: '2倍做多美光', enName: 'Direxion MUU', assetClass: 'etf', sector: '杠杆ETF', baseWeight: 0.76, core: false },
  { symbol: 'NFLXUSDT', ticker: 'NFLX', name: '奈飞', enName: 'Netflix', assetClass: 'stocks', sector: '流媒体', baseWeight: 0.76, core: false },
  { symbol: 'ORCLUSDT', ticker: 'ORCL', name: '甲骨文', enName: 'Oracle', assetClass: 'stocks', sector: '云计算', baseWeight: 0.76, core: false },
  { symbol: 'ARMUSDT', ticker: 'ARM', name: 'ARM', enName: 'Arm Holdings', assetClass: 'stocks', sector: '半导体', baseWeight: 0.74, core: false },
  { symbol: 'JNJUSDT', ticker: 'JNJ', name: '强生', enName: 'Johnson & Johnson', assetClass: 'stocks', sector: '医疗健康', baseWeight: 0.7, core: false },
  { symbol: 'BACUSDT', ticker: 'BAC', name: '美国银行', enName: 'Bank of America', assetClass: 'stocks', sector: '金融', baseWeight: 0.7, core: false },
  { symbol: 'PFEUSDT', ticker: 'PFE', name: '辉瑞', enName: 'Pfizer', assetClass: 'stocks', sector: '医药', baseWeight: 0.68, core: false },
  { symbol: 'OXYUSDT', ticker: 'OXY', name: '西方石油', enName: 'Occidental', assetClass: 'stocks', sector: '能源', baseWeight: 0.68, core: false },
  { symbol: 'NIOUSDT', ticker: 'NIO', name: '蔚来', enName: 'NIO', assetClass: 'stocks', sector: '中概电车', baseWeight: 0.68, core: false },
].map((item) => enrichAssetClassification(item));

// C12: Classify every ticker into stock, standard ETF, or leveraged 2x-3x ETF.
export function enrichAssetClassification(item) {
  const ticker = String(item.ticker || '').toUpperCase();
  const lev = LEVERAGED_ETF_MAP[ticker] || null;
  if (lev) {
    return {
      ...item,
      assetClass: 'etf',
      assetKind: 'leveraged_etf',
      isLeveragedEtf: true,
      etfLeverageLabel: lev.label,
      etfLeverageMult: lev.mult,
    };
  }
  if (item.assetClass === 'etf' || REGULAR_ETF_SET.has(ticker)) {
    return {
      ...item,
      assetClass: 'etf',
      assetKind: 'etf',
      isLeveragedEtf: false,
      etfLeverageLabel: null,
      etfLeverageMult: 1,
    };
  }
  return {
    ...item,
    assetClass: 'stocks',
    assetKind: 'stock',
    isLeveragedEtf: false,
    etfLeverageLabel: null,
    etfLeverageMult: 1,
  };
}

export const KNOWN_BY_SYMBOL = new Map(KNOWN_STOCK_PERPS.map((item) => [item.symbol, item]));
export const KNOWN_BY_TICKER = new Map(KNOWN_STOCK_PERPS.map((item) => [item.ticker, item]));

// C4: Auto-identify all active Binance TradFi US equity perpetual contracts from live exchangeInfo.
export function filterBinanceStockPerps(exchangeSymbols = []) {
  const found = [];
  const seen = new Set();

  for (const s of exchangeSymbols) {
    if (s.status !== 'TRADING' || s.quoteAsset !== 'USDT') continue;

    const ct = String(s.contractType || '');
    const ut = String(s.underlyingType || '');
    const isTradFiUsEquity = ct === 'TRADIFI_PERPETUAL' && ut === 'EQUITY';
    const isLegacyEquityPerp = ct === 'PERPETUAL' && ut === 'EQUITY';

    if (!isTradFiUsEquity && !isLegacyEquityPerp) continue;
    if (seen.has(s.symbol)) continue;
    seen.add(s.symbol);

    const known = KNOWN_BY_SYMBOL.get(s.symbol);
    const ticker = known ? known.ticker : s.baseAsset;

    found.push(
      enrichAssetClassification({
        symbol: s.symbol,
        ticker,
        name: known ? known.name : ticker,
        enName: known ? known.enName : ticker,
        assetClass: known ? known.assetClass : 'stocks',
        sector: known ? known.sector : '美股永续',
        baseWeight: known ? known.baseWeight : 0.72,
        core: known ? Boolean(known.core) : false,
      }),
    );
  }

  return found.length > 0 ? found : KNOWN_STOCK_PERPS;
}
