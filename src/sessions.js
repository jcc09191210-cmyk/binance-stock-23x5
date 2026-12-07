const ET_PARTS_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZoneName: 'short',
});

const BJ_PARTS_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const WEEKDAY_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const WEEKDAY_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

// C7: Five Nasdaq 23/5 session definitions anchored to US Eastern Time and displayed in Beijing Time.
export const SESSIONS = {
  OVERNIGHT: {
    id: 'OVERNIGHT',
    name: '夜盘',
    enName: 'Overnight',
    etRange: '21:00–03:55 ET',
    color: '#06b6d4',
    liquidityHint: '美股夜盘刚开始覆盖北京时间白天，盘口通常比常规盘偏宽，建议留意价差。',
  },
  PRE_MARKET: {
    id: 'PRE_MARKET',
    name: '盘前',
    enName: 'Pre-Market',
    etRange: '04:00–09:30 ET',
    color: '#3b82f6',
    liquidityHint: '美股盘前流动性逐步抬升，重要宏观数据和盘前财报常在此段发布。',
  },
  REGULAR: {
    id: 'REGULAR',
    name: '常规盘',
    enName: 'Regular',
    etRange: '09:30–16:00 ET',
    color: '#10b981',
    liquidityHint: '美股主交易时段，通常买卖价差最窄、挂单深度最好、下单滑点最低。',
  },
  AFTER_HOURS: {
    id: 'AFTER_HOURS',
    name: '盘后',
    enName: 'After-Hours',
    etRange: '16:00–20:00 ET',
    color: '#a855f7',
    liquidityHint: '美股盘后成交逐步回落，盘后财报公布时短时波动和点差会迅速放大。',
  },
  PAUSE: {
    id: 'PAUSE',
    name: '暂停一小时',
    enName: 'Daily Pause',
    etRange: '20:00–21:00 ET',
    color: '#f59e0b',
    liquidityHint: '纳斯达克全市场暂停清算一小时；币安股票永续仍连续交易，但缺少美股现价锚定，点差往往较宽。',
  },
  WEEKEND: {
    id: 'WEEKEND',
    name: '周末休市',
    enName: 'Weekend Closed',
    etRange: 'Fri 20:00–Sun 21:00 ET',
    color: '#64748b',
    liquidityHint: '美股周末休市，币安股票永续照常交易，盘口偏薄且缺少美股现货引导，建议优先限价单。',
  },
};

export const ORDERED_TRADING_SESSIONS = ['OVERNIGHT', 'PRE_MARKET', 'REGULAR', 'AFTER_HOURS', 'PAUSE'];

function extractParts(formatter, date) {
  const parts = formatter.formatToParts(date);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    weekday: WEEKDAY_MAP[map.weekday] ?? 0,
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
    tzName: map.timeZoneName || '',
  };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function getEtParts(date = new Date()) {
  return extractParts(ET_PARTS_FMT, date);
}

export function getBjParts(date = new Date()) {
  return extractParts(BJ_PARTS_FMT, date);
}

export function isUsDst(date = new Date()) {
  const et = getEtParts(date);
  return et.tzName.includes('EDT');
}

// C7: Beijing-time schedule shifts 1 hour earlier during US Daylight Saving Time (EDT).
export function getBjSchedule(date = new Date()) {
  const dst = isUsDst(date);
  return {
    isDst: dst,
    dstLabel: dst ? '美国夏令时 (EDT, UTC-4)' : '美国冬令时 (EST, UTC-5)',
    slots: dst
      ? [
          { id: 'OVERNIGHT', name: '夜盘', bjRange: '09:00–15:55', etRange: '21:00–03:55 ET', startMinBj: 540, endMinBj: 955 },
          { id: 'PRE_MARKET', name: '盘前', bjRange: '16:00–21:30', etRange: '04:00–09:30 ET', startMinBj: 960, endMinBj: 1290 },
          { id: 'REGULAR', name: '常规盘', bjRange: '21:30–次日 04:00', etRange: '09:30–16:00 ET', startMinBj: 1290, endMinBj: 1680 },
          { id: 'AFTER_HOURS', name: '盘后', bjRange: '04:00–08:00', etRange: '16:00–20:00 ET', startMinBj: 240, endMinBj: 480 },
          { id: 'PAUSE', name: '暂停一小时', bjRange: '08:00–09:00', etRange: '20:00–21:00 ET', startMinBj: 480, endMinBj: 540 },
        ]
      : [
          { id: 'OVERNIGHT', name: '夜盘', bjRange: '10:00–16:55', etRange: '21:00–03:55 ET', startMinBj: 600, endMinBj: 1015 },
          { id: 'PRE_MARKET', name: '盘前', bjRange: '17:00–22:30', etRange: '04:00–09:30 ET', startMinBj: 1020, endMinBj: 1350 },
          { id: 'REGULAR', name: '常规盘', bjRange: '22:30–次日 05:00', etRange: '09:30–16:00 ET', startMinBj: 1350, endMinBj: 1740 },
          { id: 'AFTER_HOURS', name: '盘后', bjRange: '05:00–09:00', etRange: '16:00–20:00 ET', startMinBj: 300, endMinBj: 540 },
          { id: 'PAUSE', name: '暂停一小时', bjRange: '09:00–10:00', etRange: '20:00–21:00 ET', startMinBj: 540, endMinBj: 600 },
        ],
  };
}

