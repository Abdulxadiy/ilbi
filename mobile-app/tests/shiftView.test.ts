import { CASH_LINES, OTHER_LINES, ledgerLines, shiftAge, signed } from '../src/features/cashbox/shiftView';
import { shiftDifference } from '../src/features/cashbox/shiftClose';

const zeros = (fields: string[]) => Object.fromEntries(fields.flatMap(field => [[field + '_uzs', '0.00'], [field + '_usd', '0.00']]));

describe('the shift screen’s numbers', () => {
  test('the drawer lines keep the opening cash and drop empty ones; fields an older server leaves out are skipped', () => {
    const values = { ...zeros(CASH_LINES.map(line => line.field)), total_sale_cash_uzs: '1180000.00', total_expenses_usd: '12.00', total_sale_card_uzs: '0.00', total_sale_card_usd: '0.00' };
    expect(ledgerLines(values, CASH_LINES, ['opening_cash']).map(line => [line.field, line.sign, line.uzs, line.usd])).toEqual([
      ['opening_cash', 0, '0.00', '0.00'], ['total_sale_cash', 1, '1180000.00', '0.00'], ['total_expenses', -1, '0.00', '12.00'],
    ]);
    // No card sales and no discount, refund or bonus fields from this server: nothing outside the drawer to show.
    expect(ledgerLines(values, OTHER_LINES)).toEqual([]);
    expect(signed('1180000.00', 1)).toMatch(/^\+ 1\s180\s000$/);
    expect(signed('12000.50', -1)).toMatch(/^− 12\s000,5$/);
    expect(signed('250000.00', 0)).toMatch(/^250\s000$/);
  });

  test('the shift’s age is told in the shop’s time', () => {
    const start = Date.parse('2026-12-15T09:00:00+05:00');
    expect(shiftAge('2026-12-15T09:00:00+05:00', start + 200 * 60000)).toBe('Bugun 09:00 dan · 3 soat 20 daqiqa');
    expect(shiftAge('2026-12-15T09:00:00+05:00', start + 20000)).toBe('Bugun 09:00 dan · hozirgina');
    expect(shiftAge('2026-12-15T21:30:00+05:00', Date.parse('2026-12-16T08:15:00+05:00'))).toBe('Kecha 21:30 dan · 10 soat 45 daqiqa');
    expect(shiftAge('2026-12-13T09:00:00+05:00', start + 3 * 3600000)).toBe('13.12 09:00 dan · 2 kun 3 soat');
    expect(shiftAge(null)).toBe('');
    expect(shiftAge('not a date')).toBe('');
  });

  test('the counted cash says whether the drawer is short or over', () => {
    const values = { expected_cash_uzs: '1403000.00', expected_cash_usd: '0.00' };
    expect(shiftDifference(values, '', '0')).toBeNull();
    expect(shiftDifference(values, '1403000', '0')).toEqual({ even: true, short: false, text: 'Kassa to‘liq: farq yo‘q.' });
    expect(shiftDifference(values, '1395000', '0')).toMatchObject({ even: false, short: true });
    expect(shiftDifference(values, '1410000', '0')).toMatchObject({ even: false, short: false });
  });
});
