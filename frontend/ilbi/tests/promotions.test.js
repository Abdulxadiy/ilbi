import assert from 'node:assert/strict';
import test from 'node:test';

import { planCart } from '../src/utils/discounts.js';
import {
  cartQuery, effectLabel, isPromotionsChanged, itemPromotionView, lineDeductions, quoteHints, quoteLines, quoteOffs,
  receiptDeductions, salePromotionView,
} from '../src/utils/promotions.js';
import {
  EMPTY_FORM, describeForm, formFromPromotion, formPayload, formProblem, periodText, resultsText,
} from '../src/utils/promotionForm.js';

const plain = text => String(text).replace(/[  ]/g, ' ');

const quote = {
  lines: [
    { variant: 61, off: '10000.00', amount: '10000.00', free_quantity: '1',
      items: [{ id: 5, name: '2 + 1 Olma', kind: 'gift', off: '10000.00', free_quantity: '1', percent: null }] },
    { variant: 62, off: '10000.00', amount: '10000.00', free_quantity: null,
      items: [{ id: 6, name: 'Asal haftaligi', kind: 'percent', off: '10000.00', free_quantity: null, percent: '20' }] },
  ],
  claim: [{ promotion: 5, variant: 61, kind: 'gift', off: '10000.00', free_quantity: '1', percent: null }],
  hints: [
    { promotion: 5, variant: 61, quantity: '2', add: true, text: '«2 + 1 Olma»: yana 2 dona qo‘shilsa, 1 donasi sovg‘a bo‘ladi.' },
    { promotion: 7, kind: 'percent', amount: '5000.00', text: '«Katta xarid»: chek 100 000 so‘mdan oshsa, 5% chegirma.' },
  ],
  off: '20000.00',
  amount: '20000.00',
};

test('the cart is asked about in variant order, as the server reads it', () => {
  assert.equal(cartQuery([
    { key: 62, quantity: 2, price: 25000 },
    { key: 61, quantity: '3', price: '10000' },
    { key: 63, quantity: '0', price: 100 },
    { key: 64, quantity: 1.5, price: '' },
    { key: 65, quantity: '2.250', price: '0.5' },
  ]), '61:3:10000.00,62:2:25000.00,65:2.25:0.50');
  assert.equal(cartQuery([]), '');
});

test('a quote gives each line what came off it, its labels and the hints', () => {
  assert.deepEqual([...quoteOffs(quote)], [[61, 10000], [62, 10000]]);
  assert.equal(quoteLines(quote).get(62).items[0].percent, '20');
  assert.equal(effectLabel(quote.lines[0].items[0]), '1 dona sovg‘a — «2 + 1 Olma»');
  assert.equal(effectLabel(quote.lines[1].items[0]), '«Asal haftaligi»: −20%');
  assert.deepEqual(quoteHints(quote).map(hint => [hint.variant, hint.quantity, hint.add]), [[61, 2, true], [null, null, false]]);
  assert.deepEqual([...quoteOffs(null)], []);
});

test('discounts count from what the promotions left, and a free line takes no receipt share', () => {
  const lines = [
    { key: 61, label: 'Olma', quantity: 3, price: 10000, discount: null, promoOff: 10000 },
    { key: 62, label: 'Asal', quantity: 1, price: 25000, discount: { kind: 'percent', value: '10' }, promoOff: 25000 },
  ];
  const refused = planCart(lines, null);
  // The honey is free: it has nothing for a discount of its own to come off.
  assert.match(refused.problem.message, /«Asal» uchun chegirma 0 so‘mga yaxlitlandi/);
  lines[1].discount = null;
  const plan = planCart(lines, { kind: 'amount', value: '1000' });
  assert.equal(plan.problem, null);
  assert.equal(plan.total, 19000);
  assert.equal(plan.totalBefore, 20000);
  assert.deepEqual([plan.lines.get(61).full, plan.lines.get(61).gross, plan.lines.get(61).promoOff], [30000, 20000, 10000]);
  assert.deepEqual([plan.lines.get(62).full, plan.lines.get(62).total, plan.lines.get(62).saved.receipt], [25000, 0, 0]);
  const percent = planCart([{ key: 62, label: 'Asal', quantity: 2, price: 25000, discount: { kind: 'percent', value: '10' }, promoOff: '10000.00' }]);
  assert.equal(percent.total, 36000);
  assert.equal(percent.saved.lines, 4000);
});

