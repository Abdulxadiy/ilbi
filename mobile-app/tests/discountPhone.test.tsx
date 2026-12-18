import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { request } from '../src/api/client';
import { CartScreen } from '../src/features/cart/CartScreen';
import { CheckoutScreen } from '../src/features/checkout/CheckoutScreen';
import { buildRetailQuote } from '../src/features/checkout/quote';
import { newDraft, validateCartDraft } from '../src/features/cart/drafts';
import { parseDiscountPolicy } from '../src/features/cart/useDiscountPolicy';
import { DiscountLimitSection, parseDiscountLimitSettings } from '../src/features/settings/DiscountLimitSection';
import { documentHtml, parseDocumentSale } from '../src/features/receipts/documentModel';
import { receiptView } from '../src/features/receipts/receiptModel';
import { SaleVoidSheet } from '../src/features/sales/SaleVoidSheet';
import type { SavedSale } from '../src/features/sales/model';
import { cashReportHtml } from '../src/features/reports/model';
import { DAILY_LINES, parseDailySummary } from '../src/features/reports/dailySummary';
import { teamPresets } from '../src/features/employees/presets';

// Till discounts on the phone (F-03): the cart, the payment screen, receipts, returns, the
// Z-report, the day-by-day report, staff presets and the shop's limit. The money is the shop
// example the server and the web till are tested with: Olma 3 × 10 000 with 10 %, Asal
// 2 × 25 000, and 7 700 off the receipt → 69 300.
const mockContract = require('./contracts/backend.json');
const mockTenant = { id: mockContract.tenant.id, name: 'Store', is_owner: true, permissions: [] as string[] };
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'owner', terms_accepted: true, tenants: [mockTenant] }, activeTenant: mockTenant }) }));
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: jest.fn(() => ({})), assertAuthScope: jest.fn() }));
jest.mock('../src/api/financialIdentity', () => ({
  withFinancialIdentity: jest.fn(async (_operation: string, payload: object) => ({ ...payload, idempotency_key: 'stable-key' })),
  confirmFinancialIdentity: jest.fn(async () => {}), rejectFinancialIdentity: jest.fn(async () => {}), getFinancialIntent: jest.fn(async () => null),
}));
let mockPolicy: { canDiscount: boolean; limit: string | null; promotionsRunning: number } = { canDiscount: true, limit: null, promotionsRunning: 0 };
jest.mock('../src/features/cart/useDiscountPolicy', () => ({ ...jest.requireActual('../src/features/cart/useDiscountPolicy'), useDiscountPolicy: () => mockPolicy }));
let mockCart: Record<string, unknown> = {};
jest.mock('../src/features/cart/CartContext', () => ({ useCart: () => {
  const [payment, set] = jest.requireActual('react').useState({ method: 'cash', cashReceived: '', dueDate: '' });
  return { ...mockCart, payment, setPayment: (patch: object) => set((old: object) => ({ ...old, ...patch })) };
} }));

const olma = { variantId: 7, productId: 70, productName: 'Olma', unit: 'kg', quantity: 3, unitPrice: 10000, defaultPrice: 10000 };
const asal = { variantId: 9, productId: 90, productName: 'Asal', unit: 'dona', quantity: 2, unitPrice: 25000, defaultPrice: 25000 };
const shopCart = (patch: Record<string, unknown> = {}) => ({
  ready: true, cartId: 'cart-discount', partner: false, customer: null, totalQuantity: 5, totalTypes: 2, totalAmount: 80000,
  items: [{ ...olma, discount: { kind: 'percent', value: '10' } }, asal], receiptDiscount: { kind: 'amount', value: '7700' },
  setItemDiscount: jest.fn(), setReceiptDiscount: jest.fn(), updateItemPrice: jest.fn(), updateQuantity: jest.fn(), removeItem: jest.fn(),
  clearCart: jest.fn(), discardCart: jest.fn(), setCustomer: jest.fn(), loadCanonicalFixture: jest.fn(), flushDraft: async () => {},
  ...patch,
});
const variant = (id: number, product: number, price: string) => ({ ...mockContract.variants.results[0], id, product, price_recommended: price, stock_quantity: '50.000', expired_batches: [] });
const variants = [variant(7, 70, '10000.00'), variant(9, 90, '25000.00')];
const settings = (patch: object = {}) => ({ ...mockContract.tenant.receipt_settings, is_vat_payer: false, price_includes_vat: true, ...patch });

