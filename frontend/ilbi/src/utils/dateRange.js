// Date ranges picked on a calendar or from a preset, shared by every page that filters by date.
// Day keys are "YYYY-MM-DD" shop days (Tashkent), never browser-local dates, so a preset means
// the same days on every computer.

export const RANGE_PRESETS = [
  { value: 'today', label: 'Bugun' },
  { value: 'yesterday', label: 'Kecha' },
  { value: 'week', label: '7 kun' },
  { value: 'month', label: 'Shu oy' },
  { value: 'last_month', label: 'O‘tgan oy' },
  { value: 'year', label: 'Shu yil' },
];

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;

function dayKey(date) {
  return date.toISOString().slice(0, 10);
}

function utcDay(key) {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

/** A real calendar day written as "YYYY-MM-DD" (not "2026-02-30"). */
export function isDayKey(value) {
  return DAY_KEY.test(value || '') && dayKey(utcDay(value)) === value;
}

/** The day key `days` after (or before, when negative) a day key. */
export function shiftDayKey(key, days) {
  return dayKey(new Date(utcDay(key).getTime() + days * DAY_MS));
}

/** The days of a preset, counted from the shop's today. An unknown preset means this month. */
export function presetRange(preset, todayKey) {
  const today = utcDay(todayKey);
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  switch (preset) {
    case 'today':
      return { dateFrom: todayKey, dateTo: todayKey };
    case 'yesterday': {
      const yesterday = shiftDayKey(todayKey, -1);
      return { dateFrom: yesterday, dateTo: yesterday };
    }
    case 'week':
      return { dateFrom: shiftDayKey(todayKey, -6), dateTo: todayKey };
    // Rolling windows some analysis pages offer (not in RANGE_PRESETS).
    case 'days30':
      return { dateFrom: shiftDayKey(todayKey, -29), dateTo: todayKey };
    case 'days90':
      return { dateFrom: shiftDayKey(todayKey, -89), dateTo: todayKey };
    case 'last_month':
      return {
        dateFrom: dayKey(new Date(Date.UTC(year, month - 1, 1))),
        dateTo: dayKey(new Date(Date.UTC(year, month, 0))),
      };
    case 'year':
      return { dateFrom: `${year}-01-01`, dateTo: todayKey };
    case 'month':
    default:
      return { dateFrom: `${todayKey.slice(0, 8)}01`, dateTo: todayKey };
  }
}

/** The preset that gives exactly these days (the first one when two do), or '' for days picked by hand. */
export function presetOf(dateFrom, dateTo, todayKey, presets = RANGE_PRESETS) {
  const found = presets.find(({ value }) => {
    const range = presetRange(value, todayKey);
    return range.dateFrom === dateFrom && range.dateTo === dateTo;
  });
  return found ? found.value : '';
}

/** How many days the range covers, both ends included. */
export function rangeDays(dateFrom, dateTo) {
  return Math.round((utcDay(dateTo) - utcDay(dateFrom)) / DAY_MS) + 1;
}

/**
 * Why the range cannot be asked for, in Uzbek; '' when it can.
 * `optional` lets either end stay empty (a list without a date filter); `maxDays` caps the length.
 */
export function rangeProblem(dateFrom, dateTo, { maxDays = 0, optional = false } = {}) {
  if (optional && !dateFrom && !dateTo) return '';
  if (!optional && (!dateFrom || !dateTo)) return 'Ikkala sanani ham tanlang.';
  if ((dateFrom && !isDayKey(dateFrom)) || (dateTo && !isDayKey(dateTo))) return 'Sanani kalendardan tanlang.';
  if (dateFrom && dateTo && dateFrom > dateTo) return 'Boshlanish sanasi tugash sanasidan keyin bo‘lmasin.';
  if (maxDays && dateFrom && dateTo && rangeDays(dateFrom, dateTo) > maxDays) {
    return `Oraliq ko‘pi bilan ${maxDays} kun bo‘lishi mumkin.`;
  }
  return '';
}

/** "01.12.2026" for a day key. */
export function dayLabel(key) {
  if (!isDayKey(key)) return '';
  const [year, month, day] = key.split('-');
  return `${day}.${month}.${year}`;
}

/** "01.12.2026 – 06.12.2026", "06.12.2026" for one day, or an open end in words. */
export function rangeLabel(dateFrom, dateTo) {
  if (dateFrom && dateTo) return dateFrom === dateTo ? dayLabel(dateFrom) : `${dayLabel(dateFrom)} – ${dayLabel(dateTo)}`;
  if (dateFrom) return `${dayLabel(dateFrom)} dan`;
  if (dateTo) return `${dayLabel(dateTo)} gacha`;
  return 'Barcha vaqt';
}

/**
 * The dashboard's own period for a range: its four built-in periods where the days match (they
 * compare with the right previous period), and `custom` with both dates for anything else.
 */
export function dashboardQuery(dateFrom, dateTo, todayKey, chosen = '') {
  const builtIn = { today: 'today', week: 'this_week', month: 'this_month', year: 'this_year' };
  // The pill the user chose wins when it covers the same days as another one (on the 7th "Shu oy"
  // is also "7 kun"): the server compares this month with last month, not with the week before.
  const range = builtIn[chosen] ? presetRange(chosen, todayKey) : null;
  const preset = range && range.dateFrom === dateFrom && range.dateTo === dateTo
    ? chosen
    : presetOf(dateFrom, dateTo, todayKey, RANGE_PRESETS.filter(({ value }) => builtIn[value]));
  if (preset) return { period: builtIn[preset] };
  return { period: 'custom', start_date: dateFrom, end_date: dateTo };
}

/** "ilbi-savdolar-2026-12-01-2026-12-31.xlsx"; without dates "ilbi-savdolar.xlsx". */
export function rangeFileName(base, dateFrom, dateTo, extra = '') {
  const days = [dateFrom || 'boshidan', dateTo || 'bugungacha'];
  const period = dateFrom || dateTo ? `-${days.join('-')}` : '';
  return `${base}${period}${extra ? `-${extra}` : ''}.xlsx`;
}

/**
 * The days a remembered filter choice means today: "all" (no limit), a preset that rolls over
 * with the days, or fixed "custom" days (a broken remembered range means no limit).
 */
export function rangeOfChoice(preset, dateFrom, dateTo, todayKey) {
  if (!preset || preset === 'all') return { dateFrom: '', dateTo: '' };
  if (preset === 'custom') {
    const range = { dateFrom: dateFrom || '', dateTo: dateTo || '' };
    return rangeProblem(range.dateFrom, range.dateTo, { optional: true }) ? { dateFrom: '', dateTo: '' } : range;
  }
  return presetRange(preset, todayKey);
}
