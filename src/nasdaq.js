import { etWallTimeToDate, formatBjDateTime, getNasdaqSession } from './sessions.js';

const NASDAQ_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  Origin: 'https://www.nasdaq.com',
  Referer: 'https://www.nasdaq.com/',
};

function parseUsd(val) {
  if (val === null || val === undefined) return null;
  const cleaned = String(val).replace(/[$,%\s,]/g, '');
  if (!cleaned || cleaned === 'N/A' || cleaned === 'NA') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseUsDate(str) {
  if (!str || str === 'N/A' || str === 'NA') return null;
  const slash = String(str).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) {
    return { year: Number(slash[3]), month: Number(slash[1]), day: Number(slash[2]) };
  }
  const d = new Date(str);
  if (!Number.isNaN(d.getTime())) {
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
  }
  return null;
}

function isoDate(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 86400 * 1000);
}

async function fetchJson(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: NASDAQ_HEADERS, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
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

// C6: Fetch free public US stock or ETF official close, reference price, and dividend metadata from api.nasdaq.com.
export async function fetchSingleNasdaqQuote(item) {
  const primaryClass = item.assetClass || 'stocks';
  const fallbackClass = primaryClass === 'etf' ? 'stocks' : 'etf';

  async function tryClass(ac) {
    const [infoRes, summaryRes, divRes] = await Promise.allSettled([
      fetchJson(`https://api.nasdaq.com/api/quote/${encodeURIComponent(item.ticker)}/info?assetclass=${ac}`),
      fetchJson(`https://api.nasdaq.com/api/quote/${encodeURIComponent(item.ticker)}/summary?assetclass=${ac}`),
      fetchJson(`https://api.nasdaq.com/api/quote/${encodeURIComponent(item.ticker)}/dividends?assetclass=${ac}`),
    ]);

    const info = infoRes.status === 'fulfilled' ? infoRes.value?.data : null;
    const summary = summaryRes.status === 'fulfilled' ? summaryRes.value?.data?.summaryData : null;
    const divRows = divRes.status === 'fulfilled' ? (divRes.value?.data?.dividends?.rows || []) : [];

    if (!info?.primaryData) return null;

    const lastSale = parseUsd(info.primaryData.lastSalePrice);
    if (!lastSale) return null;
    const prevClose = parseUsd(summary?.PreviousClose?.value) ?? lastSale;
    const secondaryPrice = parseUsd(info.secondaryData?.lastSalePrice);
    const changePct = parseUsd(info.primaryData.percentageChange) ?? 0;

    const latestDiv = divRows[0] || null;
    const exDateStr = latestDiv?.exOrEffDate || summary?.ExDividendDate?.value || null;
    const divAmount = parseUsd(latestDiv?.amount) ?? (parseUsd(summary?.AnnualizedDividend?.value) ? parseUsd(summary.AnnualizedDividend.value) / 4 : null);

    return {
      ticker: item.ticker,
      companyName: info.companyName || item.enName,
      exchange: info.exchange || 'NASDAQ',
      officialClose: lastSale,
      previousClose: prevClose,
      afterHoursRef: secondaryPrice ?? lastSale,
      usRefPrice: secondaryPrice ?? lastSale,
      usChangePct: changePct,
      lastTradeTimestamp: info.primaryData.lastTradeTimestamp || '',
      marketStatus: info.marketStatus || 'Closed',
      usShareVolume: parseUsd(info.primaryData.volume) ?? 0,
      dividend: exDateStr
        ? {
            exDateRaw: exDateStr,
            exDateParsed: parseUsDate(exDateStr),
            paymentDateRaw: latestDiv?.paymentDate || summary?.DividendPaymentDate?.value || null,
            amountUsd: divAmount,
            annualizedUsd: parseUsd(summary?.AnnualizedDividend?.value),
            yieldPct: parseUsd(summary?.Yield?.value),
          }
        : null,
      fetchedAt: Date.now(),
    };
  }

  return (await tryClass(primaryClass)) || (await tryClass(fallbackClass));
}

// C6: Fetch free public US stock official close, reference price, and dividend metadata from api.nasdaq.com.
export async function fetchNasdaqQuotes(symbols) {
  const out = {};
  let okCount = 0;

  await mapWithConcurrency(symbols, 6, async (item) => {
    try {
      const q = await fetchSingleNasdaqQuote(item);
      if (q) {
        out[item.ticker] = q;
        okCount += 1;
      }
    } catch {
      out[item.ticker] = null;
    }
  });

  return { quotes: out, okCount, fetchedAt: Date.now() };
}

const MACRO_IMPORTANCE_PATTERNS = [
  { re: /\bCore CPI\b/i, zh: '美国核心 CPI 通胀', importance: 'high' },
  { re: /^CPI\b/i, zh: '美国 CPI 消费者物价指数', importance: 'high' },
  { re: /\bNonfarm Payrolls\b/i, zh: '美国非农就业人数 (NFP)', importance: 'high' },
  { re: /\bUnemployment Rate\b/i, zh: '美国失业率', importance: 'high' },
  { re: /\bFOMC\b|Fed Interest Rate|Federal Funds Rate/i, zh: '美联储 FOMC 利率决议', importance: 'high' },
  { re: /\bCore PCE\b|\bPCE Price Index\b/i, zh: '美国 PCE 通胀数据', importance: 'high' },
  { re: /\bGDP\b/i, zh: '美国 GDP 经济增速', importance: 'high' },
  { re: /\bCore PPI\b|^PPI\b/i, zh: '美国 PPI 生产者物价指数', importance: 'medium' },
  { re: /\bRetail Sales\b|\bCore Retail Sales\b/i, zh: '美国零售销售数据', importance: 'medium' },
  { re: /\bADP Employment\b/i, zh: '美国 ADP 就业数据', importance: 'medium' },
  { re: /\bInitial Jobless Claims\b|\bContinuing Jobless Claims\b/i, zh: '美国初请/续请失业金人数', importance: 'medium' },
  { re: /\bISM Manufacturing\b|\bISM Services\b/i, zh: '美国 ISM 采购经理人指数', importance: 'medium' },
  { re: /\bConsumer Confidence\b|\bConsumer Sentiment\b/i, zh: '美国消费者信心指数', importance: 'medium' },
  { re: /\bFederal Budget\b/i, zh: '美国联邦预算余额', importance: 'low' },
  { re: /\bNY Fed 1-Year\b/i, zh: '纽约联储通胀预期', importance: 'medium' },
  { re: /\bBuilding Permits\b|\bHousing Starts\b/i, zh: '美国营建许可与新屋开工', importance: 'low' },
];

// C10: Standard financial calendar only (earnings, US macro data, ex-dividend dates, stock lockup expirations), converted to Beijing Time and labeled with Nasdaq session (C7).
export async function fetchNasdaqCalendar(symbols, quotesByTicker = {}, now = new Date()) {
  const watchedTickers = new Set(symbols.map((s) => s.ticker));
  const events = [];

  // C10: Query weekday US trading dates only (Nasdaq weekend date queries echo prior Friday data).
  const dateStrings = [];
  for (let i = 0; i <= 14; i += 1) {
    const d = addDays(now, i);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    dateStrings.push(isoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()));
  }

  const macroResults = await mapWithConcurrency(dateStrings, 4, async (ds) => {
    try {
      const res = await fetchJson(`https://api.nasdaq.com/api/calendar/economicevents?date=${ds}`);
      return { ds, rows: res?.data?.rows || [] };
    } catch {
      return { ds, rows: [] };
    }
  });

  const seenMacro = new Set();
  for (const { ds, rows } of macroResults) {
    const [y, m, d] = ds.split('-').map(Number);
    for (const row of rows) {
      if (row.country !== 'United States') continue;
      const matched = MACRO_IMPORTANCE_PATTERNS.find((p) => p.re.test(row.eventName || ''));
      if (!matched) continue;

      const timeMatch = String(row.gmt || '').match(/^(\d{1,2}):(\d{2})$/);
      const etHour = timeMatch ? Number(timeMatch[1]) : 8;
      const etMin = timeMatch ? Number(timeMatch[2]) : 30;
      const dedupeKey = `${ds}|${etHour}:${etMin}|${matched.zh}`;
      if (seenMacro.has(dedupeKey)) continue;
      seenMacro.add(dedupeKey);

      const eventDate = etWallTimeToDate(y, m, d, etHour, etMin);
      const session = getNasdaqSession(eventDate);
      const consensus = (row.consensus || '').replace(/&nbsp;/g, '').trim();
      const previous = (row.previous || '').replace(/&nbsp;/g, '').trim();

      events.push({
        id: `macro-${dedupeKey}`,
        category: 'macro',
        categoryLabel: '美国宏观',
        ticker: 'US',
        isWatched: true,
        title: matched.zh,
        enTitle: row.eventName,
        importance: matched.importance,
        timestampMs: eventDate.getTime(),
        bjTimeText: formatBjDateTime(eventDate),
        etTimeText: `${ds} ${String(etHour).padStart(2, '0')}:${String(etMin).padStart(2, '0')} ET`,
        sessionId: session.id,
        sessionName: session.name,
        sessionColor: session.color,
        detail: [
          consensus ? `预期 ${consensus}` : null,
          previous ? `前值 ${previous}` : null,
        ].filter(Boolean).join(' · ') || '美国重磅宏观数据公布',
        source: 'Nasdaq 公开宏观日历',
      });
    }
  }

  const upcomingDates = dateStrings.slice(0, 10);
  const [earningsResults, dividendCalResults] = await Promise.all([
    mapWithConcurrency(upcomingDates, 4, async (ds) => {
      try {
        const res = await fetchJson(`https://api.nasdaq.com/api/calendar/earnings?date=${ds}`);
        return { ds, rows: res?.data?.rows || [] };
      } catch {
        return { ds, rows: [] };
      }
    }),
    mapWithConcurrency(upcomingDates, 4, async (ds) => {
      try {
        const res = await fetchJson(`https://api.nasdaq.com/api/calendar/dividends?date=${ds}`);
        return { ds, rows: res?.data?.calendar?.rows || [] };
      } catch {
        return { ds, rows: [] };
      }
    }),
  ]);

  const seenEarnings = new Set();
  for (const { ds, rows } of earningsResults) {
    const [y, m, d] = ds.split('-').map(Number);
    for (const row of rows) {
      const ticker = String(row.symbol || '').toUpperCase();
      const isWatched = watchedTickers.has(ticker);
      const mcap = parseUsd(row.marketCap) || 0;
      if (!isWatched && mcap < 20_000_000_000) continue;

      const key = `${ds}|${ticker}`;
      if (seenEarnings.has(key)) continue;
      seenEarnings.add(key);

      const isPre = row.time === 'time-pre-market';
      const isAfter = row.time === 'time-after-hours';
      const etHour = isPre ? 7 : isAfter ? 16 : 16;
      const etMin = isPre ? 30 : 5;
      const eventDate = etWallTimeToDate(y, m, d, etHour, etMin);
      const session = getNasdaqSession(eventDate);

      events.push({
        id: `earn-${key}`,
        category: 'earnings',
        categoryLabel: '标的财报',
        ticker,
        isWatched,
        title: `${ticker} 财报发布 (${isPre ? '美股盘前' : isAfter ? '美股盘后' : '预计盘后'})`,
        enTitle: row.name || ticker,
        importance: isWatched ? 'high' : 'medium',
        timestampMs: eventDate.getTime(),
        bjTimeText: formatBjDateTime(eventDate),
        etTimeText: `${ds} ${isPre ? '盘前' : '盘后'} ET`,
        sessionId: session.id,
        sessionName: session.name,
        sessionColor: session.color,
        detail: [
          row.fiscalQuarterEnding ? `财季 ${row.fiscalQuarterEnding}` : null,
          row.epsForecast ? `预期EPS ${row.epsForecast}` : null,
          isWatched ? '币安永续监控标的' : '美股大盘权重财报',
        ].filter(Boolean).join(' · '),
        source: 'Nasdaq 公开财报日历',
      });
    }
  }

  const seenDiv = new Set();
  for (const { ds, rows } of dividendCalResults) {
    for (const row of rows) {
      const ticker = String(row.symbol || '').toUpperCase();
      const isWatched = watchedTickers.has(ticker);
      if (!isWatched) continue;

      const parsed = parseUsDate(row.dividend_Ex_Date) || parseUsDate(ds);
      if (!parsed) continue;
      const key = `${isoDate(parsed.year, parsed.month, parsed.day)}|${ticker}`;
      if (seenDiv.has(key)) continue;
      seenDiv.add(key);

      const exDate = etWallTimeToDate(parsed.year, parsed.month, parsed.day, 9, 30);
      const adjDate = addDays(exDate, -1);
      const session = getNasdaqSession(exDate);

      events.push({
        id: `div-${key}`,
        category: 'dividend',
        categoryLabel: '分红除息',
        ticker,
        isWatched: true,
        title: `${ticker} 美股分红除息日 ($${Number(row.dividend_Rate || 0).toFixed(2)}/股)`,
        enTitle: row.companyName || ticker,
        importance: 'high',
        timestampMs: exDate.getTime(),
        bjTimeText: formatBjDateTime(exDate),
        etTimeText: `${isoDate(parsed.year, parsed.month, parsed.day)} 09:30 ET`,
        sessionId: session.id,
        sessionName: session.name,
        sessionColor: session.color,
        detail: `每股派息 $${Number(row.dividend_Rate || 0).toFixed(2)} · 币安美股永续自除息前一日 (${formatBjDateTime(adjDate)}) 启动分红资金费率调整`,
        source: 'Nasdaq 公开分红日历',
      });
    }
  }

  for (const item of symbols) {
    const q = quotesByTicker[item.ticker];
    if (!q?.dividend?.exDateParsed) continue;
    const p = q.dividend.exDateParsed;
    const exDate = etWallTimeToDate(p.year, p.month, p.day, 9, 30);
    const diffDays = (exDate.getTime() - now.getTime()) / 86400000;
    if (diffDays < -7 || diffDays > 45) continue;
    const key = `${isoDate(p.year, p.month, p.day)}|${item.ticker}`;
    if (seenDiv.has(key)) continue;
    seenDiv.add(key);

    const adjDate = addDays(exDate, -1);
    const session = getNasdaqSession(exDate);
    const amt = q.dividend.amountUsd ? `$${q.dividend.amountUsd.toFixed(2)}/股` : '现金分红';

    events.push({
      id: `div-stock-${key}`,
      category: 'dividend',
      categoryLabel: '分红除息',
      ticker: item.ticker,
      isWatched: true,
      title: `${item.ticker} 美股分红除息日 (${amt})`,
      enTitle: q.companyName || item.enName,
      importance: diffDays >= -1 ? 'high' : 'low',
      timestampMs: exDate.getTime(),
      bjTimeText: formatBjDateTime(exDate),
      etTimeText: `${isoDate(p.year, p.month, p.day)} 09:30 ET`,
      sessionId: session.id,
      sessionName: session.name,
      sessionColor: session.color,
      detail: `${diffDays < 0 ? '近期已除息' : '即将除息'} · 派息日 ${q.dividend.paymentDateRaw || '待公布'} · 币安永续调整起点 ${formatBjDateTime(adjDate)}`,
      source: 'Nasdaq 标的股息接口',
    });
  }

  const sixMonthsAgo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 6, 1));
  const fiveMonthsAgo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
  const ipoMonths = [
    `${sixMonthsAgo.getUTCFullYear()}-${String(sixMonthsAgo.getUTCMonth() + 1).padStart(2, '0')}`,
    `${fiveMonthsAgo.getUTCFullYear()}-${String(fiveMonthsAgo.getUTCMonth() + 1).padStart(2, '0')}`,
  ];

  const ipoResults = await mapWithConcurrency(ipoMonths, 2, async (ym) => {
    try {
      const res = await fetchJson(`https://api.nasdaq.com/api/ipo/calendar?date=${ym}`);
      return res?.data?.priced?.rows || [];
    } catch {
      return [];
    }
  });

  const seenLockup = new Set();
  for (const rows of ipoResults) {
    for (const row of rows) {
      const ticker = String(row.proposedTickerSymbol || '').trim();
      if (!ticker || /'U$|U$|W$/i.test(ticker)) continue;
      const offerAmt = parseUsd(row.dollarValueOfSharesOffered) || 0;
      const isWatched = watchedTickers.has(ticker);
      if (!isWatched && offerAmt < 80_000_000) continue;

      const priced = parseUsDate(row.pricedDate);
      if (!priced) continue;
      // C7, C10: Add 180 calendar days first and then map 09:30 ET using the unlock date's own DST offset.
      const unlockCal = new Date(Date.UTC(priced.year, priced.month - 1, priced.day + 180));
      const dow = unlockCal.getUTCDay();
      if (dow === 6) unlockCal.setUTCDate(unlockCal.getUTCDate() + 2);
      else if (dow === 0) unlockCal.setUTCDate(unlockCal.getUTCDate() + 1);
      const unlockDate = etWallTimeToDate(
        unlockCal.getUTCFullYear(),
        unlockCal.getUTCMonth() + 1,
        unlockCal.getUTCDate(),
        9,
        30,
      );
      const diffDays = (unlockDate.getTime() - now.getTime()) / 86400000;
      if (diffDays < -2 || diffDays > 21) continue;

      const key = `${ticker}|${isoDate(unlockDate.getUTCFullYear(), unlockDate.getUTCMonth() + 1, unlockDate.getUTCDate())}`;
      if (seenLockup.has(key)) continue;
      seenLockup.add(key);

      const session = getNasdaqSession(unlockDate);
      events.push({
        id: `lockup-${key}`,
        category: 'lockup',
        categoryLabel: '股票解禁',
        ticker,
        isWatched,
        title: `${ticker} IPO 180天锁定期预计解禁`,
        enTitle: row.companyName || ticker,
        importance: isWatched ? 'high' : 'low',
        timestampMs: unlockDate.getTime(),
        bjTimeText: formatBjDateTime(unlockDate),
        etTimeText: `${isoDate(unlockDate.getUTCFullYear(), unlockDate.getUTCMonth() + 1, unlockDate.getUTCDate())} 09:30 ET`,
        sessionId: session.id,
        sessionName: session.name,
        sessionColor: session.color,
        detail: `IPO 定价日 ${row.pricedDate} · 募资 ${row.dollarValueOfSharesOffered || '-'} · 按美股常规 180 天锁定期推算`,
        source: 'Nasdaq IPO 公开日历推算',
      });
    }
  }

  events.sort((a, b) => a.timestampMs - b.timestampMs);
  return { events, fetchedAt: Date.now() };
}
