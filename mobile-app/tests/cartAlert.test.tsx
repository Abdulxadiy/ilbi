import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native';
import { request } from '../src/api/client';
import { CartProvider, useCart } from '../src/features/cart/CartContext';
import { cartDraftKey } from '../src/features/cart/drafts';
import {
  CART_ALERT_LINES, CART_ALERT_QUEUE, cartAlertItems, parseWatch, queueCartAlert, readCartAlerts, retryLater, sendCartAlerts, watchCart,
} from '../src/features/cart/cartAlert';
import { CartAlertSection, cartAlertHints, parsePosSettings } from '../src/features/settings/CartAlertSection';
import { ThemeProvider } from '../src/theme/ThemeContext';

let mockTenant = { id: 10, name: 'Store', is_owner: true, permissions: [] as string[] };
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: mockTenant.is_owner ? 'owner' : 'staff', terms_accepted: true, tenants: [mockTenant] }, activeTenant: mockTenant }) }));
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: jest.fn(() => ({})), assertAuthScope: jest.fn() }));

const failure = (status: number) => Object.assign(Error('failed'), { status });
const line = (variantId: number, quantity: number, unitPrice = 1000 * variantId) => ({ variantId, quantity, unitPrice });
const product = (variantId: number, name: string, price: number) => ({ variantId, productId: variantId, productName: name, unit: 'dona', defaultPrice: price });
const wrapper = ({ children }: { children: React.ReactNode }) => <CartProvider>{children}</CartProvider>;
const posted = () => jest.mocked(request).mock.calls.filter(([path]) => path === '/sales/cart-alerts/').map(([, options]) => (options as { body: any }).body);
let settings: any;

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  mockTenant = { id: 10, name: 'Store', is_owner: true, permissions: [] };
  settings = { cart_alert_target: 'none', can_manage: true, owner_telegram_linked: false, telegram_group_set: true };
  jest.mocked(request).mockImplementation(async (path: string, options?: any) => {
    if (path === '/sales/pos-settings/') {
      if (options?.method === 'PATCH') settings = { ...settings, cart_alert_target: options.body.cart_alert_target };
      return settings;
    }
    if (path === '/sales/cart-alerts/') return { id: options.body.client_key, created: true, total_uzs: '0.00', telegram: settings.cart_alert_target };
    throw Error('Unexpected request ' + path);
  });
});

