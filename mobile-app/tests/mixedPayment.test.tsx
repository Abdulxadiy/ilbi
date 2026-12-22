import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { request } from '../src/api/client';
import { CheckoutScreen } from '../src/features/checkout/CheckoutScreen';
import { fillRemainder, mixedPaymentPlan, receiptParts } from '../src/features/checkout/mixedPayment';
import { newDraft, validateCartDraft } from '../src/features/cart/drafts';
import { documentHtml, invoiceTitle, parseDocumentSale } from '../src/features/receipts/documentModel';
import { parseSavedSale } from '../src/features/sales/model';

// One receipt paid partly in cash, by card and on credit (F-04), with the shop example the
// server is tested with: 10 × 10 000 = 100 000 → cash 50 000, card 30 000, credit 20 000.
const mockContract = require('./contracts/backend.json');
const mockTenant = { id: mockContract.tenant.id, name: 'Store', is_owner: true, permissions: [] as string[] };
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'owner', terms_accepted: true, tenants: [mockTenant] }, activeTenant: mockTenant }) }));
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: jest.fn(() => ({})), assertAuthScope: jest.fn() }));
jest.mock('../src/api/financialIdentity', () => ({
  withFinancialIdentity: jest.fn(async (_operation: string, payload: object) => ({ ...payload, idempotency_key: 'stable-key' })),
  confirmFinancialIdentity: jest.fn(async () => {}), rejectFinancialIdentity: jest.fn(async () => {}), getFinancialIntent: jest.fn(async () => null),
}));
let mockCart: Record<string, unknown> = {};
jest.mock('../src/features/cart/CartContext', () => ({ useCart: () => {
  const [payment, set] = jest.requireActual('react').useState({ method: 'cash', cashReceived: '', dueDate: '' });
  return { ...mockCart, payment, setPayment: (patch: object) => set((old: object) => ({ ...old, ...patch })) };
} }));

const olma = { variantId: 7, productId: 70, productName: 'Olma', unit: 'dona', quantity: 10, unitPrice: 10000, defaultPrice: 10000 };
const customer = { id: 5, name: 'Aziz aka', phoneNumber: '+998901112233' };
const shopCart = (patch: Record<string, unknown> = {}) => ({
  ready: true, cartId: 'cart-mixed', partner: false, customer, totalQuantity: 10, totalTypes: 1, totalAmount: 100000,
  items: [olma], receiptDiscount: null, setItemDiscount: jest.fn(), setReceiptDiscount: jest.fn(), updateItemPrice: jest.fn(),
  updateQuantity: jest.fn(), removeItem: jest.fn(), clearCart: jest.fn(), discardCart: jest.fn(), setCustomer: jest.fn(),
  loadCanonicalFixture: jest.fn(), flushDraft: async () => {}, ...patch,
});
const variants = [{ ...mockContract.variants.results[0], id: 7, product: 70, price_recommended: '10000.00', stock_quantity: '50.000', expired_batches: [] }];
const settings = { ...mockContract.tenant.receipt_settings, is_vat_payer: false, price_includes_vat: true };
const parts = { cash: '50000.00', card: '30000.00', debt: '20000.00' };
const savedSale = () => ({
  id: 601, receipt_number: 'POS-20261207-0001', currency: 'UZS', status: 'completed', payment_type: 'mixed', payment_parts: parts,
  payment_type_display: 'Aralash: naqd 50 000, karta 30 000, nasiya 20 000', created_at: '2026-12-07T10:30:00+05:00',
  total_amount: '100000.00', refunded_amount: '0.00', net_amount: '100000.00', subtotal_amount: '100000.00', tax_amount: '0.00',
  receipt_snapshot: { version: 1, store_name: 'Demo do‘kon', receipt_paper_width: '58mm', payment: { version: 1, parts } },
  b2b_target_tenant: null, is_partner_sale: false, counterparty: 5, counterparty_name: 'Aziz aka', discount: null,
  items: [{ id: 71, product_name: 'Olma', product_variant_name: 'Standart', unit: 'dona', quantity: '10.000', voided_quantity: '0.000', status: 'active',
    unit_price: '10000.00', total_price: '100000.00', receipt_product_snapshot_version: 1 }],
});
const textOf = (node: unknown): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  const children = (node as { children?: unknown[] } | null)?.children ?? [];
  return children.map(textOf).join('').replace(/[  ]/g, ' ');
};
const posts = () => jest.mocked(request).mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'POST');

