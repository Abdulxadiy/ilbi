import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { request } from '../src/api/client';
import { rejectFinancialIdentity } from '../src/api/financialIdentity';
import { CartScreen } from '../src/features/cart/CartScreen';
import { CheckoutScreen } from '../src/features/checkout/CheckoutScreen';
import { buildRetailQuote } from '../src/features/checkout/quote';
import { cartPlanLines, planCart } from '../src/features/cart/discounts';
import {
  cartQuery, changedQuote, effectLabel, isPromotionsChanged, lineDeductions, lineLabels, parsePromotionQuote,
  quoteOffs, receiptDeductions, salePromotionView,
} from '../src/features/cart/promotions';
import { documentHtml, parseDocumentSale } from '../src/features/receipts/documentModel';
import { receiptView } from '../src/features/receipts/receiptModel';
import { SaleVoidSheet } from '../src/features/sales/SaleVoidSheet';
import type { SavedSale } from '../src/features/sales/model';
import { cashReportHtml } from '../src/features/reports/model';
import { DAILY_LINES, parseDailySummary } from '../src/features/reports/dailySummary';

// Till promotions on the phone (F-11): the cart, the payment screen, a promotion that changed
// behind the till's back, receipts, returns, the Z-report and the day-by-day report. The money is
// the shop example the server and the web till are tested with: "2 + 1" on Olma (3 × 10 000, one
// free) and 20% off Asal (2 × 25 000), with a 10% discount on the honey counted from the
// promotion price: 80 000 − 20 000 − 4 000 = 56 000.
const mockContract = require('./contracts/backend.json');
const mockTenant = { id: mockContract.tenant.id, name: 'Store', is_owner: true, permissions: [] as string[] };
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'owner', terms_accepted: true, tenants: [mockTenant] }, activeTenant: mockTenant }) }));
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: jest.fn(() => ({})), assertAuthScope: jest.fn() }));
jest.mock('../src/api/financialIdentity', () => ({
  withFinancialIdentity: jest.fn(async (_operation: string, payload: object) => ({ ...payload, idempotency_key: 'stable-key' })),
  confirmFinancialIdentity: jest.fn(async () => {}), rejectFinancialIdentity: jest.fn(async () => {}), getFinancialIntent: jest.fn(async () => null),
}));
let mockPolicy: { canDiscount: boolean; limit: string | null; promotionsRunning: number } = { canDiscount: true, limit: null, promotionsRunning: 2 };
jest.mock('../src/features/cart/useDiscountPolicy', () => ({ ...jest.requireActual('../src/features/cart/useDiscountPolicy'), useDiscountPolicy: () => mockPolicy }));
let mockCart: Record<string, unknown> = {};
jest.mock('../src/features/cart/CartContext', () => ({ useCart: () => {
  const [payment, set] = jest.requireActual('react').useState({ method: 'cash', cashReceived: '', dueDate: '' });
  return { ...mockCart, payment, setPayment: (patch: object) => set((old: object) => ({ ...old, ...patch })) };
} }));

const olma = { variantId: 7, productId: 70, productName: 'Olma', unit: 'kg', quantity: 3, unitPrice: 10000, defaultPrice: 10000 };
const asal = { variantId: 9, productId: 90, productName: 'Asal', unit: 'dona', quantity: 2, unitPrice: 25000, defaultPrice: 25000 };
const shopCart = (patch: Record<string, unknown> = {}) => ({
  ready: true, cartId: 'cart-promotion', partner: false, customer: null, totalQuantity: 5, totalTypes: 2, totalAmount: 80000,
  items: [olma, { ...asal, discount: { kind: 'percent', value: '10' } }], receiptDiscount: null,
  setItemDiscount: jest.fn(), setReceiptDiscount: jest.fn(), updateItemPrice: jest.fn(), updateQuantity: jest.fn(), removeItem: jest.fn(),
  addItem: jest.fn(), clearCart: jest.fn(), discardCart: jest.fn(), setCustomer: jest.fn(), loadCanonicalFixture: jest.fn(), flushDraft: async () => {},
  ...patch,
});
const variant = (id: number, product: number, price: string) => ({ ...mockContract.variants.results[0], id, product, price_recommended: price, stock_quantity: '50.000', expired_batches: [] });
const variants = [variant(7, 70, '10000.00'), variant(9, 90, '25000.00')];
const settings = (patch: object = {}) => ({ ...mockContract.tenant.receipt_settings, is_vat_payer: false, price_includes_vat: true, ...patch });