describe('carts emptied without a sale on the phone (F-16)', () => {
  test('each item is remembered at the most it reached, with its latest price', () => {
    let watch = watchCart([], [line(1, 3), line(2, 1)]);
    watch = watchCart(watch, [line(1, 1, 900)]);
    expect(watch).toEqual([{ id: 1, quantity: 3, price: 900 }, { id: 2, quantity: 1, price: 2000 }]);
    expect(cartAlertItems(watch, [line(3, 0.1 + 0.2, 1999.999)])).toEqual([
      { product_variant_id: 1, quantity: 3, unit_price: 900 },
      { product_variant_id: 2, quantity: 1, unit_price: 2000 },
      { product_variant_id: 3, quantity: 0.3, unit_price: 2000 },
    ]);
    expect(cartAlertItems([], Array.from({ length: CART_ALERT_LINES + 3 }, (_, index) => line(index + 1, 1)))).toHaveLength(CART_ALERT_LINES);
    expect(parseWatch([{ id: 1, quantity: 2, price: 5 }, { id: 'x' }, null, { id: 2, quantity: Infinity, price: 1 }])).toEqual([{ id: 1, quantity: 2, price: 5 }]);
    expect(parseWatch('broken')).toEqual([]);
  });

  test('only failures that can pass later are retried', () => {
    for (const status of [0, 401, 408, 409, 425, 429, 500, 503]) expect(retryLater(failure(status))).toBe(true);
    for (const status of [400, 403, 404]) expect(retryLater(failure(status))).toBe(false);
  });

  test('reports wait in a short queue and go oldest first', async () => {
    const items = [{ product_variant_id: 1, quantity: 1, unit_price: 1 }];
    for (let index = 0; index < CART_ALERT_QUEUE + 2; index += 1) await queueCartAlert(1, 10, { client_key: 'k' + index, reason: 'cleared', items });
    expect((await readCartAlerts(1, 10)).map(row => row.client_key)[0]).toBe('k2');
    expect(await readCartAlerts(1, 11)).toEqual([]);
    const outcomes: Record<string, Error | null> = { k2: null, k3: failure(400), k4: failure(503) };
    const seen: string[] = [];
    expect(await sendCartAlerts(1, 10, async alert => { seen.push(alert.client_key); if (outcomes[alert.client_key]) throw outcomes[alert.client_key]; })).toBe(1);
    expect(seen).toEqual(['k2', 'k3', 'k4']);
    expect((await readCartAlerts(1, 10)).map(row => row.client_key)).toHaveLength(CART_ALERT_QUEUE - 2);
    expect(await sendCartAlerts(undefined, 10)).toBe(0);
  });

  test('taking the last line off reports what the cart held; a sale reports nothing', async () => {
    const hook = await renderHook(useCart, { wrapper });
    await waitFor(() => expect(hook.result.current.ready).toBe(true));
    await act(async () => { hook.result.current.addItem({ ...product(1, 'Sut', 12000), quantity: 3 }); });
    await act(async () => { hook.result.current.addItem(product(2, 'Non', 4000)); });
    await act(async () => { hook.result.current.updateQuantity(1, 1); });
    await act(async () => { hook.result.current.removeItem(2); });
    expect(posted()).toEqual([]);
    await act(async () => { hook.result.current.updateQuantity(1, 0); });
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toEqual({ client_key: expect.stringMatching(/^[0-9a-f-]{36}$/), reason: 'emptied', items: [
      { product_variant_id: 1, quantity: 3, unit_price: 12000 },
      { product_variant_id: 2, quantity: 1, unit_price: 4000 },
    ] });
    await waitFor(async () => expect(await readCartAlerts(1, 10)).toEqual([]));

    // After a sale the cart starts afresh: the sold line is in no later report.
    await act(async () => { hook.result.current.addItem(product(1, 'Sut', 12000)); });
    await act(async () => { hook.result.current.clearCart(); });
    await act(async () => { hook.result.current.addItem(product(2, 'Non', 4000)); });
    await act(async () => { hook.result.current.discardCart(); });
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1]).toEqual(expect.objectContaining({ reason: 'cleared', items: [{ product_variant_id: 2, quantity: 1, unit_price: 4000 }] }));
    expect(hook.result.current.items).toEqual([]);
  });

  test('what the cart held survives a restart; a report the server could not take waits', async () => {
    const first = await renderHook(useCart, { wrapper });
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    await act(async () => { first.result.current.addItem({ ...product(1, 'Sut', 12000), quantity: 5 }); });
    await act(async () => { first.result.current.updateQuantity(1, 2); });
    await act(async () => { await first.result.current.flushDraft(); });
    expect(JSON.parse((await AsyncStorage.getItem(cartDraftKey(1, 10)))!).watch).toEqual([{ id: 1, quantity: 5, price: 12000 }]);
    await first.unmount();

    jest.mocked(request).mockRejectedValueOnce(failure(503));
    const second = await renderHook(useCart, { wrapper });
    await waitFor(() => expect(second.result.current.items).toHaveLength(1));
    await act(async () => { second.result.current.discardCart(); });
    await waitFor(async () => expect(await readCartAlerts(1, 10)).toHaveLength(1));
    const [waiting] = await readCartAlerts(1, 10);
    expect(waiting.items).toEqual([{ product_variant_id: 1, quantity: 5, unit_price: 12000 }]);
    await second.unmount();

    // The next visit sends it with the same key.
    const third = await renderHook(useCart, { wrapper });
    await waitFor(async () => expect(await readCartAlerts(1, 10)).toEqual([]));
    expect(posted().map(row => row.client_key)).toEqual([waiting.client_key, waiting.client_key]);
    await third.unmount();
  });

  test('the settings choose where the report goes and say when it reaches no one', async () => {
    expect(() => parsePosSettings({ cart_alert_target: 'user', can_manage: true })).toThrow('kassa sozlamasini');
    expect(cartAlertHints('both', parsePosSettings(settings))).toEqual(['Do‘kon egasi @ilbi_bot bilan bog‘lanmagan: shaxsiy chatga xabar bormaydi.']);
    const screen = await render(<ThemeProvider><CartAlertSection /></ThemeProvider>);
    await screen.findByText('To‘lovsiz tozalangan savat haqida xabar');
    expect(screen.getByLabelText('Savat xabari manzili: Yuborilmasin').props.accessibilityState.checked).toBe(true);
    await fireEvent.press(screen.getByLabelText('Savat xabari manzili: Shaxsiy chat va guruh'));
    expect(await screen.findByText(/@ilbi_bot bilan bog‘lanmagan/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Savat xabarini saqlash'));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/sales/pos-settings/', { method: 'PATCH', body: { cart_alert_target: 'both' } }));
    await waitFor(() => expect(screen.getByLabelText('Savat xabari manzili: Shaxsiy chat va guruh').props.accessibilityState.checked).toBe(true));
  });

  test('without the settings permission the choice is shown read-only', async () => {
    mockTenant = { id: 10, name: 'Store', is_owner: false, permissions: ['sales.add_sale'] };
    settings = { ...settings, can_manage: false, cart_alert_target: 'group' };
    const screen = await render(<ThemeProvider><CartAlertSection /></ThemeProvider>);
    await screen.findByText(/faqat do‘kon sozlamalarini boshqaradigan xodim/);
    expect(screen.queryByText('Savat xabarini saqlash')).toBeNull();
    expect(screen.getByLabelText('Savat xabari manzili: Guruh yoki kanal').props.accessibilityState).toEqual({ checked: true, disabled: true });
  });
});
