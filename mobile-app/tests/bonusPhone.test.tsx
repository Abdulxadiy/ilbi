import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { request } from '../src/api/client';
import { CheckoutScreen } from '../src/features/checkout/CheckoutScreen';
import {
  EMPTY_CARD, earnedBonus, earnsOnReceipt, parseBonusCard, phoneQuery, saleBonusView, spendableBonus,
} from '../src/features/cart/bonus';
import { parseDiscountPolicy } from '../src/features/cart/useDiscountPolicy';
import { fillRemainder, mixedPaymentPlan, receiptParts } from '../src/features/checkout/mixedPayment';
import { documentHtml, parseDocumentSale } from '../src/features/receipts/documentModel';
import { receiptView } from '../src/features/receipts/receiptModel';
import { SaleVoidSheet } from '../src/features/sales/SaleVoidSheet';
import type { SavedSale } from '../src/features/sales/model';
import { cashReportHtml } from '../src/features/reports/model';
import { DAILY_LINES, parseDailySummary } from '../src/features/reports/dailySummary';

// Customer bonus points on the phone (F-10). The shop example is the one the server and the web
// till are tested with: Aziz aka holds 12 500 points, the shop lets points cover 30% of a receipt
// and gives 1% on every receipt. A 25 000 so'm receipt therefore takes 7 500 points, and the
// 17 500 paid in cash earns 175 back.
const mockContract = require('./contracts/backend.json');
const mockTenant = { id: mockContract.tenant.id, name: 'Store', is_owner: true, permissions: [] as string[] };
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'owner', terms_accepted: true, tenants: [mockTenant] }, activeTenant: mockTenant }) }));
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: jest.fn(() => ({})), assertAuthScope: jest.fn() }));
jest.mock('../src/api/financialIdentity', () => ({
  withFinancialIdentity: jest.fn(async (_operation: string, payload: object) => ({ ...payload, idempotency_key: 'stable-key' })),
  confirmFinancialIdentity: jest.fn(async () => {}), rejectFinancialIdentity: jest.fn(async () => {}), getFinancialIntent: jest.fn(async () => null),
}));
let mockPolicy: Record<string, unknown> = {};
jest.mock('../src/features/cart/useDiscountPolicy', () => ({ ...jest.requireActual('../src/features/cart/useDiscountPolicy'), useDiscountPolicy: () => mockPolicy }));
let mockCart: Record<string, unknown> = {};
jest.mock('../src/features/cart/CartContext', () => ({ useCart: () => {
  const [payment, set] = jest.requireActual('react').useState({ method: 'cash', cashReceived: '', dueDate: '' });
  return { ...mockCart, payment, setPayment: (patch: object) => set((old: object) => ({ ...old, ...patch })) };
} }));

const asal = { variantId: 9, productId: 90, productName: 'Asal', unit: 'dona', quantity: 1, unitPrice: 25000, defaultPrice: 25000 };
const aziz = { id: 11, name: 'Aziz aka', phoneNumber: '+998901112233' };
const shopCart = (patch: Record<string, unknown> = {}) => ({
  ready: true, cartId: 'cart-bonus', partner: false, customer: aziz, totalQuantity: 1, totalTypes: 1, totalAmount: 25000,
  items: [asal], receiptDiscount: null,
  setItemDiscount: jest.fn(), setReceiptDiscount: jest.fn(), updateItemPrice: jest.fn(), updateQuantity: jest.fn(), removeItem: jest.fn(),
  addItem: jest.fn(), clearCart: jest.fn(), discardCart: jest.fn(), setCustomer: jest.fn(), loadCanonicalFixture: jest.fn(), flushDraft: async () => {},
  ...patch,
});
const variant = (id: number, product: number, price: string) => ({ ...mockContract.variants.results[0], id, product, price_recommended: price, stock_quantity: '50.000', expired_batches: [] });
const variants = [variant(9, 90, '25000.00')];
const settings = (patch: object = {}) => ({ ...mockContract.tenant.receipt_settings, is_vat_payer: false, price_includes_vat: true, ...patch });
const policy = (patch: object = {}) => ({
  canDiscount: true, limit: null, promotionsRunning: 0,
  canUseBonus: true, bonusRulesRunning: 1, bonusMaxSpendPercent: 30, ...patch,
});