// The quote as the server sends it (apps/sales/promotions.py quote_payload): the gift first, then
// the percent; `claim` is what the till sends back with the sale.
const gift = { id: 5, name: '2 + 1 Olma', kind: 'gift', off: '10000.00', free_quantity: '1', percent: null };
const percent = { id: 6, name: 'Asal haftaligi', kind: 'percent', off: '10000.00', free_quantity: null, percent: '20' };
const serverQuote = (patch: Record<string, unknown> = {}) => ({
  lines: [
    { variant: 7, off: '10000.00', amount: '10000.00', free_quantity: '1', items: [gift] },
    { variant: 9, off: '10000.00', amount: '10000.00', free_quantity: null, items: [percent] },
  ],
  claim: [
    { promotion: 5, name: '2 + 1 Olma', kind: 'gift', variant: 7, off: '10000.00', free_quantity: '1', percent: null },
    { promotion: 6, name: 'Asal haftaligi', kind: 'percent', variant: 9, off: '10000.00', free_quantity: null, percent: '20' },
  ],
  hints: [{ promotion: 5, name: '2 + 1 Olma', kind: 'gift', variant: 11, quantity: '1', add: true, text: '«2 + 1 Olma»: yana 1 dona sovg‘a olish mumkin — sovg‘ani savatga qo‘shing.' }],
  off: '20000.00', amount: '20000.00',
  ...patch,
});
// The same cart once the owner lowered the honey's promotion to 10%.
const lowerQuote = () => serverQuote({
  lines: [
    { variant: 7, off: '10000.00', amount: '10000.00', free_quantity: '1', items: [gift] },
    { variant: 9, off: '5000.00', amount: '5000.00', free_quantity: null, items: [{ ...percent, off: '5000.00', percent: '10' }] },
  ],
  claim: [
    { promotion: 5, name: '2 + 1 Olma', kind: 'gift', variant: 7, off: '10000.00', free_quantity: '1', percent: null },
    { promotion: 6, name: 'Asal haftaligi', kind: 'percent', variant: 9, off: '5000.00', free_quantity: null, percent: '10' },
  ],
  hints: [], off: '15000.00', amount: '15000.00',
});

// The sale as the server saves it: the promotions first, then the cashier's discount on what was left.
const savedSale = () => ({
  id: 801, receipt_number: 'POS-20261207-0001', currency: 'UZS', status: 'completed', payment_type: 'cash', created_at: '2026-12-07T09:30:00+05:00',
  total_amount: '56000.00', refunded_amount: '0.00', net_amount: '56000.00', subtotal_amount: '56000.00', tax_amount: '0.00',
  cash_received: '60000.00', change: '4000.00', receipt_snapshot: { version: 1, store_name: 'Demo do‘kon', receipt_paper_width: '58mm' },
  b2b_target_tenant: null, is_partner_sale: false,
  promotion: { version: 1, amount: '20000.00', items: [{ ...gift, off: '10000.00' }, { ...percent, off: '10000.00' }] },
  discount: { kind: null, value: null, lines: '4000.00', receipt: '0.00', amount: '4000.00', total_before: '60000.00' },
  items: [
    { id: 61, product_name: 'Olma', product_variant_name: 'Standart', unit: 'kg', quantity: '3.000', voided_quantity: '0.000', status: 'active', unit_price: '10000.00', total_price: '20000.00',
      promotion: { version: 1, off: '10000.00', amount: '10000.00', items: [gift] }, discount: null, receipt_product_snapshot_version: 1 },
    { id: 62, product_name: 'Asal', product_variant_name: '0.5 kg', unit: 'dona', quantity: '2.000', voided_quantity: '0.000', status: 'active', unit_price: '25000.00', total_price: '36000.00',
      promotion: { version: 1, off: '10000.00', amount: '10000.00', items: [percent] },
      discount: { kind: 'percent', value: '10.00', line: '4000.00', receipt: '0.00', amount: '4000.00' }, receipt_product_snapshot_version: 1 },
  ],
});