// C7: Classify any instant into the exact Nasdaq 23/5 session using US Eastern Time.
export function getNasdaqSession(date = new Date()) {
  const et = getEtParts(date);
  const bj = getBjParts(date);
  const etMin = et.hour * 60 + et.minute;
  const schedule = getBjSchedule(date);

  let sessionId = 'REGULAR';
  let isOvernightCutover = false;
  let nextTransitionEtMin = null;
  let nextSessionId = null;
  let minutesUntilNext = 0;

  const isWeekend =
    et.weekday === 6 ||
    (et.weekday === 5 && etMin >= 20 * 60) ||
    (et.weekday === 0 && etMin < 21 * 60);

  if (isWeekend) {
    sessionId = 'WEEKEND';
    nextSessionId = 'OVERNIGHT';
    if (et.weekday === 5) {
      minutesUntilNext = (24 * 60 - etMin) + 24 * 60 + 21 * 60;
    } else if (et.weekday === 6) {
      minutesUntilNext = (24 * 60 - etMin) + 21 * 60;
    } else {
      minutesUntilNext = 21 * 60 - etMin;
    }
  } else if (etMin >= 21 * 60) {
    sessionId = 'OVERNIGHT';
    nextSessionId = 'PRE_MARKET';
    minutesUntilNext = (24 * 60 - etMin) + 4 * 60;
  } else if (etMin < 3 * 60 + 55) {
    sessionId = 'OVERNIGHT';
    nextSessionId = 'PRE_MARKET';
    minutesUntilNext = 4 * 60 - etMin;
  } else if (etMin < 4 * 60) {
    sessionId = 'OVERNIGHT';
    isOvernightCutover = true;
    nextSessionId = 'PRE_MARKET';
    minutesUntilNext = 4 * 60 - etMin;
  } else if (etMin < 9 * 60 + 30) {
    sessionId = 'PRE_MARKET';
    nextSessionId = 'REGULAR';
    minutesUntilNext = 9 * 60 + 30 - etMin;
  } else if (etMin < 16 * 60) {
    sessionId = 'REGULAR';
    nextSessionId = 'AFTER_HOURS';
    minutesUntilNext = 16 * 60 - etMin;
  } else if (etMin < 20 * 60) {
    sessionId = 'AFTER_HOURS';
    nextSessionId = et.weekday === 5 ? 'WEEKEND' : 'PAUSE';
    minutesUntilNext = 20 * 60 - etMin;
  } else {
    sessionId = 'PAUSE';
    nextSessionId = 'OVERNIGHT';
    minutesUntilNext = 21 * 60 - etMin;
  }

  const meta = SESSIONS[sessionId];
  const slot = schedule.slots.find((s) => s.id === sessionId);
  const nextMeta = SESSIONS[nextSessionId];
  const nextAt = new Date(date.getTime() + (minutesUntilNext * 60 - et.second) * 1000);
  const nextBj = getBjParts(nextAt);

  return {
    id: sessionId,
    name: meta.name,
    enName: meta.enName,
    color: meta.color,
    liquidityHint: meta.liquidityHint,
    isOvernightCutover,
    cutoverNote: isOvernightCutover
      ? '美东 03:55–04:00 夜盘转盘前切换窗口：美股夜盘挂单清理中，币安股票永续继续连续交易。'
      : null,
    bjRange: slot ? slot.bjRange : (schedule.isDst ? '周六 08:00–周一 09:00' : '周六 09:00–周一 10:00'),
    etRange: meta.etRange,
    isDst: schedule.isDst,
    dstLabel: schedule.dstLabel,
    bjTimeText: `${bj.year}-${pad2(bj.month)}-${pad2(bj.day)} ${WEEKDAY_ZH[bj.weekday]} ${pad2(bj.hour)}:${pad2(bj.minute)}:${pad2(bj.second)}`,
    etTimeText: `${et.year}-${pad2(et.month)}-${pad2(et.day)} ${pad2(et.hour)}:${pad2(et.minute)} ${et.tzName}`,
    nextSessionId,
    nextSessionName: nextMeta.name,
    nextSessionBjTime: `${pad2(nextBj.month)}-${pad2(nextBj.day)} ${pad2(nextBj.hour)}:${pad2(nextBj.minute)}`,
    secondsUntilNext: Math.max(0, minutesUntilNext * 60 - et.second),
    schedule: schedule.slots,
  };
}

// C7: Convert a US Eastern calendar date and HH:MM wall time into an exact UTC Date accounting for DST.
export function etWallTimeToDate(year, month, day, hour = 9, minute = 30) {
  const guessUtc = Date.UTC(year, month - 1, day, hour + 5, minute, 0);
  const probe = new Date(guessUtc);
  const offsetHours = isUsDst(probe) ? 4 : 5;
  const candidate = new Date(Date.UTC(year, month - 1, day, hour + offsetHours, minute, 0));
  const check = getEtParts(candidate);
  if (check.hour !== hour) {
    const correctedOffset = isUsDst(candidate) ? 4 : 5;
    return new Date(Date.UTC(year, month - 1, day, hour + correctedOffset, minute, 0));
  }
  return candidate;
}

export function formatBjDateTime(date) {
  const bj = getBjParts(date);
  return `${bj.year}-${pad2(bj.month)}-${pad2(bj.day)} ${WEEKDAY_ZH[bj.weekday]} ${pad2(bj.hour)}:${pad2(bj.minute)}`;
}

export function formatBjShort(date) {
  const bj = getBjParts(date);
  return `${pad2(bj.month)}-${pad2(bj.day)} ${pad2(bj.hour)}:${pad2(bj.minute)}`;
}