// The card as the server sends it (apps/sales/bonus.py till_state).
const serverCard = (patch: Record<string, unknown> = {}) => ({
  rules: [{ id: 3, name: 'Oddiy mijoz', percent: '1.00', text: 'Har qanday chekka — 1%' }], rules_running: 1,
  counterparty: 11, name: 'Aziz aka', phone_number: '+998901112233', balance: '12500.00',
  spendable: '7500.00', earns: '250.00', earns_percent: '1.00', earns_rule: 'Oddiy mijoz',
  can_use: true, found: true, ...patch,
});

// The sale as the server saves it: 7 500 in points, 17 500 in cash, 175 earned back.
const savedSale = () => ({
  id: 801, receipt_number: 'POS-20261207-0001', currency: 'UZS', status: 'completed', payment_type: 'mixed', created_at: '2026-12-07T09:30:00+05:00',
  total_amount: '25000.00', refunded_amount: '0.00', net_amount: '25000.00', subtotal_amount: '25000.00', tax_amount: '0.00',
  payment_parts: { cash: '17500.00', bonus: '7500.00' },
  receipt_snapshot: { version: 1, store_name: 'Demo do‘kon', receipt_paper_width: '58mm' },
  b2b_target_tenant: null, is_partner_sale: false, promotion: null, discount: null,
  counterparty_name: 'Aziz aka',
  bonus: { version: 1, spent: '7500.00', earned: '175.00', balance_after: '5175.00', rule: 3, rule_name: 'Oddiy mijoz', percent: '1.00' },
  items: [
    { id: 62, product_name: 'Asal', product_variant_name: '0.5 kg', unit: 'dona', quantity: '1.000', voided_quantity: '0.000', status: 'active',
      unit_price: '25000.00', total_price: '25000.00', promotion: null, discount: null, receipt_product_snapshot_version: 1 },
  ],
});

const textOf = (node: unknown): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  const children = (node as { children?: unknown[] } | null)?.children ?? [];
  return children.map(textOf).join('').replace(/[  ]/g, ' ');
};
const plain = (text: string) => text.replace(/[  ]/g, ' ');
const posts = () => jest.mocked(request).mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'POST');
const cardCalls = () => jest.mocked(request).mock.calls.filter(([path]) => String(path).startsWith('/sales/bonus/customer/'));

let cardAnswer: () => object;
let salePost: () => object;
beforeEach(() => {
  jest.clearAllMocks();
  mockPolicy = policy();
  mockCart = shopCart();
  cardAnswer = serverCard;
  salePost = () => [savedSale()];
  jest.mocked(request).mockImplementation(async (path: string, options?: { method?: string }) => {
    if (options?.method === 'POST' && path === '/sales/') {
      const answer = salePost();
      if (answer instanceof Error) throw answer;
      return answer;
    }
    if (path.startsWith('/sales/bonus/customer/')) return cardAnswer();
    if (path.startsWith('/catalog/variants/')) return variants;
    if (path === '/tenants/current/') return { ...mockContract.tenant, receipt_settings: settings() };
    throw Error('Unexpected request ' + path);
  });
});