const textOf = (node: unknown): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  const children = (node as { children?: unknown[] } | null)?.children ?? [];
  return children.map(textOf).join('').replace(/[\u00a0\u202f]/g, ' ');
};
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ');
const posts = () => jest.mocked(request).mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'POST');
const quoteCalls = () => jest.mocked(request).mock.calls.filter(([path]) => String(path).startsWith('/sales/pos-promotions/quote/'));
const conflict = (quote: object) => Object.assign(Error('Aksiyalar o‘zgardi: savat yangi aksiyalar bilan qayta hisoblandi. Summani tekshirib, qayta yuboring.'), {
  status: 409, data: { detail: 'Aksiyalar o‘zgardi: savat yangi aksiyalar bilan qayta hisoblandi. Summani tekshirib, qayta yuboring.', code: 'promotions_changed', promotions: quote },
});

let quoteAnswer: () => object;
let salePost: () => object;
beforeEach(() => {
  jest.clearAllMocks();
  mockPolicy = { canDiscount: true, limit: null, promotionsRunning: 2 };
  mockCart = shopCart();
  quoteAnswer = serverQuote;
  salePost = () => [savedSale()];
  jest.mocked(request).mockImplementation(async (path: string, options?: { method?: string }) => {
    if (options?.method === 'POST' && path === '/sales/') {
      const answer = salePost();
      if (answer instanceof Error) throw answer;
      return answer;
    }
    if (path.startsWith('/sales/pos-promotions/quote/')) return quoteAnswer();
    if (path.startsWith('/catalog/variants/?ids=11')) return [variant(11, 110, '10000.00')];
    if (path.startsWith('/catalog/variants/')) return variants;
    if (path === '/tenants/current/') return { ...mockContract.tenant, receipt_settings: settings() };
    throw Error('Unexpected request ' + path);
  });
});

describe('what the server quoted (F-11)', () => {
  test('the cart is asked for in variant order, and the answer is read field by field', () => {
    expect(cartQuery([asal, olma])).toBe('7:3:10000.00,9:2:25000.00');
    expect(cartQuery([{ variantId: 7, quantity: 1.5, unitPrice: 10000 }])).toBe('7:1.5:10000.00');
    expect(cartQuery([{ variantId: 7, quantity: 0, unitPrice: 10000 }, { variantId: 9, quantity: 2, unitPrice: 0 }])).toBe('');
    const quote = parsePromotionQuote(serverQuote());
    expect([quote.off, quote.amount, quote.offText]).toEqual([20000, 20000, '20000.00']);
    expect(quoteOffs(quote)).toEqual(new Map([[7, 10000], [9, 10000]]));
    expect(lineLabels(quote.lines[0])).toEqual(['1 dona sovg‘a — «2 + 1 Olma»']);
    expect(lineLabels(quote.lines[1])).toEqual(['«Asal haftaligi»: −20%']);
    expect(quote.hints.map(hint => [hint.add, hint.variant, hint.quantity])).toEqual([[true, 11, 1]]);
    // The claim goes back exactly as it came, so the server's own comparison matches.
    expect(quote.claim).toEqual(serverQuote().claim);
    // A line or a row that does not read is left out; a broken answer can only mean "no promotion".
    const broken = parsePromotionQuote({ lines: [{ variant: 0, off: '1' }, { variant: 7, off: 'x', amount: '1' }, { variant: 9, off: '10000.00', amount: '10000.00', items: [{ id: 6, kind: 'what' }] }], hints: [{ text: 5 }], off: 'nothing' });
    expect([broken.lines.length, broken.lines[0].items.length, broken.hints.length, broken.off, broken.offText]).toEqual([1, 0, 0, 0, '0.00']);
    expect(parsePromotionQuote(null).lines).toEqual([]);
    expect(effectLabel(null)).toBe('');
  });

  test('a 409 says the promotions changed and carries the fresh quote', () => {
    expect(isPromotionsChanged(conflict(lowerQuote()))).toBe(true);
    expect(isPromotionsChanged(Object.assign(Error('x'), { status: 409, data: { code: 'promotions_changed' } }))).toBe(false);
    expect(isPromotionsChanged(Object.assign(Error('x'), { status: 400, data: { code: 'debt_limit_exceeded' } }))).toBe(false);
    expect(changedQuote(conflict(lowerQuote())).offText).toBe('15000.00');
    expect(changedQuote(Error('x')).off).toBe(0);
  });

  test('the discount counts from the promotion price, and a free line takes no share', () => {
    const lines = cartPlanLines([olma, { ...asal, discount: { kind: 'percent', value: '10' } }], null, new Map([[7, 10000], [9, 10000]]));
    const plan = planCart(lines, null, {});
    expect([plan.total, plan.totalBefore]).toEqual([56000, 60000]);
    expect(plan.lines.get(9)).toMatchObject({ full: 50000, gross: 40000, promoOff: 10000, total: 36000 });
    expect(plan.saved.amount).toBe(4000);
    // A gift that made the whole line free: the receipt discount shares out among the rest.
    const free = planCart(cartPlanLines([olma, asal], null, new Map([[7, 30000]])), { kind: 'amount', value: '5000' }, {});
    expect([free.problem, free.total, free.lines.get(7)!.total, free.lines.get(7)!.saved.receipt]).toEqual([null, 45000, 0, 0]);
    // The quote is trusted only as far as the line goes: more than the line cannot come off.
    expect(planCart(cartPlanLines([olma], null, new Map([[7, 999999]])), null, {}).total).toBe(0);
  });

  test('the quote the payment screen counts carries the promotions and the discounts', () => {
    const items = [olma, { ...asal, discount: { kind: 'percent' as const, value: '10' } }];
    const quote = buildRetailQuote(items, variants, settings(), false, { promoOffs: { 7: 10000, 9: 10000 } });
    expect(quote).toMatchObject({ totalAmount: 56000, promotion: { amount: 20000, before: 80000 } });
    expect(quote.discount).toEqual({ totalBefore: 60000, lines: 4000, receipt: 0, amount: 4000 });
    // With VAT added on top, the promotion is counted in the same money as the total.
    const vat = buildRetailQuote([olma], variants, settings({ is_vat_payer: true, vat_rate: '12', price_includes_vat: false }), false, { promoOffs: { 7: 10000 } });
    expect(vat).toMatchObject({ totalAmount: 22400, promotion: { amount: 11200, before: 33600 } });
    expect(buildRetailQuote([olma, asal], variants, settings()).promotion).toBeNull();
    expect(buildRetailQuote([olma], variants, settings(), false, { promoOffs: { 0: 5, 7: 0 } }).promotion).toBeNull();
  });
});

