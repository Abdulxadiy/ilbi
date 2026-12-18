import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native';
import { request } from '../src/api/client';
import { CartProvider, useCart } from '../src/features/cart/CartContext';
import { cartDraftKey } from '../src/features/cart/drafts';
import { MessageTargetSection, messageTargetHints, parseMessageSettings, sharedGroupNote } from '../src/features/settings/MessageTargetSection';
import { ThemeProvider } from '../src/theme/ThemeContext';

let mockTenant = { id: 10, name: 'Store', is_owner: true, permissions: [] as string[] };
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: mockTenant.is_owner ? 'owner' : 'staff', terms_accepted: true, tenants: [mockTenant] }, activeTenant: mockTenant }) }));
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: jest.fn(() => ({})), assertAuthScope: jest.fn() }));

const product = (variantId: number, name: string, price: number) => ({ variantId, productId: variantId, productName: name, unit: 'dona', defaultPrice: price });
const wrapper = ({ children }: { children: React.ReactNode }) => <CartProvider>{children}</CartProvider>;
let settings: any;

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  mockTenant = { id: 10, name: 'Store', is_owner: true, permissions: [] };
  settings = {
    sale_message_target: 'both', debt_message_target: 'both', notify_on_sale: true, notify_on_debt: false,
    telegram_group_shared_with: ['Ikkinchi filial'], cart_alert_target: 'none', can_manage: true, owner_telegram_linked: false, telegram_group_set: true,
  };
  jest.mocked(request).mockImplementation(async (path: string, options?: any) => {
    if (path === '/sales/pos-settings/') {
      if (options?.method === 'PATCH') settings = { ...settings, ...options.body };
      return settings;
    }
    throw Error('Unexpected request ' + path);
  });
});

describe('a cart emptied without a sale is no longer reported', () => {
  test('taking the last line off or clearing the cart sends nothing and remembers nothing', async () => {
    const hook = await renderHook(useCart, { wrapper });
    await waitFor(() => expect(hook.result.current.ready).toBe(true));
    await act(async () => { hook.result.current.addItem({ ...product(1, 'Sut', 12000), quantity: 3 }); });
    await act(async () => { hook.result.current.setReceiptDiscount({ kind: 'percent', value: '5' }); });
    await act(async () => { hook.result.current.updateQuantity(1, 0); });
    expect(hook.result.current.items).toEqual([]);
    expect(hook.result.current.receiptDiscount ?? null).toBeNull();
    await act(async () => { hook.result.current.addItem(product(2, 'Non', 4000)); });
    await act(async () => { hook.result.current.discardCart(); });
    expect(hook.result.current.items).toEqual([]);
    await act(async () => { hook.result.current.addItem(product(2, 'Non', 4000)); });
    await act(async () => { await hook.result.current.flushDraft(); });
    expect(JSON.parse((await AsyncStorage.getItem(cartDraftKey(1, 10)))!)).not.toHaveProperty('watch');
    expect(request).not.toHaveBeenCalled();
    expect((await AsyncStorage.getAllKeys()).some(key => key.includes('cart-alerts'))).toBe(false);
  });

  test('a cart saved by an older version, with what it held, still opens', async () => {
    const first = await renderHook(useCart, { wrapper });
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    await act(async () => { first.result.current.addItem(product(1, 'Sut', 12000)); });
    await act(async () => { await first.result.current.flushDraft(); });
    await first.unmount();
    const saved = JSON.parse((await AsyncStorage.getItem(cartDraftKey(1, 10)))!);
    await AsyncStorage.setItem(cartDraftKey(1, 10), JSON.stringify({ ...saved, watch: [{ id: 1, quantity: 5, price: 12000 }] }));
    const second = await renderHook(useCart, { wrapper });
    await waitFor(() => expect(second.result.current.items).toHaveLength(1));
    await second.unmount();
  });
});

describe('each shop chooses where its sale and debt messages go', () => {
  test('the answer is checked and the hints say when a message reaches no one', () => {
    expect(() => parseMessageSettings({ sale_message_target: 'none', debt_message_target: 'both', can_manage: true })).toThrow('xabar sozlamasini');
    const parsed = parseMessageSettings(settings);
    expect(parsed.telegram_group_shared_with).toEqual(['Ikkinchi filial']);
    const sale = { field: 'sale_message_target', switchField: 'notify_on_sale', label: '', off: 'off' } as const;
    expect(messageTargetHints('group', parsed, sale)).toEqual([]);
    expect(messageTargetHints('both', parsed, sale)).toEqual(['Do‘kon egasi @ilbi_bot bilan bog‘lanmagan: shaxsiy chatga xabar bormaydi.']);
    expect(messageTargetHints('group', { ...parsed, telegram_group_set: false }, sale)).toHaveLength(1);
    expect(messageTargetHints('both', { ...parsed, notify_on_sale: false }, sale)).toEqual(['off']);
    expect(sharedGroupNote([])).toBe('');
    expect(sharedGroupNote(['A', 'B'])).toMatch(/«A», «B» do‘konida ham ulangan/);
  });

  test('the owner picks a target for each message and saves them together', async () => {
    const screen = await render(<ThemeProvider><MessageTargetSection /></ThemeProvider>);
    await screen.findByText('Savdo va nasiya xabarlari qayerga boradi');
    expect(screen.getByText(/«Ikkinchi filial» do‘konida ham ulangan/)).toBeTruthy();
    expect(screen.getByText(/Nasiya ogohlantirishlari hozir o‘chiq/)).toBeTruthy();
    expect(screen.getByLabelText('Har bir savdo xabari: Guruh va shaxsiy chat').props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole('button', { name: 'Xabarlar manzilini saqlash' }).props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('Har bir savdo xabari: Faqat guruh yoki kanal'));
    await fireEvent.press(screen.getByLabelText('Nasiya ogohlantirishi: Faqat shaxsiy chat'));
    await fireEvent.press(screen.getByText('Xabarlar manzilini saqlash'));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/sales/pos-settings/', { method: 'PATCH', body: { sale_message_target: 'group', debt_message_target: 'personal' } }));
    expect(await screen.findByText('Xabarlar manzili saqlandi.')).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText('Har bir savdo xabari: Faqat guruh yoki kanal').props.accessibilityState.checked).toBe(true));
  });

  test('a new saved revision of the shop reads the settings again', async () => {
    const screen = await render(<ThemeProvider><MessageTargetSection revision="a" /></ThemeProvider>);
    await screen.findByText(/Nasiya ogohlantirishlari hozir o‘chiq/);
    settings = { ...settings, notify_on_debt: true, telegram_group_shared_with: [] };
    await screen.rerender(<ThemeProvider><MessageTargetSection revision="b" /></ThemeProvider>);
    await waitFor(() => expect(screen.queryByText(/hozir o‘chiq/)).toBeNull());
    expect(screen.queryByText(/do‘konida ham ulangan/)).toBeNull();
  });

  test('without the settings permission the choice is shown read-only and other shops are not named', async () => {
    mockTenant = { id: 10, name: 'Store', is_owner: false, permissions: ['sales.add_sale'] };
    settings = { ...settings, can_manage: false, sale_message_target: 'group', telegram_group_shared_with: [] };
    const screen = await render(<ThemeProvider><MessageTargetSection /></ThemeProvider>);
    await screen.findByText(/faqat do‘kon sozlamalarini boshqaradigan xodim/);
    expect(screen.queryByText('Xabarlar manzilini saqlash')).toBeNull();
    expect(screen.getByLabelText('Har bir savdo xabari: Faqat guruh yoki kanal').props.accessibilityState).toEqual({ checked: true, disabled: true });
  });
});