describe('what the server said about the points (F-10)', () => {
  test('the card is read field by field, and a broken answer means no points', () => {
    const card = parseBonusCard(serverCard());
    expect(card).toMatchObject({
      found: true, counterparty: 11, name: 'Aziz aka', phone: '+998901112233',
      balance: 12500, spendable: 7500, earns: 250, percent: 1, ruleName: 'Oddiy mijoz', canUse: true, rulesRunning: 1,
    });
    // No customer in front of the till: the tiers are known, the balance is not.
    const nobody = parseBonusCard({ rules: [], rules_running: 2, can_use: true, found: false });
    expect([nobody.found, nobody.balance, nobody.spendable, nobody.canUse, nobody.rulesRunning]).toEqual([false, 0, 0, true, 2]);
    // A figure that does not read counts as nothing, never as a wrong figure; a percent that
    // does not read is unknown (null), which earns nothing rather than some made-up rate.
    const broken = parseBonusCard({ counterparty: 11, balance: 'ko‘p', spendable: null, earns: {}, earns_percent: 'x', rules_running: -3 });
    expect([broken.balance, broken.spendable, broken.earns, broken.percent, broken.rulesRunning]).toEqual([0, 0, 0, null, 0]);
    expect(earnedBonus(25000, 0, broken.percent)).toBe(0);
    expect(parseBonusCard(null)).toEqual(EMPTY_CARD);
    expect(parseBonusCard('siz')).toEqual(EMPTY_CARD);
  });

  test('the till settings say whether points may be spent and how much of a receipt', () => {
    const parsed = parseDiscountPolicy({
      can_give_discount: true, discount_limit_percent: null, promotions_running: 0,
      can_use_bonus: true, bonus_rules_running: 2, bonus_max_spend_percent: '30.00',
    });
    expect(parsed).toMatchObject({ canUseBonus: true, bonusRulesRunning: 2, bonusMaxSpendPercent: 30 });
    // A server from before bonus points sends none of these: the till then offers no points.
    const older = parseDiscountPolicy({ can_give_discount: true, discount_limit_percent: null });
    expect(older).toMatchObject({ canUseBonus: false, bonusRulesRunning: 0, bonusMaxSpendPercent: 0 });
    expect(parseDiscountPolicy({ can_give_discount: true, discount_limit_percent: null, bonus_max_spend_percent: '150' })!.bonusMaxSpendPercent).toBe(100);
  });

  test('points cover only the shop’s share, and only the money part earns', () => {
    // 30% of 25 000 is 7 500, less than the 12 500 the card holds.
    expect(spendableBonus(12500, 25000, 30)).toBe(7500);
    expect(spendableBonus(5000, 25000, 30)).toBe(5000);
    expect(spendableBonus(12500, 1001, 50)).toBe(500.5);
    expect([spendableBonus(12500, 25000, 0), spendableBonus(0, 25000, 100)]).toEqual([0, 0]);
    expect(spendableBonus(12500, 25000, null)).toBe(12500);

    expect(earnedBonus(25000, 0, 1)).toBe(250);
    expect(earnedBonus(25000, 7500, 1)).toBe(175);
    // A receipt paid with points alone earns nothing, and neither does one with no tier.
    expect([earnedBonus(25000, 25000, 1), earnedBonus(25000, 0, null), earnedBonus(25000, 0, 0)]).toEqual([0, 0, 0]);
    const card = parseBonusCard(serverCard());
    expect([earnsOnReceipt(card, 25000, 0), earnsOnReceipt(card, 25000, 7500)]).toEqual([250, 175]);
    expect(phoneQuery('+998 (90) 111-22-33')).toBe('901112233');
  });

  test('the bonus part is a payment part beside cash, card and credit', () => {
    const plan = mixedPaymentPlan({ cash: '17500', bonus: '7500' }, 25000, 7500);
    expect([plan.problem, plan.bonus, plan.kinds]).toEqual([null, 7500, 2]);
    expect(plan.payload).toEqual({ cash: '17500', bonus: '7500' });
    // More than the shop's share, and a customer with nothing to spend.
    expect(plain(mixedPaymentPlan({ cash: '15000', bonus: '10000' }, 25000, 7500).problem!)).toBe('Bonus ko‘pi bilan 7500 so‘m ishlatiladi.');
    expect(mixedPaymentPlan({ cash: '15000', bonus: '10000' }, 25000, 0).problem).toBe('Bu chekda bonus ball ishlatilmaydi.');
    expect(mixedPaymentPlan({}, 25000).problem).toBe('Naqd, karta, nasiya yoki bonus summasini kiriting.');
    // A receipt covered by points alone is allowed and goes as one part.
    expect(mixedPaymentPlan({ bonus: '25000' }, 25000, 25000).payload).toEqual({ bonus: '25000' });
    expect(fillRemainder({ cash: '20000' }, 25000, 'bonus', 7500)).toEqual({ cash: '20000', card: '', debt: '', bonus: '5000' });
    expect(fillRemainder({ bonus: '7500' }, 25000, 'cash', 7500)).toEqual({ cash: '17500', card: '', debt: '', bonus: '7500' });
    expect(receiptParts(savedSale()).map(part => [part.kind, part.amount])).toEqual([['cash', 17500], ['bonus', 7500]]);
  });
});