describe('the cart and the payment screen (F-11)', () => {
  test('the cart shows each line’s promotions, what they took off and the suggestion', async () => {
    const screen = await render(<ThemeProvider><CartScreen /></ThemeProvider>);
    await waitFor(() => expect(quoteCalls()).toHaveLength(1));
    expect(decodeURIComponent(String(quoteCalls()[0][0]))).toBe('/sales/pos-promotions/quote/?items=7:3:10000.00,9:2:25000.00');
    expect(textOf(await screen.findByTestId('line-promotion-7'))).toBe('1 dona sovg‘a — «2 + 1 Olma»');
    expect(textOf(screen.getByTestId('line-promotion-9'))).toBe('«Asal haftaligi»: −20%');
    expect(textOf(screen.getByTestId('cart-discount-summary'))).toBe('Aksiya va chegirmasiz: 80 000 · Aksiyalar: −20 000 · Chegirma: −4 000');
    expect(textOf(screen.getByTestId('cart-total'))).toBe('56 000 so\'m');
    expect(textOf(screen.getByTestId('cart-promotion-hints'))).toContain('yana 1 dona sovg‘a olish mumkin');
  });

  test('the gift the suggestion names is added to the cart', async () => {
    const screen = await render(<ThemeProvider><CartScreen /></ThemeProvider>);
    await screen.findByTestId('cart-promotion-hints');
    await fireEvent.press(screen.getByLabelText('Aksiya: 1 dona qo‘shish'));
    await waitFor(() => expect(mockCart.addItem).toHaveBeenCalled());
    expect(jest.mocked(mockCart.addItem as jest.Mock).mock.calls[0][0]).toMatchObject({ variantId: 11, quantity: 1 });
    // A gift already in the cart only gains the units.
    quoteAnswer = () => serverQuote({ hints: [{ promotion: 5, name: '2 + 1 Olma', kind: 'gift', variant: 7, quantity: '2', add: true, text: '«2 + 1 Olma»: «Olma» dan yana 2 dona qo‘shilsa, 1 donasi sovg‘a bo‘ladi.' }] });
    const again = await render(<ThemeProvider><CartScreen /></ThemeProvider>);
    await again.findByTestId('cart-promotion-hints');
    await fireEvent.press(again.getByLabelText('Aksiya: 2 dona qo‘shish'));
    expect(mockCart.updateQuantity).toHaveBeenCalledWith(7, 5);
  });

  test('a partner sale and a failed quote leave the cart without promotions', async () => {
    mockCart = shopCart({ partner: true });
    const partner = await render(<ThemeProvider><CartScreen /></ThemeProvider>);
    await waitFor(() => expect(textOf(partner.getByTestId('cart-total'))).toBe('75 000 so\'m'));
    expect(quoteCalls()).toHaveLength(0);
    expect(partner.queryByTestId('line-promotion-7')).toBeNull();

    mockCart = shopCart();
    quoteAnswer = () => { throw Error('tarmoq yo‘q'); };
    const failed = await render(<ThemeProvider><CartScreen /></ThemeProvider>);
    await waitFor(() => expect(failed.getByText(/Aksiyalarni tekshirib bo‘lmadi/)).toBeTruthy());
    expect(textOf(failed.getByTestId('cart-total'))).toBe('75 000 so\'m');
  });

  test('the sale carries the claim the cashier saw, and the receipt shows it', async () => {
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    expect(textOf(await screen.findByTestId('checkout-promotion'))).toBe('Aksiya va chegirmasiz: 80 000 so‘mAksiyalar: −20 000 so‘m');
    await waitFor(() => expect(screen.getByText(/^56.000 so/)).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '60000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    const body = (posts()[0][1] as { body: Record<string, unknown> }).body;
    expect(body.promotions).toEqual(serverQuote().claim);
    expect(body.items).toEqual([
      { product_variant_id: 7, quantity: 3, unit_price: 10000 },
      { product_variant_id: 9, quantity: 2, unit_price: 25000, discount: { kind: 'percent', value: '10' } },
    ]);
  });

  test('a promotion that changed meanwhile is refused, shown anew and sold on the second try', async () => {
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await screen.findByTestId('checkout-promotion');
    await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '70000');
    salePost = () => conflict(lowerQuote());
    quoteAnswer = lowerQuote;
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    // The quote is asked again before the sale, so the new figures are shown, not charged.
    expect(await screen.findByText(/Aksiyalar yangilandi/)).toBeTruthy();
    expect(posts()).toHaveLength(0);
    await waitFor(() => expect(textOf(screen.getByTestId('checkout-promotion'))).toBe('Aksiya va chegirmasiz: 80 000 so‘mAksiyalar: −15 000 so‘m'));
    salePost = () => [savedSale()];
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect((posts()[0][1] as { body: Record<string, unknown> }).body.promotions).toEqual(lowerQuote().claim);
  });

  test('the server’s own 409 releases the key and shows the quote it sent', async () => {
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await screen.findByTestId('checkout-promotion');
    await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '60000');
    salePost = () => conflict(lowerQuote());
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(await screen.findByText(/Aksiyalar o‘zgardi/)).toBeTruthy();
    // Nothing was written on the server, so this attempt's key is released for a new one.
    expect(jest.mocked(rejectFinancialIdentity)).toHaveBeenCalledWith('sale:cart-promotion', 1, mockTenant.id, 'stable-key', expect.stringContaining('Aksiyalar o‘zgardi'));
    await waitFor(() => expect(textOf(screen.getByTestId('checkout-promotion'))).toContain('−15 000 so‘m'));
  });
});