test('the server’s refusal is told apart from other errors', () => {
  assert.equal(isPromotionsChanged({ status: 409, data: { code: 'promotions_changed', promotions: quote } }), true);
  assert.equal(isPromotionsChanged({ status: 409, data: { code: 'debt_limit_exceeded' } }), false);
  assert.equal(isPromotionsChanged({ status: 400, data: { code: 'promotions_changed', promotions: quote } }), false);
});

test('receipts list the promotions apart from the discounts', () => {
  const sale = {
    total_amount: '57000.00',
    promotion: { amount: '20000.00', items: [
      { id: 5, name: '2 + 1 Olma', kind: 'gift', off: '10000.00', free_quantity: '1.000', percent: null },
      { id: 6, name: 'Asal haftaligi', kind: 'percent', off: '10000.00', free_quantity: null, percent: '20.00' },
    ] },
    discount: { kind: 'amount', value: '3000.00', lines: '0.00', receipt: '3000.00', amount: '3000.00', total_before: '60000.00' },
  };
  assert.deepEqual(salePromotionView(sale).items.map(item => item.label), ['2 + 1 Olma (1 dona sovg‘a)', 'Asal haftaligi (−20%)']);
  const footer = receiptDeductions(sale);
  assert.equal(footer.label, 'Aksiya va chegirmasiz');
  assert.equal(footer.before, 80000);
  assert.equal(footer.promotion.amount, 20000);
  assert.equal(footer.discount.receipt, 3000);
  assert.equal(receiptDeductions({ total_amount: '100.00' }), null);
  assert.equal(receiptDeductions({ total_amount: '80.00', promotion: { amount: '20.00', items: [] } }).label, 'Aksiyasiz');

  const item = {
    total_price: '18000.00',
    promotion: { off: '10000.00', amount: '10000.00', items: [{ id: 5, name: '2 + 1 Olma', kind: 'gift', off: '10000.00', free_quantity: '1.000' }] },
    discount: { kind: 'percent', value: '10.00', line: '2000.00', receipt: '0.00', amount: '2000.00' },
  };
  assert.deepEqual(itemPromotionView(item), { gross: 30000, amount: 10000, free: 1, labels: ['1 dona sovg‘a — «2 + 1 Olma»'] });
  assert.deepEqual(lineDeductions(item), {
    gross: 30000,
    promotion: { amount: 10000, text: 'Aksiya: 1 dona sovg‘a — «2 + 1 Olma»' },
    discount: { amount: 2000, label: 'Chegirma 10%' },
  });
  assert.equal(lineDeductions({ total_price: '100.00' }), null);
});