describe('the payment screen (F-10)', () => {
  test('the card is asked for this customer and this receipt, and shown', async () => {
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await waitFor(() => expect(cardCalls()).toHaveLength(1));
    expect(decodeURIComponent(String(cardCalls()[0][0]))).toBe('/sales/bonus/customer/11/?chek=25000.00');
    expect(textOf(await screen.findByTestId('bonus-balance'))).toBe('Qoldiq: 12 500 so‘m');
    expect(textOf(screen.getByTestId('bonus-use'))).toBe('Ballarni ishlatish (7 500 so‘m)');
    expect(textOf(screen.getByTestId('bonus-earns'))).toBe('Bu chekdan 250 so‘m ball yig‘iladi (1%, «Oddiy mijoz»).');
  });

  test('spending the points turns the receipt into parts and the rest is paid in cash', async () => {
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await screen.findByTestId('bonus-use');
    await fireEvent.press(screen.getByTestId('bonus-use'));
    expect(textOf(await screen.findByTestId('bonus-used'))).toBe('Bu chekda ishlatiladi: 7 500 so‘m');
    // The part paid with points earns nothing: 1% of the 17 500 left.
    expect(textOf(screen.getByTestId('bonus-earns')))
      .toBe('Bu chekdan 175 so‘m ball yig‘iladi (1%, «Oddiy mijoz»); ball bilan to‘langan qism ball keltirmaydi.');
    expect(plain(textOf(screen.getByTestId('mixed-payment-left')))).toContain('Yana 17500 so‘m taqsimlanishi kerak');
    await fireEvent.press(screen.getByLabelText('Qolganini naqdga'));
    await waitFor(() => expect(plain(textOf(screen.getByTestId('mixed-payment-left')))).toContain('Tayyor'));
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    const body = (posts()[0][1] as { body: Record<string, unknown> }).body;
    expect([body.payment_type, body.counterparty_id]).toEqual(['mixed', 11]);
    expect(body.payments).toEqual({ cash: '17500', bonus: '7500' });
    // The confirmed sale says what was earned and what the card holds now.
    expect(plain(textOf(await screen.findByTestId('confirmed-bonus')))).toContain('Bonus yig‘ildi (1%)175 so\'m');
    expect(plain(textOf(screen.getByTestId('confirmed-bonus')))).toContain('Bonus qoldiq5 175 so\'m');
    expect(textOf(screen.getByTestId('confirmed-part-bonus'))).toBe('Bonus7 500 so\'m');
  });

  test('more points than the shop allows are not sent', async () => {
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await screen.findByTestId('bonus-use');
    await fireEvent.press(screen.getByTestId('bonus-use'));
    await screen.findByTestId('bonus-used');
    await fireEvent.changeText(screen.getByLabelText('Bonus qismi'), '10000');
    await fireEvent.changeText(screen.getByLabelText('Naqd qismi'), '15000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    await waitFor(() => expect(plain(textOf(screen.getByTestId('mixed-payment-left')))).toContain('Bonus ko‘pi bilan 7500 so‘m ishlatiladi.'));
    expect(posts()).toHaveLength(0);
  });

  test('the server refuses points the card no longer has, and nothing is saved', async () => {
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await screen.findByTestId('bonus-use');
    await fireEvent.press(screen.getByTestId('bonus-use'));
    await screen.findByTestId('bonus-used');
    await fireEvent.press(screen.getByLabelText('Qolganini naqdga'));
    await waitFor(() => expect(plain(textOf(screen.getByTestId('mixed-payment-left')))).toContain('Tayyor'));
    salePost = () => Object.assign(Error('Mijozning bonus balli yetmaydi: qoldiq 2 500 UZS.'), {
      status: 400, data: { detail: 'Mijozning bonus balli yetmaydi: qoldiq 2 500 UZS.' },
    });
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(await screen.findByText(/bonus balli yetmaydi/)).toBeTruthy();
    expect(screen.queryByTestId('confirmed-bonus')).toBeNull();
  });

  test('nothing is asked or offered without a customer, a tier, the permission or on a partner sale', async () => {
    // No customer yet: the window says whose points these would be and asks nothing.
    mockCart = shopCart({ customer: null });
    const nobody = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    expect(textOf(await nobody.findByTestId('bonus-panel'))).toBe('Bonus ball uchun mijozni tanlang.');
    expect(cardCalls()).toHaveLength(0);

    // A partner sale, and a user without the permission: no panel and no request at all.
    for (const patch of [{ cart: shopCart({ partner: true }), policy: policy() }, { cart: shopCart(), policy: policy({ canUseBonus: false }) }]) {
      jest.clearAllMocks();
      mockCart = patch.cart;
      mockPolicy = patch.policy;
      const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
      await waitFor(() => expect(screen.getByText('Savdoni yakunlash')).toBeTruthy());
      expect(screen.queryByTestId('bonus-panel')).toBeNull();
      expect(cardCalls()).toHaveLength(0);
    }

    // A shop that stopped every tier: the customer's own points are still shown and spendable.
    jest.clearAllMocks();
    mockCart = shopCart();
    mockPolicy = policy({ bonusRulesRunning: 0 });
    cardAnswer = () => serverCard({ rules: [], rules_running: 0, earns: '0.00', earns_percent: null, earns_rule: null });
    const stopped = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    expect(textOf(await stopped.findByTestId('bonus-balance'))).toBe('Qoldiq: 12 500 so‘m');
    expect(stopped.queryByTestId('bonus-earns')).toBeNull();
  });

  test('a card that cannot be read, or points that may not be spent here, offer nothing', async () => {
    cardAnswer = () => { throw Error('tarmoq yo‘q'); };
    const failed = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await waitFor(() => expect(cardCalls()).toHaveLength(1));
    await waitFor(() => expect(failed.getByText('Savdoni yakunlash')).toBeTruthy());
    expect(failed.queryByTestId('bonus-use')).toBeNull();
    expect(failed.queryByTestId('bonus-balance')).toBeNull();

    // The shop lets no part of this receipt be covered: the balance is shown, the button is not.
    jest.clearAllMocks();
    cardAnswer = () => serverCard({ spendable: '0.00' });
    const capped = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    expect(textOf(await capped.findByTestId('bonus-balance'))).toBe('Qoldiq: 12 500 so‘m');
    expect(capped.queryByTestId('bonus-use')).toBeNull();
    expect(capped.getByText('Bu chekda ball ishlatilmaydi.')).toBeTruthy();
  });
});

describe('receipts, returns and reports (F-10)', () => {
  test('a receipt prints the parts, what was earned and the card’s balance', () => {
    const view = receiptView(savedSale());
    expect(view.bonus && [plain(view.bonus.earned), view.bonus.earnedLabel, plain(view.bonus.balanceAfter), plain(view.bonus.spent)])
      .toEqual(['175', 'Bonus yig‘ildi (1%)', '5 175', '7 500']);
    // A receipt with no points at all says nothing about them.
    expect(receiptView({ ...savedSale(), bonus: null }).bonus).toBeNull();
    expect(receiptView({ ...savedSale(), bonus: { spent: '0.00', earned: '0.00', balance_after: '500.00' } }).bonus).toBeNull();
    // One that only earned still prints the balance.
    const earnedOnly = receiptView({ ...savedSale(), bonus: { spent: '0.00', earned: '250.00', balance_after: '12750.00', percent: '1.00' } });
    expect(earnedOnly.bonus && [earnedOnly.bonus.spent, plain(earnedOnly.bonus.earned)]).toEqual(['', '250']);
    expect(saleBonusView({})).toBeNull();
    expect(saleBonusView({ bonus: { spent: 'ko‘p', earned: 'oz' } })).toBeNull();
  });

  test('the shared PDF keeps the points, on the receipt and on A4', () => {
    const sale = parseDocumentSale(savedSale(), 801);
    // The whitelist carries the bonus through, so an old build's PDF cannot lose it.
    expect((sale as { bonus?: unknown }).bonus).toEqual(savedSale().bonus);
    for (const format of ['receipt', 'a4'] as const) {
      const html = plain(documentHtml(sale, format));
      expect(html).toContain('Aralash: naqd 17 500, bonus 7 500');
      expect(html).toContain('<span>Bonus yig‘ildi (1%):</span><b>175 so‘m</b>');
      expect(html).toContain('<span>Bonus qoldiq:</span><b>5 175 so‘m</b>');
    }
    const plainSale = parseDocumentSale({ ...savedSale(), bonus: null }, 801);
    expect(plain(documentHtml(plainSale, 'receipt'))).not.toContain('Bonus qoldiq');
  });

  test('a return says the points come back to the card', async () => {
    const sale = savedSale() as unknown as SavedSale;
    const screen = await render(<ThemeProvider><SaleVoidSheet target={{ sale, line: sale.items[0] }} onClose={jest.fn()} onDone={jest.fn(async () => {})} /></ThemeProvider>);
    expect(screen.getByText(/ball mijoz kartasiga qaytadi/)).toBeTruthy();
    const noPoints = savedSale() as unknown as SavedSale;
    const other = await render(<ThemeProvider><SaleVoidSheet target={{ sale: { ...noPoints, bonus: null }, line: noPoints.items[0] }} onClose={jest.fn()} onDone={jest.fn(async () => {})} /></ThemeProvider>);
    expect(other.queryByText(/ball mijoz kartasiga qaytadi/)).toBeNull();
  });

  test('the Z-report and the day-by-day report name what was paid with points', () => {
    const report = {
      id: 9, date: '2026-12-07', is_closed: true, tenant_name: 'Demo', closed_by_name: 'Kassir',
      ...Object.fromEntries(['opening_cash', 'total_sale_cash', 'total_sale_card', 'total_sale_debt', 'discount', 'promotion', 'bonus',
        'collected_debt_cash', 'refund_cash', 'total_extra_income', 'total_expenses', 'expected_cash', 'actual_cash', 'discrepancy']
        .flatMap(key => [[key + '_uzs', '0.00'], [key + '_usd', '0.00']])),
      bonus_uzs: '7500.00',
    } as never;
    expect(plain(cashReportHtml(report))).toContain('<td>Bonus bilan to‘landi</td><td>7 500</td>');
    // An older server reports no points: the row is left out, not shown as zero.
    const older = { ...(report as object), bonus_uzs: undefined, bonus_usd: undefined } as never;
    expect(cashReportHtml(older)).not.toContain('Bonus bilan to‘landi');

    expect(DAILY_LINES.map(line => line.key)).toContain('bonus');
    const day = (patch: object) => ({
      date: '2026-12-07', receipts: 1, intake: '0.00', supplier_returns: '0.00', supplier_paid: '0.00', sales: '25000.00',
      returned: '0.00', cash: '17500.00', card: '0.00', debt: '0.00', debt_collected: '0.00', discount: '0.00', promotion: '0.00',
      gross_profit: '10000.00', expenses: '0.00', write_offs: '0.00', net_profit: '10000.00', ...patch,
    });
    const summary = parseDailySummary({ currency: 'UZS', date_from: '2026-12-07', date_to: '2026-12-07', days: [day({ bonus: '7500.00' })], totals: day({ bonus: '7500.00' }) });
    expect(summary.days[0].bonus).toBe('7500.00');
    // A server from before bonus points sends no column: it reads as nothing, not as an error.
    expect(parseDailySummary({ currency: 'UZS', date_from: '2026-12-07', date_to: '2026-12-07', days: [day({})], totals: day({}) }).totals.bonus).toBe('0.00');
  });
});
