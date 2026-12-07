// Date ranges picked on the phone's calendar or from a preset; the same rules as the web's
// utils/dateRange.js. Day keys are "YYYY-MM-DD" shop days (Tashkent), never phone-local dates,
// so a preset means the same days on every phone.
import { isIsoDate } from './date';

export type DayRange = { dateFrom: string; dateTo: string };
export type RangePreset = 'today' | 'yesterday' | 'week' | 'month' | 'last_month' | 'year';
/** What a filter remembers: a preset that rolls over with the days, no limit, or days picked by hand. */
export type RangeChoice = RangePreset | 'all' | 'custom';

export const RANGE_PRESETS: { value: RangePreset; label: string }[] = [
  { value: 'today', label: 'Bugun' },
  { value: 'yesterday', label: 'Kecha' },
  { value: 'week', label: '7 kun' },
  { value: 'month', label: 'Shu oy' },
  { value: 'last_month', label: 'O‘tgan oy' },
  { value: 'year', label: 'Shu yil' },
];
export const ALL_TIME = 'Barcha vaqt';
export const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
/** Monday first, as calendars in Uzbekistan are. */
export const WEEKDAYS_SHORT = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];

const DAY_MS = 86400000;
const utcDay = (key: string) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));
const keyOf = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The shop's calendar day (Tashkent), "2026-12-06". */
export function shopToday(now = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}

/** A real calendar day written as "YYYY-MM-DD" (not "2026-02-30"). */
export const isDayKey = (value: string | null | undefined): value is string => typeof value === 'string' && isIsoDate(value);

/** The day key `days` after (or before, when negative) a day key. */
export function shiftDayKey(key: string, days: number): string {
  return keyOf(utcDay(key) + days * DAY_MS);
}

/** The days of a preset, counted from the shop's today. */
export function presetRange(preset: RangePreset, today: string): DayRange {
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7)) - 1;
  switch (preset) {
    case 'today': return { dateFrom: today, dateTo: today };
    case 'yesterday': { const day = shiftDayKey(today, -1); return { dateFrom: day, dateTo: day }; }
    case 'week': return { dateFrom: shiftDayKey(today, -6), dateTo: today };
    case 'last_month': return { dateFrom: keyOf(Date.UTC(year, month - 1, 1)), dateTo: keyOf(Date.UTC(year, month, 0)) };
    case 'year': return { dateFrom: year + '-01-01', dateTo: today };
    case 'month': default: return { dateFrom: today.slice(0, 8) + '01', dateTo: today };
  }
}

/** The preset that gives exactly these days (the first one when two do), or '' for days picked by hand. */
export function presetOf(range: DayRange, today: string, presets = RANGE_PRESETS): RangePreset | '' {
  const found = presets.find(({ value }) => {
    const days = presetRange(value, today);
    return days.dateFrom === range.dateFrom && days.dateTo === range.dateTo;
  });
  return found ? found.value : '';
}

/** How many days the range covers, both ends included. */
export function rangeDays(range: DayRange): number {
  return Math.round((utcDay(range.dateTo) - utcDay(range.dateFrom)) / DAY_MS) + 1;
}

/**
 * Why the range cannot be asked for, in Uzbek; '' when it can. `optional` lets both ends stay
 * empty (a list without a date filter); `maxDays` caps the length the server accepts.
 */
export function rangeProblem(range: DayRange, { maxDays = 0, optional = false } = {}): string {
  const { dateFrom, dateTo } = range;
  if (optional && !dateFrom && !dateTo) return '';
  if (!dateFrom || !dateTo) return 'Ikkala sanani ham tanlang.';
  if (!isDayKey(dateFrom) || !isDayKey(dateTo)) return 'Sanani kalendardan tanlang.';
  if (dateFrom > dateTo) return 'Boshlanish sanasi tugash sanasidan keyin bo‘lmasin.';
  if (maxDays && rangeDays(range) > maxDays) return 'Oraliq ko‘pi bilan ' + maxDays + ' kun bo‘lishi mumkin.';
  return '';
}

/** "01.12.2026" for a day key. */
export function dayLabel(key: string): string {
  return isDayKey(key) ? key.slice(8, 10) + '.' + key.slice(5, 7) + '.' + key.slice(0, 4) : '';
}

