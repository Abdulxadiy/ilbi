/**
 * One way to write numbers, money and dates on every page.
 *
 * Nothing here asks the browser for its own language or time zone. A browser
 * without Uzbek locale data printed "16,576,000" and "2026 M12 4", and a
 * computer set to another zone showed the same sale at another hour than the
 * history page. A shop's figures must read the same everywhere, and its day
 * is the day in Tashkent, as it is on the server.
 */
export const SHOP_TIME_ZONE = 'Asia/Tashkent';

// A no-break space: the digits of one number never split across two lines.
const GROUP = ' ';
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const WEEKDAYS = { Sun: 'yakshanba', Mon: 'dushanba', Tue: 'seshanba', Wed: 'chorshanba', Thu: 'payshanba', Fri: 'juma', Sat: 'shanba' };

function grouped(digits, separator) {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

/** 16576000 -> "16 576 000", 1250.5 -> "1 250,5". Trailing zeros of the fraction are dropped. */
export function formatNumber(value, maximumFractionDigits = 2, minimumFractionDigits = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  const [whole, rawFraction = ''] = Math.abs(number).toFixed(Math.min(Math.max(maximumFractionDigits, 0), 20)).split('.');
  const fraction = rawFraction.replace(/0+$/, '').padEnd(minimumFractionDigits, '0');
  const text = grouped(whole, GROUP) + (fraction ? ',' + fraction : '');
  return number < 0 && /[1-9]/.test(text) ? '-' + text : text;
}

const SCALES = [[1e9, 'mlrd'], [1e6, 'mln'], [1e3, 'ming']];

/** A chart axis has room for "16,6 mln", not for "16 576 000". */
export function formatCompactNumber(value, maximumFractionDigits = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  // 999 950 rounds to "1 mln", never to "1 000 ming".
  const scale = SCALES.find(([size]) => Math.abs(number) >= size * 0.99995);
  return scale ? `${formatNumber(number / scale[0], maximumFractionDigits)} ${scale[1]}` : formatNumber(number, 0);
}

/** Dollars keep the notation of the bank note: "$1,250.00". */
export function formatUSD(value) {
  const number = Number(value);
  const [whole, fraction] = Math.abs(Number.isFinite(number) ? number : 0).toFixed(2).split('.');
  const text = `$${grouped(whole, ',')}.${fraction}`;
  return number < 0 && /[1-9]/.test(text) ? '-' + text : text;
}

/** The dollar part beside a som figure: "+ $1,250.00", "− $7.00", and nothing for a shop without dollars. */
export function formatExtraUSD(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) < 0.005) return '';
  return `${number > 0 ? '+' : '−'} ${formatUSD(Math.abs(number))}`;
}

export function formatUZS(value) {
  return `${formatNumber(value)} UZS`;
}

/** An amount with its currency: "16 576 000 UZS" or "$1,250.00". */
export function formatMoney(value, currency = 'UZS') {
  return currency === 'USD' ? formatUSD(value) : `${formatNumber(value)} ${currency || 'UZS'}`;
}

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: SHOP_TIME_ZONE, hourCycle: 'h23', weekday: 'short',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function shopParts(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (value === null || value === undefined || value === '' || Number.isNaN(date.getTime())) return null;
  return Object.fromEntries(clock.formatToParts(date).map(part => [part.type, part.value]));
}

/** "04.12.2026" */
export function formatDate(value, fallback = '—') {
  const at = shopParts(value);
  return at ? `${at.day}.${at.month}.${at.year}` : fallback;
}

/** "21:27" */
export function formatTime(value, fallback = '—') {
  const at = shopParts(value);
  return at ? `${at.hour}:${at.minute}` : fallback;
}

/** "21:27:28" */
export function formatTimeSeconds(value, fallback = '—') {
  const at = shopParts(value);
  return at ? `${at.hour}:${at.minute}:${at.second}` : fallback;
}

/** "04.12.2026 21:27" */
export function formatDateTime(value, fallback = '—') {
  const at = shopParts(value);
  return at ? `${at.day}.${at.month}.${at.year} ${at.hour}:${at.minute}` : fallback;
}

/** "04.12.2026 21:27:28", for receipts and reports. */
export function formatDateTimeSeconds(value, fallback = '—') {
  const at = shopParts(value);
  return at ? `${at.day}.${at.month}.${at.year} ${at.hour}:${at.minute}:${at.second}` : fallback;
}

/** "04.12 21:27", where the year is plain from the context. */
export function formatShortDateTime(value, fallback = '—') {
  const at = shopParts(value);
  return at ? `${at.day}.${at.month} ${at.hour}:${at.minute}` : fallback;
}

/** The shop's calendar day of a moment, "2026-12-04"; today's when called without one. */
export function shopDayKey(value = Date.now()) {
  const at = shopParts(value);
  return at ? `${at.year}-${at.month}-${at.day}` : '';
}

/** "4-dekabr, 2026" for a moment or a "2026-12-04" day key. */
export function formatLongDate(value, fallback = '—') {
  const at = shopParts(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
  return at ? `${Number(at.day)}-${MONTHS[Number(at.month) - 1]}, ${at.year}` : fallback;
}

/** "juma" for a moment or a day key. */
export function weekdayName(value) {
  const at = shopParts(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
  return at ? WEEKDAYS[at.weekday] : '';
}
