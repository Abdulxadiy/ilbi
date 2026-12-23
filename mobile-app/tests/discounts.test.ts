import { discountPayload, itemDiscountView, limitPayload, limitProblem, parseDiscountRequest, planCart, saleDiscountView, voidRefund, type DiscountRequest, type PlanLineInput } from '../src/features/cart/discounts';

// The same cases as backend/apps/sales/tests/test_discounts.py and the web till
// (frontend/ilbi/tests/discounts.test.js): the phone must show the total the server will charge.
const line = (key: number, label: string, quantity: string | number, price: string | number, discount: DiscountRequest | null = null): PlanLineInput => ({ key, label, quantity, price, discount });

describe('Till discounts (F-03)', () => {
  test('a receipt discount is shared to the tiyin like the server shares it', () => {
    const even = planCart([line(3, 'C', '1', '10000'), line(1, 'A', '1', '10000'), line(2, 'B', '1', '10000')], { kind: 'amount', value: '100' });
    expect(even.problem).toBeNull();
    expect([1, 2, 3].map(key => even.lines.get(key)!.saved.receipt)).toEqual([33.34, 33.33, 33.33]);
    expect(even.saved.amount).toBe(100);
    const uneven = planCart([line(1, 'A', '1', '7'), line(2, 'B', '1', '3')], { kind: 'amount', value: '0.05' });
    expect([1, 2].map(key => uneven.lines.get(key)!.saved.receipt)).toEqual([0.04, 0.01]);
    const byPercent = planCart([line(1, 'A', '1', '9999.99', { kind: 'percent', value: '15' }), line(2, 'B', '1', '5000')], { kind: 'percent', value: '10' });
    expect(byPercent.lines.get(1)!.saved.line).toBe(1500);
    expect(byPercent.saved.receipt).toBe(1350);
    expect(byPercent.total).toBe(12149.99);
  });

  test('the shop example: line percent and receipt amount', () => {
    const plan = planCart([line(7, 'Olma', 3, 10000, { kind: 'percent', value: '10' }), line(9, 'Asal', 2, 25000)], { kind: 'amount', value: '7700' });
    expect(plan.total).toBe(69300);
    expect(plan.totalBefore).toBe(80000);
    expect(plan.saved).toEqual({ lines: 3000, receipt: 7700, amount: 10700 });
    expect(plan.lines.get(7)!.saved).toEqual({ line: 3000, receipt: 2700, amount: 5700 });
    expect([plan.lines.get(7)!.total, plan.lines.get(9)!.total]).toEqual([24300, 45000]);
  });

  test('VAT added on top is worked out after the discount', () => {
    const plan = planCart([line(1, 'Olma', 1, 10000, { kind: 'percent', value: '10' })], null, { is_vat_payer: true, vat_rate: '12.00', price_includes_vat: false });
    const apple = plan.lines.get(1)!;
    expect([apple.net, apple.tax, apple.total]).toEqual([9000, 1080, 10080]);
    expect([plan.net, plan.tax, plan.total]).toEqual([9000, 1080, 10080]);
    expect(apple.saved.amount).toBe(1120);
    expect(plan.totalBefore).toBe(11200);
  });

  test('impossible discounts are refused in the server’s words, and the plain total stays', () => {
    const cases: [PlanLineInput[], DiscountRequest | null, string, number | 'receipt'][] = [
      [[line(1, 'Olma', 1, 1000, { kind: 'amount', value: '1000' })], null, '«Olma» uchun chegirma summadan kam bo‘lishi kerak (1 000 so‘m).', 1],
      [[line(1, 'Olma', 1, 1000, { kind: 'percent', value: '100' })], null, 'Chegirma foizi 100 dan kichik bo‘lishi kerak.', 1],
      [[line(1, 'Olma', 1, '0.10', { kind: 'percent', value: '1' })], null, '«Olma» uchun chegirma 0 so‘mga yaxlitlandi: kattaroq qiymat kiriting.', 1],
      [[line(1, 'Olma', 1, 1000)], { kind: 'amount', value: '1000' }, 'Chek uchun chegirma summadan kam bo‘lishi kerak (1 000 so‘m).', 'receipt'],
      [[line(1, 'Tugma', 1, '0.01'), line(2, 'Olma', 1, 100)], { kind: 'amount', value: '100' }, 'Chek chegirmasidan keyin «Tugma» qatorida pul qolmaydi: chegirmani kamaytiring.', 'receipt'],
      [[line(1, 'Olma', 1, 1000, { kind: 'amount', value: 'abc' })], null, 'Chegirma foiz yoki summa bo‘lib, 0 dan katta bo‘lishi kerak.', 1],
    ];
    for (const [lines, receipt, message, key] of cases) {
      const plan = planCart(lines, receipt);
      expect(plan.problem).toEqual({ message, key });
      expect(plan.saved.amount).toBe(0);
      expect(plan.total).toBe(plan.totalBefore);
    }
  });

  test('a dollar receipt’s messages name dollars', () => {
    const said = (lines: PlanLineInput[], receipt: DiscountRequest | null) => planCart(lines, receipt, {}, null, 'USD').problem?.message;
    expect(said([line(1, 'Telefon', 1, '1250.50', { kind: 'amount', value: '1250.50' })], null))
      .toBe('«Telefon» uchun chegirma summadan kam bo‘lishi kerak ($1,250.50).');
    expect(said([line(1, 'Telefon', 1, 5)], { kind: 'amount', value: '6' })).toBe('Chek uchun chegirma summadan kam bo‘lishi kerak ($5.00).');
    expect(said([line(1, 'Telefon', 1, '0.10', { kind: 'percent', value: '1' })], null))
      .toBe('«Telefon» uchun chegirma $0.00 ga yaxlitlandi: kattaroq qiymat kiriting.');
  });

  test('the limit counts a line’s own discount and its receipt share together', () => {
    expect(planCart([line(1, 'Olma', 1, 10000, { kind: 'percent', value: '10' })], null, {}, '10').problem).toBeNull();
    expect(planCart([line(1, 'Olma', 1, 10000, { kind: 'amount', value: '1000' })], null, {}, '10.00').problem).toBeNull();
    expect(planCart([line(1, 'Olma', 1, 10000, { kind: 'amount', value: '1000.01' })], null, {}, '10').problem?.message)
      .toBe('Chegirma chegarasi 10%: «Olma» uchun jami chegirma 10.01% bo‘lib qoladi. Kattaroq chegirmani do‘kon egasi beradi.');
    const both = [line(1, 'Olma', 1, 10000, { kind: 'percent', value: '10' }), line(2, 'Asal', 1, 10000)];
    const over = planCart(both, { kind: 'percent', value: '1' }, {}, '10');
    expect(over.problem?.key).toBe(1);
    expect(over.problem?.message).toMatch(/jami chegirma 10\.9% bo‘lib/);
    expect(planCart(both, { kind: 'percent', value: '1' }, {}, '10.9').problem).toBeNull();
    expect(planCart([line(1, 'Olma', 2, 10000)], { kind: 'amount', value: '2001' }, {}, '10').problem?.key).toBe('receipt');
    expect(planCart([line(1, 'Olma', 1, 10000, { kind: 'percent', value: '60' })], null, {}, null).problem).toBeNull();
  });

  test('request body, saved drafts and saved-sale views', () => {
    expect(discountPayload(null)).toBeNull();
    expect(discountPayload({ kind: 'percent', value: '' })).toBeNull();
    expect(discountPayload({ kind: 'amount', value: '7 700' })).toEqual({ kind: 'amount', value: '7700' });
    expect(discountPayload({ kind: 'percent', value: '12,5' })).toEqual({ kind: 'percent', value: '12.50' });
    expect(parseDiscountRequest({ kind: 'percent', value: '10' })).toEqual({ kind: 'percent', value: '10' });
    expect([parseDiscountRequest({ kind: 'gift', value: '10' }), parseDiscountRequest({ kind: 'amount', value: 10 }), parseDiscountRequest(null)]).toEqual([null, null, null]);

    const sale = { discount: { kind: 'percent', value: '5.00', lines: '3000.00', receipt: '500.00', amount: '3500.00', total_before: '40000.00' } };
    expect(saleDiscountView(sale)).toEqual({ totalBefore: 40000, lines: 3000, receipt: 500, amount: 3500, receiptLabel: 'Chek chegirmasi 5%' });
    expect(saleDiscountView({ discount: null })).toBeNull();
    const item = { total_price: '24300.00', discount: { kind: 'percent', value: '10.00', line: '3000.00', receipt: '2700.00', amount: '5700.00' } };
    expect(itemDiscountView(item)).toEqual({ gross: 30000, line: 3000, lineLabel: 'Chegirma 10%' });
    expect(itemDiscountView({ total_price: '1', discount: null })).toBeNull();
  });

  test('a void gives back the discounted price, shared out by quantity', () => {
    const apple = { quantity: '3.000', voided_quantity: '0.000', total_price: '24300.00' };
    expect(voidRefund(apple, '1')).toBe(8100);
    expect(voidRefund({ ...apple, voided_quantity: '1.000' }, '2')).toBe(16200);
    const odd = { quantity: '3', voided_quantity: '0', total_price: '100.00' };
    expect([voidRefund(odd, '1'), voidRefund({ ...odd, voided_quantity: '1' }, '1'), voidRefund({ ...odd, voided_quantity: '2' }, '1')]).toEqual([33.33, 33.34, 33.33]);
    expect([voidRefund(odd, ''), voidRefund(odd, '0')]).toEqual([null, null]);
  });

  test('the shop limit takes 0 to 100 with two decimals', () => {
    expect(['10', '12,5', '0', '100', '7.25', ' 15 '].map(limitPayload)).toEqual(['10.00', '12.50', '0.00', '100.00', '7.25', '15.00']);
    for (const wrong of ['', '-1', '100.01', '101', '1.234', 'abc', '1e2', '1000']) {
      expect(limitProblem(wrong)).toMatch(/0 dan 100 gacha/);
      expect(limitPayload(wrong)).toBeNull();
    }
  });
});