/** "01.12.2026 – 06.12.2026", "06.12.2026" for one day, or "Barcha vaqt" without dates. */
export function rangeLabel(range: DayRange): string {
  const { dateFrom, dateTo } = range;
  if (dateFrom && dateTo) return dateFrom === dateTo ? dayLabel(dateFrom) : dayLabel(dateFrom) + ' – ' + dayLabel(dateTo);
  if (dateFrom) return dayLabel(dateFrom) + ' dan';
  if (dateTo) return dayLabel(dateTo) + ' gacha';
  return ALL_TIME;
}

/** The name of a remembered choice: a preset's own name, "Barcha vaqt", or "Tanlangan kunlar". */
export function choiceLabel(choice: RangeChoice): string {
  if (choice === 'all') return ALL_TIME;
  if (choice === 'custom') return 'Tanlangan kunlar';
  return RANGE_PRESETS.find(preset => preset.value === choice)?.label || '';
}

/**
 * The days a remembered choice means today: no limit, a preset that rolls over with the days, or
 * fixed days picked by hand (broken remembered days mean no limit).
 */
export function rangeOfChoice(choice: RangeChoice, custom: DayRange, today: string): DayRange {
  if (choice === 'all') return { dateFrom: '', dateTo: '' };
  if (choice === 'custom') return rangeProblem(custom) ? { dateFrom: '', dateTo: '' } : { ...custom };
  return presetRange(choice, today);
}

/** The choice that a range picked on the calendar is: its preset when one matches, else custom days. */
export function choiceOf(range: DayRange, today: string, allowAll = false): RangeChoice {
  if (allowAll && !range.dateFrom && !range.dateTo) return 'all';
  return presetOf(range, today) || 'custom';
}

/** date_from/date_to for a list or export, without empty ends. */
export function rangeParams(range: DayRange): Record<string, string> {
  return { ...(range.dateFrom ? { date_from: range.dateFrom } : {}), ...(range.dateTo ? { date_to: range.dateTo } : {}) };
}

/**
 * The dashboard's own period for a range: its four built-in periods where the days match (they
 * compare with the right previous period), and `custom` with both dates for anything else.
 * `chosen` is the chip the person pressed: on the 7th the last seven days are also this month
 * so far, and the pressed one decides which previous period the dashboard compares with.
 */
export function dashboardQuery(range: DayRange, today: string, chosen?: RangeChoice): string {
  const builtIn: Partial<Record<RangePreset, string>> = { today: 'today', week: 'this_week', month: 'this_month', year: 'this_year' };
  const pressed = chosen && builtIn[chosen as RangePreset] ? presetOf(range, today, RANGE_PRESETS.filter(({ value }) => value === chosen)) : '';
  const preset = pressed || presetOf(range, today, RANGE_PRESETS.filter(({ value }) => builtIn[value]));
  if (preset) return 'period=' + builtIn[preset];
  return 'period=custom&start_date=' + range.dateFrom + '&end_date=' + range.dateTo;
}

/** "ilbi-savdolar-2026-12-01-2026-12-31.xlsx"; without dates "ilbi-savdolar.xlsx" (as on the web). */
export function rangeFileName(base: string, range: DayRange, extra = ''): string {
  const period = range.dateFrom || range.dateTo ? '-' + [range.dateFrom || 'boshidan', range.dateTo || 'bugungacha'].join('-') : '';
  return base + period + (extra ? '-' + extra : '') + '.xlsx';
}

// The calendar: months are "YYYY-MM" keys.
export const monthOf = (day: string) => day.slice(0, 7);

/** "Dekabr 2026" */
export function monthTitle(month: string): string {
  return MONTHS[Number(month.slice(5, 7)) - 1] + ' ' + month.slice(0, 4);
}

/** The month `count` months after (or before) a month. */
export function shiftMonth(month: string, count: number): string {
  return keyOf(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + count, 1)).slice(0, 7);
}

/** The month's weeks, Monday first; null where a week reaches into the next or previous month. */
export function monthWeeks(month: string): (string | null)[][] {
  const first = Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1);
  const length = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length }, (_, index) => keyOf(first + index * DAY_MS))];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

/**
 * A tap on a calendar day: the first tap starts new days, the second closes them (a day before
 * the start starts again from it), so two taps pick any range and one tap twice picks one day.
 */
export function pickDay(range: DayRange, day: string): DayRange {
  if (!range.dateFrom || range.dateTo) return { dateFrom: day, dateTo: '' };
  if (day < range.dateFrom) return { dateFrom: day, dateTo: '' };
  return { dateFrom: range.dateFrom, dateTo: day };
}