// The sale as the server saves it (apps/sales/discounts.py): totals after the discounts, the
// discounts in money, and each line's own and its share of the receipt's.
const savedSale = () => ({
  id: 501, receipt_number: 'POS-20261206-0001', currency: 'UZS', status: 'completed', payment_type: 'cash', created_at: '2026-12-06T09:30:00+05:00',
  total_amount: '69300.00', refunded_amount: '0.00', net_amount: '69300.00', subtotal_amount: '69300.00', tax_amount: '0.00',
  cash_received: '70000.00', change: '700.00', receipt_snapshot: { version: 1, store_name: 'Demo do‘kon', receipt_paper_width: '58mm' },
  b2b_target_tenant: null, is_partner_sale: false,
  discount: { kind: 'amount', value: '7700.00', lines: '3000.00', receipt: '7700.00', amount: '10700.00', total_before: '80000.00' },
  items: [
    { id: 61, product_name: 'Olma', product_variant_name: 'Standart', unit: 'kg', quantity: '3.000', voided_quantity: '0.000', status: 'active', unit_price: '10000.00', total_price: '24300.00',
      discount: { kind: 'percent', value: '10.00', line: '3000.00', receipt: '2700.00', amount: '5700.00' }, receipt_product_snapshot_version: 1 },
    { id: 62, product_name: 'Asal', product_variant_name: '0.5 kg', unit: 'dona', quantity: '2.000', voided_quantity: '0.000', status: 'active', unit_price: '25000.00', total_price: '45000.00',
      discount: { kind: null, value: null, line: '0.00', receipt: '5000.00', amount: '5000.00' }, receipt_product_snapshot_version: 1 },
  ],
});

/** All the text under an element, as one line: nested texts joined, no-break spaces made plain. */
const textOf = (node: unknown): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  const children = (node as { children?: unknown[] } | null)?.children ?? [];
  return children.map(textOf).join('').replace(/[  ]/g, ' ');
};
const plain = (text: string) => text.replace(/[  ]/g, ' ');
const posts = () => jest.mocked(request).mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'POST');

beforeEach(() => {
  jest.clearAllMocks();
  mockPolicy = { canDiscount: true, limit: null, promotionsRunning: 0 };
  mockCart = shopCart();
  jest.mocked(request).mockImplementation(async (path: string, options?: { method?: string }) => {
    if (options?.method === 'POST' && path === '/sales/') return [savedSale()];
    if (path.startsWith('/catalog/variants/')) return variants;
    if (path === '/tenants/current/') return { ...mockContract.tenant, receipt_settings: settings() };
    throw Error('Unexpected request ' + path);
  });
});

