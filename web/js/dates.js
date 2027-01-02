// =========================================================================
// Location-agnostic PlainDate helpers (uses Temporal.PlainDate when native)
// =========================================================================

const hasNativeTemporal = typeof globalThis.Temporal !== 'undefined' && typeof globalThis.Temporal.PlainDate === 'function';

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y, m) {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  if ([4, 6, 9, 11].includes(m)) return 30;
  return 31;
}

export function parsePlainDate(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function formatPlainDate(d) {
  return `${String(d.year).padStart(4, '0')}-${pad2(d.month)}-${pad2(d.day)}`;
}

export function todayPlainIso() {
  if (hasNativeTemporal) {
    return globalThis.Temporal.Now.plainDateISO().toString();
  }
  const now = new Date();
  return formatPlainDate({
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  });
}

export function addDaysIso(iso, delta) {
  if (hasNativeTemporal) {
    return globalThis.Temporal.PlainDate.from(iso).add({ days: delta }).toString();
  }
  const d = parsePlainDate(iso);
  if (!d) return iso;
  let { year, month, day } = d;
  day += delta;
  while (day > daysInMonth(year, month)) {
    day -= daysInMonth(year, month);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  while (day < 1) {
    month -= 1;
    if (month < 1) { month = 12; year -= 1; }
    day += daysInMonth(year, month);
  }
  return formatPlainDate({ year, month, day });
}

export function addMonthsIso(iso, delta) {
  if (hasNativeTemporal) {
    return globalThis.Temporal.PlainDate.from(iso).add({ months: delta }).toString();
  }
  const d = parsePlainDate(iso);
  if (!d) return iso;
  const totalMonths = d.year * 12 + (d.month - 1) + delta;
  const year = Math.floor(totalMonths / 12);
  const month = ((totalMonths % 12) + 12) % 12 + 1;
  const day = Math.min(d.day, daysInMonth(year, month));
  return formatPlainDate({ year, month, day });
}

export function weekdayOfIso(iso) {
  if (hasNativeTemporal) {
    const dow = globalThis.Temporal.PlainDate.from(iso).dayOfWeek;
    return dow === 7 ? 0 : dow;
  }
  const d = parsePlainDate(iso);
  if (!d) return 0;
  const t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  let y = d.year;
  if (d.month < 3) y -= 1;
  return (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + t[d.month - 1] + d.day) % 7;
}

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function formatHumanDate(iso) {
  const d = parsePlainDate(iso);
  if (!d) return iso;
  return `${WEEKDAY_LONG[weekdayOfIso(iso)]}, ${MONTH_NAMES[d.month - 1].slice(0, 3)} ${d.day}`;
}

export function formatShortDate(iso) {
  const d = parsePlainDate(iso);
  if (!d) return iso;
  return `${MONTH_NAMES[d.month - 1].slice(0, 3)} ${d.day}`;
}