test('the promotion form checks what the server checks and sends what it takes', () => {
  assert.equal(formProblem(EMPTY_FORM), 'Aksiya nomini yozing.');
  const gift = { ...EMPTY_FORM, name: ' Bayram ', buy: { id: 61, label: 'Olma' } };
  assert.equal(formProblem(gift), '');
  assert.match(formProblem({ ...gift, buy_quantity: '0' }), /Olinadigan soni 1 dan 1000 gacha/);
  assert.match(formProblem({ ...gift, gift_same: false }), /Sovg‘a tovarni tanlang/);
  assert.match(formProblem({ ...gift, times_per_receipt: '1.5' }), /Bir chekda necha marta/);
  assert.match(formProblem({ ...gift, starts_on: '2026-12-10', ends_on: '2026-12-01' }), /Tugash sanasi/);
  assert.deepEqual(formPayload({ ...gift, times_per_receipt: '3' }), {
    name: 'Bayram', kind: 'gift', is_active: true, starts_on: null, ends_on: null,
    buy_variant: 61, buy_quantity: 2, gift_variant: 61, gift_quantity: 1, times_per_receipt: 3,
  });
  assert.equal(describeForm(gift), '2 + 1: «Olma» — har 3 donadan 1 donasi sovg‘a');
  assert.equal(describeForm({ ...gift, gift_same: false, gift: { id: 62, label: 'Asal' }, buy_quantity: '3' }),
    '«Olma» dan 3 dona olinsa, «Asal» dan 1 dona sovg‘a');

  const percent = { ...EMPTY_FORM, name: 'Asal', kind: 'percent', percent: '12,5', scope: 'products', variants: [] };
  assert.match(formProblem(percent), /tovarlarni tanlang/);
  assert.match(formProblem({ ...percent, percent: '100' }), /foizi 0 dan katta va 100 dan kichik/);
  const chosen = { ...percent, variants: [{ id: 62, label: 'Asal' }], min_total: '50000' };
  assert.equal(formProblem(chosen), '');
  assert.deepEqual(formPayload(chosen), {
    name: 'Asal', kind: 'percent', is_active: true, starts_on: null, ends_on: null,
    percent: '12.50', scope: 'products', category: null, variants: [62], min_total: '50000.00',
  });
  assert.equal(plain(describeForm(chosen)), '12.5% chegirma tanlangan 1 ta tovarga, chek 50 000 so‘mdan oshsa');
  assert.equal(plain(describeForm({ ...chosen, scope: 'category', category: '4' }, 'Ichimliklar')),
    '12.5% chegirma «Ichimliklar» kategoriyasiga, chek 50 000 so‘mdan oshsa');
});

test('a saved promotion opens in the form as it was', () => {
  const row = {
    id: 9, name: '2 + 1 Olma', kind: 'gift', is_active: false, starts_on: '2026-12-01', ends_on: null,
    buy_variant: { id: 61, name: 'Olma' }, buy_quantity: 2, gift_variant: { id: 61, name: 'Olma' }, gift_quantity: 1,
    times_per_receipt: null, percent: null, scope: 'all', category: null, variants: [], min_total: null,
  };
  const form = formFromPromotion(row);
  assert.deepEqual([form.gift_same, form.gift, form.buy, form.is_active, form.times_per_receipt],
    [true, null, { id: 61, label: 'Olma' }, false, '']);
  assert.deepEqual(formPayload(form).gift_variant, 61);
  const percentRow = { ...row, kind: 'percent', buy_variant: null, gift_variant: null, percent: '15.00', scope: 'category',
    category: { id: 4, name: 'Ichimliklar' }, min_total: '30000.00' };
  assert.deepEqual([formFromPromotion(percentRow).percent, formFromPromotion(percentRow).category, formFromPromotion(percentRow).min_total],
    ['15', '4', '30000']);
});

test('the list says when a promotion runs and what it did', () => {
  assert.equal(periodText({ starts_on: null, ends_on: null }), 'Muddatsiz');
  assert.match(periodText({ starts_on: '2026-12-01', ends_on: '2026-12-31' }), /2026.*–.*2026/);
  assert.match(periodText({ starts_on: '2026-12-01', ends_on: null }), / dan$/);
  assert.equal(resultsText({ receipts: 0 }), 'Hali ishlatilmagan');
  assert.equal(plain(resultsText({ receipts: 2, off: '20000.00', free_quantity: '2.000' })), '2 ta chek · −20 000 so‘m · 2 dona sovg‘a');
  assert.equal(plain(resultsText({ receipts: 1, off: '1500.00', free_quantity: '0.000' })), '1 ta chek · −1 500 so‘m');
});