describe('the cart (F-03)', () => {
  test('shows each line’s own discount, the receipt’s, and the total the receipt will carry', async () => {
    const screen = await render(<ThemeProvider><CartScreen /></ThemeProvider>);
    expect(textOf(screen.getByTestId('line-discount-7'))).toBe('Chegirma 10%: −3 000');
    expect(screen.queryByTestId('line-discount-9')).toBeNull();
    expect(textOf(screen.getByTestId('cart-total'))).toBe('69 300 so\'m');
    expect(textOf(screen.getByTestId('cart-discount-summary'))).toBe('Chegirmasiz: 80 000 · Chegirma: −10 700');
    expect(textOf(screen.getByLabelText('Chek chegirmasi'))).toBe('Chek chegirmasi: −7 700');
    expect(screen.queryByText(/Sizga ruxsat/)).toBeNull();
  });

  test('staff past the shop’s limit see why and cannot go to payment', async () => {
    mockPolicy = { canDiscount: true, limit: '10.00', promotionsRunning: 0 };
    const screen = await render(<ThemeProvider><CartScreen /></ThemeProvider>);
    expect(plain(screen.getByRole('alert').props.children.join(''))).toBe('Chegirmani tuzating: Chegirma chegarasi 10%: «Olma» uchun jami chegirma 19% bo‘lib qoladi. Kattaroq chegirmani do‘kon egasi beradi.');
    expect(textOf(screen.getByTestId('cart-total'))).toBe('80 000 so\'m');
    expect(screen.getByText('Sizga ruxsat: har bir tovarga ko‘pi bilan 10% chegirma.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'To\'lovga o\'tish' }).props.accessibilityState.disabled).toBe(true);
  });

  test('a line discount is typed in a sheet that shows what it takes off', async () => {
    mockCart = shopCart({ items: [olma, asal], receiptDiscount: null });
    const screen = await render(<ThemeProvider><CartScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByLabelText('Olma: amallar'));
    await fireEvent.press(screen.getByLabelText('Olma: chegirma'));
    await fireEvent.changeText(screen.getByLabelText('Chegirma qiymati'), '15');
    expect(screen.getByText(/Chegirma: −4.500 so‘m · Jami:/)).toBeTruthy();
    expect(plain(textOf(screen.getByText(/Chegirma: −4.500 so‘m · Jami:/)))).toBe('Chegirma: −4 500 so‘m · Jami: 75 500 so‘m');
    await fireEvent.press(screen.getByText('Chegirmani qo‘llash'));
    expect(mockCart.setItemDiscount).toHaveBeenCalledWith(7, { kind: 'percent', value: '15' });
  });

  test('a receipt discount larger than the receipt cannot be applied', async () => {
    mockCart = shopCart({ items: [olma, asal], receiptDiscount: null });
    const screen = await render(<ThemeProvider><CartScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByLabelText('Chek chegirmasi'));
    await fireEvent.press(screen.getByLabelText('Chegirma turi: Summa'));
    await fireEvent.changeText(screen.getByLabelText('Chegirma qiymati'), '80000');
    expect(plain(textOf(screen.getAllByRole('alert').at(-1)))).toBe('Chek uchun chegirma summadan kam bo‘lishi kerak (80 000 so‘m).');
    expect(screen.getByRole('button', { name: 'Chegirmani qo‘llash' }).props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Chegirma qiymati'), '5000');
    await fireEvent.press(screen.getByText('Chegirmani qo‘llash'));
    expect(mockCart.setReceiptDiscount).toHaveBeenCalledWith({ kind: 'amount', value: '5000' });
  });

  test('the open row menu is drawn above the rows after it, so its four actions can be pressed', async () => {
    mockCart = shopCart({ items: [olma, asal], receiptDiscount: null });
    const screen = await render(<ThemeProvider><CartScreen /></ThemeProvider>);
    type Host = { props: { style?: unknown; accessibilityLabel?: string }; children: (Host | string)[] | null };
    const all = (node: Host | string | null): Host[] => (!node || typeof node === 'string' ? [] : [node, ...(node.children ?? []).flatMap(all)]);
    const raised = () => all(screen.toJSON() as Host).filter(node => StyleSheet.flatten(node.props.style as never)?.zIndex === 2);
    expect(raised()).toHaveLength(0);
    await fireEvent.press(screen.getByLabelText('Olma: amallar'));
    expect(raised()).toHaveLength(1);
    expect(all(raised()[0]).some(node => node.props.accessibilityLabel === 'Olma: chegirma')).toBe(true);
  });

  test('without the permission there is nothing to press', async () => {
    mockPolicy = { canDiscount: false, limit: null, promotionsRunning: 0 };
    mockCart = shopCart({ items: [olma, asal], receiptDiscount: null });
    const screen = await render(<ThemeProvider><CartScreen /></ThemeProvider>);
    expect(screen.queryByLabelText('Chek chegirmasi')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Olma: amallar'));
    expect(screen.queryByLabelText('Olma: chegirma')).toBeNull();
  });
});

describe('payment (F-03)', () => {
  test('the quote counts the discounts and the sale sends them as asked', async () => {
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    const breakdown = await screen.findByTestId('checkout-discount');
    expect(textOf(breakdown)).toBe('Chegirmasiz: 80 000 so‘mTovar chegirmalari: −3 000 so‘mChek chegirmasi: −7 700 so‘m');
    expect(screen.getByText(/^69.300 so/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '70000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    const body = (posts()[0][1] as { body: Record<string, unknown> }).body;
    expect(body.items).toEqual([
      { product_variant_id: 7, quantity: 3, unit_price: 10000, discount: { kind: 'percent', value: '10' } },
      { product_variant_id: 9, quantity: 2, unit_price: 25000 },
    ]);
    expect(body.discount).toEqual({ kind: 'amount', value: '7700' });
    expect(textOf(await screen.findByTestId('confirmed-sale-discount'))).toBe('−10 700 so\'m');
  });

  test('a B2B customer gets no discount, so nothing is sent', async () => {
    mockCart = shopCart({ customer: { id: 5, name: 'Do‘kon B', phoneNumber: '', targetTenantId: 44, targetTenantName: 'B' } });
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await screen.findByTestId('checkout-discount');
    await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '70000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(await screen.findByText('B2B savdoda chegirma berilmaydi: narxni do‘konlar o‘zaro kelishadi.')).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });

  test('VAT is worked out after the discounts, line by line', () => {
    const items = [{ ...olma, discount: { kind: 'percent' as const, value: '10' } }, asal];
    const quote = buildRetailQuote(items, variants, settings({ is_vat_payer: true, price_includes_vat: false }), false, { receipt: { kind: 'amount', value: '7700' } });
    expect(quote).toMatchObject({ subtotalAmount: 69300, taxAmount: 8316, totalAmount: 77616 });
    expect(quote.discount).toEqual({ totalBefore: 89600, lines: 3360, receipt: 8624, amount: 11984 });
    expect(buildRetailQuote([olma, asal], variants, settings()).discount).toBeNull();
    expect(() => buildRetailQuote(items, variants, settings(), false, { receipt: { kind: 'amount', value: '7700' }, limit: '10.00' })).toThrow('Chegirma chegarasi 10%');
  });
});

describe('receipts and returns (F-03)', () => {
  test('a receipt shows quantity × price, each line’s own discount and the discounts at the total', () => {
    const view = receiptView(savedSale());
    expect(view.items.map(item => [plain(item.lineTotal), item.discountLabel, plain(item.discountLine)])).toEqual([['30 000', 'Chegirma 10%', '3 000'], ['50 000', '', '']]);
    expect(view.discount && Object.fromEntries(Object.entries(view.discount).filter(([key]) => key !== 'promotionItems').map(([key, value]) => [key, plain(String(value))]))).toEqual({
      label: 'Chegirmasiz', totalBefore: '80 000', promotion: '', lines: '3 000', receipt: '7 700', receiptLabel: 'Chek chegirmasi',
    });
    expect(receiptView({ ...savedSale(), discount: null, items: [] }).discount).toBeNull();
  });

  test('the shared PDF keeps the discounts, on the receipt and on A4', () => {
    const sale = parseDocumentSale(savedSale(), 501);
    for (const format of ['receipt', 'a4'] as const) {
      const html = plain(documentHtml(sale, format));
      expect(html).toContain('Chegirma 10%: −3 000 so‘m');
      expect(html).toContain('<span>Chegirmasiz:</span><b>80 000 so‘m</b>');
      expect(html).toContain('<span>Tovar chegirmalari:</span><b>−3 000 so‘m</b>');
      expect(html).toContain('<span>Chek chegirmasi:</span><b>−7 700 so‘m</b>');
      expect(html).toContain('<span>Jami:</span><b>69 300 so‘m</b>');
    }
  });

  test('a return gives back the line’s price after its discounts', async () => {
    const sale = savedSale() as unknown as SavedSale;
    const screen = await render(<ThemeProvider><SaleVoidSheet target={{ sale, line: sale.items[0] }} onClose={jest.fn()} onDone={jest.fn(async () => {})} /></ThemeProvider>);
    expect(screen.getByText('Bu qatorga chegirma berilgan: pul chegirmadan keyingi narxda qaytadi.')).toBeTruthy();
    expect(plain(textOf(screen.getByText(/^Qaytariladigan pul:/)))).toBe('Qaytariladigan pul: 24 300 UZS');
    await fireEvent.changeText(screen.getByLabelText('Qaytariladigan miqdor'), '1');
    expect(plain(textOf(screen.getByText(/^Qaytariladigan pul:/)))).toBe('Qaytariladigan pul: 8 100 UZS');
  });
});

describe('reports, staff and settings (F-03)', () => {
  const closed = (patch: object = {}) => {
    const report: Record<string, unknown> = { id: 9, date: '2026-12-06', is_closed: true, tenant_name: 'Demo', closed_by_name: 'Ega' };
    for (const key of ['opening_cash', 'total_sale_cash', 'total_sale_card', 'total_sale_debt', 'collected_debt_cash', 'refund_cash', 'total_extra_income', 'total_expenses', 'expected_cash', 'actual_cash', 'discrepancy']) {
      report[key + '_uzs'] = '0.00'; report[key + '_usd'] = '0.00';
    }
    return { ...report, ...patch } as Parameters<typeof cashReportHtml>[0];
  };
  test('the Z-report lists what came off the shift’s sales, when the server reports it', () => {
    expect(plain(cashReportHtml(closed({ discount_uzs: '11675.00', discount_usd: '0.00' })))).toContain('<td>Chegirma (savdodan ayrilgan)</td><td>11 675</td><td>0</td>');
    expect(cashReportHtml(closed())).not.toContain('Chegirma');
  });

  test('the day-by-day report has a discount column, and none from an older server reads as 0', () => {
    // The discount column sits right after the payment ones (bonus points, F-10, came between).
    const keys = DAILY_LINES.map(line => line.key);
    expect(keys.slice(keys.indexOf('debt_collected'), keys.indexOf('debt_collected') + 2)).toEqual(['debt_collected', 'discount']);
    expect(DAILY_LINES.find(line => line.key === 'discount')?.label).toBe('Chegirma');
    const figures = (discount?: string) => ({ receipts: 1, intake: '0.00', supplier_returns: '0.00', supplier_paid: '0.00', sales: '69300.00', returned: '0.00', cash: '69300.00', card: '0.00', debt: '0.00', debt_collected: '0.00', gross_profit: '0.00', expenses: '0.00', write_offs: '0.00', net_profit: '0.00', ...(discount === undefined ? {} : { discount }) });
    const body = (discount?: string) => ({ currency: 'UZS', date_from: '2026-12-06', date_to: '2026-12-06', days: [{ date: '2026-12-06', ...figures(discount) }], totals: figures(discount), notes: [] });
    expect(parseDailySummary(body('10700.00')).totals.discount).toBe('10700.00');
    expect(parseDailySummary(body()).days[0].discount).toBe('0.00');
    expect(() => parseDailySummary(body('ko‘p'))).toThrow();
  });

  test('senior cashiers and managers may give discounts; other presets may not', () => {
    for (const preset of teamPresets) expect([preset.name, preset.codes.includes('sales.give_discount')]).toEqual([preset.name, ['Katta kassir', 'Menejer'].includes(preset.name)]);
  });

  test('a saved cart keeps its discounts, and a broken one is refused', () => {
    const line = { ...olma, discount: { kind: 'percent' as const, value: '10' } };
    const draft = validateCartDraft(newDraft(1, 2, [line], null, { discount: { kind: 'amount', value: '7700' } }), 1, 2);
    expect([draft.items[0].discount, draft.discount]).toEqual([{ kind: 'percent', value: '10' }, { kind: 'amount', value: '7700' }]);
    expect(() => validateCartDraft(newDraft(1, 2, [{ ...olma, discount: { kind: 'gift', value: '1' } } as never]), 1, 2)).toThrow();
    expect(() => validateCartDraft({ ...newDraft(1, 2, [olma]), discount: { kind: 'percent', value: 10 } }, 1, 2)).toThrow('chek chegirmasi');
  });

  test('the till’s answer says who may give a discount and how much', () => {
    // Bonus points (F-10) ride along in the same answer; bonusPhone.test.tsx checks those fields.
    expect(parseDiscountPolicy({ can_give_discount: true, discount_limit_percent: '12.50', promotions_running: 2 }))
      .toMatchObject({ canDiscount: true, limit: '12.50', promotionsRunning: 2 });
    expect(parseDiscountPolicy({ can_give_discount: true, discount_limit_percent: null }))
      .toMatchObject({ canDiscount: true, limit: null, promotionsRunning: 0 });
    expect(parseDiscountPolicy({ sale_message_target: 'both' })).toBeNull();
    expect(parseDiscountPolicy({ can_give_discount: true, discount_limit_percent: '1000' })).toBeNull();
    expect(parseDiscountLimitSettings({ max_discount_percent: '10.00', can_manage: false })).toEqual({ max_discount_percent: '10.00', can_manage: false });
    expect(() => parseDiscountLimitSettings({ max_discount_percent: '101.00', can_manage: true })).toThrow('chegirma chegarasini');
  });

  test('the shop’s limit is checked as typed and saved with its own button', async () => {
    let limit = '10.00';
    jest.mocked(request).mockImplementation(async (_path: string, options?: { method?: string; body?: { max_discount_percent: string } }) => {
      if (options?.method === 'PATCH') limit = options.body!.max_discount_percent;
      return { sale_message_target: 'both', debt_message_target: 'both', can_manage: true, owner_telegram_linked: false, telegram_group_set: false, max_discount_percent: limit, can_give_discount: true, discount_limit_percent: null };
    });
    const screen = await render(<ThemeProvider><DiscountLimitSection /></ThemeProvider>);
    const input = await screen.findByLabelText('Eng katta chegirma (foiz)');
    expect(input.props.value).toBe('10');
    await fireEvent.changeText(input, '150');
    expect(screen.getByText('Foizni 0 dan 100 gacha kiriting (ko‘pi bilan ikki xona kasr).')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Chegarani saqlash' }).props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Eng katta chegirma (foiz)'), '12,5');
    await fireEvent.press(screen.getByText('Chegarani saqlash'));
    expect(await screen.findByText('Chegirma chegarasi saqlandi.')).toBeTruthy();
    expect(request).toHaveBeenCalledWith('/sales/pos-settings/', { method: 'PATCH', body: { max_discount_percent: '12.50' } });
    expect(screen.getByLabelText('Eng katta chegirma (foiz)').props.value).toBe('12.5');
  });
});