describe('receipts, returns and reports (F-11)', () => {
  test('a receipt shows each line’s promotions and what they took off the total', () => {
    const view = receiptView(savedSale());
    expect(view.items.map(item => [plain(item.lineTotal), item.promotionLabel, plain(item.promotionLine), item.discountLabel])).toEqual([
      ['30 000', 'Aksiya: 1 dona sovg‘a — «2 + 1 Olma»', '10 000', ''],
      ['50 000', 'Aksiya: «Asal haftaligi»: −20%', '10 000', 'Chegirma 10%'],
    ]);
    expect(view.discount && [view.discount.label, plain(view.discount.totalBefore), plain(view.discount.promotion), plain(view.discount.lines)])
      .toEqual(['Aksiya va chegirmasiz', '80 000', '20 000', '4 000']);
    expect(view.discount?.promotionItems.map(row => [row.label, plain(row.off)])).toEqual([
      ['2 + 1 Olma (1 dona sovg‘a)', '10 000'], ['Asal haftaligi (−20%)', '10 000'],
    ]);
    expect(receiptView({ ...savedSale(), promotion: null, discount: null, items: [] }).discount).toBeNull();
  });

  test('the shared PDF keeps the promotions, on the receipt and on A4', () => {
    const sale = parseDocumentSale(savedSale(), 801);
    for (const format of ['receipt', 'a4'] as const) {
      const html = plain(documentHtml(sale, format));
      expect(html).toContain('Aksiya: 1 dona sovg‘a — «2 + 1 Olma»: −10 000 so‘m');
      expect(html).toContain('<span>Aksiya va chegirmasiz:</span><b>80 000 so‘m</b>');
      expect(html).toContain('<span>Aksiyalar:</span><b>−20 000 so‘m</b>');
      expect(html).toContain('<span>2 + 1 Olma (1 dona sovg‘a)</span><b>−10 000 so‘m</b>');
      expect(html).toContain('<span>Tovar chegirmalari:</span><b>−4 000 so‘m</b>');
    }
  });

  test('a return of a promotion line says the money comes back at the promotion price', async () => {
    const sale = savedSale() as unknown as SavedSale;
    const screen = await render(<ThemeProvider><SaleVoidSheet target={{ sale, line: sale.items[0] }} onClose={jest.fn()} onDone={jest.fn(async () => {})} /></ThemeProvider>);
    expect(screen.getByText('Bu qatorda aksiya qo‘llangan: pul aksiya narxida qaytadi.')).toBeTruthy();
    expect(plain(textOf(screen.getByText(/Qaytariladigan pul/)))).toContain('20 000');
  });

  test('the Z-report and the day-by-day report name what promotions took off', () => {
    const report = {
      id: 9, date: '2026-12-07', is_closed: true, tenant_name: 'Demo', closed_by_name: 'Kassir',
      ...Object.fromEntries(['opening_cash', 'total_sale_cash', 'total_sale_card', 'total_sale_debt', 'discount', 'promotion',
        'collected_debt_cash', 'refund_cash', 'total_extra_income', 'total_expenses', 'expected_cash', 'actual_cash', 'discrepancy']
        .flatMap(key => [[key + '_uzs', '0.00'], [key + '_usd', '0.00']])),
      promotion_uzs: '20000.00',
    } as never;
    expect(plain(cashReportHtml(report))).toContain('<td>Aksiyalar (savdodan ayrilgan)</td><td>20 000</td>');
    // An older server reports no promotions: the row is left out, not shown as zero.
    const older = { ...(report as object), promotion_uzs: undefined, promotion_usd: undefined } as never;
    expect(cashReportHtml(older)).not.toContain('Aksiyalar (savdodan ayrilgan)');

    expect(DAILY_LINES.map(line => line.key)).toContain('promotion');
    const day = (patch: object) => ({
      date: '2026-12-07', receipts: 3, intake: '0.00', supplier_returns: '0.00', supplier_paid: '0.00', sales: '56000.00',
      returned: '0.00', cash: '56000.00', card: '0.00', debt: '0.00', debt_collected: '0.00', discount: '4000.00',
      gross_profit: '10000.00', expenses: '0.00', write_offs: '0.00', net_profit: '10000.00', ...patch,
    });
    const summary = parseDailySummary({ currency: 'UZS', date_from: '2026-12-07', date_to: '2026-12-07', days: [day({ promotion: '20000.00' })], totals: day({ promotion: '20000.00' }) });
    expect(summary.days[0].promotion).toBe('20000.00');
    // A server from before promotions sends no column: it reads as nothing, not as an error.
    expect(parseDailySummary({ currency: 'UZS', date_from: '2026-12-07', date_to: '2026-12-07', days: [day({})], totals: day({}) }).totals.promotion).toBe('0.00');
  });

  test('a sale without promotions reads as before, and only a real saving shows', () => {
    const sale = savedSale();
    expect(salePromotionView({ ...sale, promotion: { version: 1, amount: '0.00', items: [] } })).toBeNull();
    expect(receiptDeductions({ ...sale, promotion: null })?.label).toBe('Chegirmasiz');
    expect(lineDeductions({ ...sale.items[0], promotion: null })).toBeNull();
    expect(lineDeductions(sale.items[1])).toEqual({
      gross: 50000, promotion: { amount: 10000, text: 'Aksiya: «Asal haftaligi»: −20%' }, discount: { amount: 4000, label: 'Chegirma 10%' },
    });
  });
});
