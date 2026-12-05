import { formatDate, shopDayKey } from './displayFormat.js';

/**
 * The rows a sales chart draws, one per day the server answered with.
 *
 * Only figures that were sent are drawn. An empty answer is one flat zero day,
 * and a single day stays one total: it is not spread over guessed hours.
 */
export function chartRows(chartData, { asLine = true, period = 'today', today = shopDayKey() } = {}) {
  const sent = Array.isArray(chartData) ? chartData : [];
  const rows = sent.length ? sent : [{ date: today, sales_count: 0, isEmpty: true }];
  if (rows.length !== 1 || !asLine) return rows;
  // A line needs two ends. The day starts empty; what happened between then and its total is not known.
  const [day] = rows;
  return [
    { date: day.date, label: 'Kun boshi', sales_count: 0, isEmpty: Boolean(day.isEmpty) },
    period === 'today' ? { ...day, label: 'Hozir' } : day,
  ];
}

/** "05.12" under the axis, or the row's own name. */
export function chartDayLabel(row) {
  return row.label || formatDate(row.date, '').slice(0, 5);
}

/** "05.12.2026 · Hozir" at the top of the tooltip. */
export function chartDayTitle(row) {
  const day = formatDate(row.date, '');
  return row.label && day ? `${day} · ${row.label}` : row.label || day;
}

const STEPS = [1, 2, 2.5, 5];

/**
 * Evenly spaced axis values with a round step that cover every value: 0, 2 mln, 4 mln, 6 mln, 8 mln.
 * The axis starts at zero (or lower for a loss) and reaches at least `floor`.
 */
export function axisTicks(values, { floor = 1000, count = 4 } = {}) {
  const numbers = values.map(Number).filter(Number.isFinite);
  const low = Math.min(0, ...numbers);
  const high = Math.max(floor, ...numbers);
  for (let power = 10 ** Math.floor(Math.log10((high - low) / count)); ; power *= 10) {
    for (const factor of STEPS) {
      const step = factor * power;
      const bottom = Math.floor(low / step) * step || 0;
      if (bottom + step * count >= high) return Array.from({ length: count + 1 }, (_, index) => bottom + step * index);
    }
  }
}