beforeEach(() => {
  jest.clearAllMocks();
  mockCart = shopCart();
  jest.mocked(request).mockImplementation(async (path: string, options?: { method?: string }) => {
    if (options?.method === 'POST' && path === '/sales/') return [savedSale()];
    if (path.startsWith('/catalog/variants/')) return variants;
    if (path === '/tenants/current/') return { ...mockContract.tenant, receipt_settings: settings };
    throw Error('Unexpected request ' + path);
  });
});

describe('splitting a receipt (F-04)', () => {
  test('the parts must add up to the receipt to the tiyin', () => {
    expect(mixedPaymentPlan({ cash: '50000', card: '30000', debt: '20000' }, 100000)).toMatchObject({ problem: null, debt: 20000, payload: { cash: '50000', card: '30000', debt: '20000' } });
    expect(mixedPaymentPlan({ cash: '50000', card: '40000', debt: '' }, 100000).problem).toBe('Yana 10000 so‘m taqsimlanishi kerak.');
    expect(mixedPaymentPlan({ cash: '0.10', card: '0.20', debt: '' }, 0.3).payload).toEqual({ cash: '0.10', card: '0.20' });
    expect(mixedPaymentPlan({ cash: '1,234', card: '', debt: '' }, 5).problem).toBe('Naqd summasi: musbat son, ko‘pi bilan 2 xona kasr.');
    expect(fillRemainder({ cash: '', card: '30000', debt: '' }, 100000, 'cash')).toEqual({ cash: '70000', card: '30000', debt: '', bonus: '' });
  });

  test('the checkout sends the parts, and credit needs the customer’s due date only with a credit part', async () => {
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await screen.findByText(/^100.000 so/);
    await fireEvent(screen.getByTestId('mixed-switch'), 'valueChange', true);
    await fireEvent.changeText(screen.getByLabelText('Karta qismi'), '30000');
    await fireEvent.changeText(screen.getByLabelText('Nasiya qismi'), '20000');
    await fireEvent.press(screen.getByLabelText('Qolganini naqdga'));
    expect(textOf(screen.getByTestId('mixed-payment-left'))).toContain('Tayyor');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    const body = (posts()[0][1] as { body: Record<string, unknown> }).body;
    expect(body.payment_type).toBe('mixed');
    expect(body.payments).toEqual({ cash: '50000', card: '30000', debt: '20000' });
    expect(body.debt_due_date).toBeNull();
    expect(textOf(await screen.findByTestId('confirmed-part-debt'))).toBe('Nasiya20 000 so\'m');
  });

  test('a split that does not add up is not sent', async () => {
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await screen.findByText(/^100.000 so/);
    await fireEvent(screen.getByTestId('mixed-switch'), 'valueChange', true);
    await fireEvent.changeText(screen.getByLabelText('Naqd qismi'), '50000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(textOf(screen.getByTestId('mixed-payment-left'))).toContain('Yana 50000 so‘m taqsimlanishi kerak.');
    expect(posts()).toHaveLength(0);
  });

  test('a credit part needs a customer', async () => {
    mockCart = shopCart({ customer: null });
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await screen.findByText(/^100.000 so/);
    await fireEvent(screen.getByTestId('mixed-switch'), 'valueChange', true);
    await fireEvent.changeText(screen.getByLabelText('Naqd qismi'), '90000');
    await fireEvent.changeText(screen.getByLabelText('Nasiya qismi'), '10000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(await screen.findByText('Nasiya savdo uchun mijozni tanlang yoki bazaga saqlang.')).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });
});

describe('saved mixed receipts (F-04)', () => {
  test('lists, documents and drafts read a mixed receipt', () => {
    const sale = parseSavedSale(savedSale());
    expect(receiptParts(sale).map(part => [part.kind, part.amount])).toEqual([['cash', 50000], ['card', 30000], ['debt', 20000]]);
    const document = parseDocumentSale(savedSale(), 601);
    expect(invoiceTitle(document)).toBe('Nasiya savdo fakturasi');
    expect(documentHtml(document, 'receipt')).toContain('Aralash: naqd 50');
    const draft = newDraft(1, 2, [], null, { payment: { method: 'mixed', cashReceived: '', dueDate: '', parts: { cash: '1', card: '', debt: '' } } });
    expect(validateCartDraft(JSON.parse(JSON.stringify(draft)), 1, 2).payment.method).toBe('mixed');
    expect(() => validateCartDraft({ ...draft, payment: { ...draft.payment, parts: { cash: 1 } } }, 1, 2)).toThrow('Aralash to‘lov qoralamasi');
  });
});
