import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { TransfersScreen } from '../src/features/inventory/TransfersScreen';
import { InventoryOperationSheet } from '../src/features/inventory/InventoryOperationSheet';
import {
  NEW_CATEGORY, categoryChoices, offersTransfers, parseReceivePlan, plainQuantity, receiveItems, receiveProblems, receiveSummary,
  sendProblems, stepQuantity, transferGoods, transferTime, unitTotals,
} from '../src/features/inventory/transfers';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { request } from '../src/api/client';
import { recordStore } from '../src/storage/recordStore';
import { INVENTORY_PROTOCOL } from '../src/features/inventory/commands';

const mockTenant = { id: 1, name: 'Markaz', is_owner: true, permissions: [] };
const mockBranch = { id: 2, name: 'Chilonzor', is_owner: true, permissions: [] };
const mockUser = { id: 5, username: 'ega', role: 'owner', terms_accepted: true, tenants: [mockTenant, mockBranch] };
jest.mock('../src/storage/recordStore', () => { jest.requireActual('fake-indexeddb/auto'); return jest.requireActual('../src/storage/recordStore.web'); });
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: mockUser, activeTenant: mockTenant }) }));
jest.mock('../src/navigation/useAppNavigation', () => ({ useAppNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }) }));
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: jest.fn(() => ({ server: jest.requireActual('../src/api/environment').getServerScope() })), assertAuthScope: jest.fn() }));

const item = (id: number, name: string, sent = '2.000') => ({ id, source_product_name: name, source_variant_name: 'Standart', unit: 'dona', quantity_sent: sent, quantity_received: '0.000', quantity_returned: '0.000', quantity_return_in_transit: '0.000' });
const incoming = { id: 31, kind: 'internal', status: 'pending', source_tenant: 2, source_tenant_name: 'Chilonzor', destination_tenant: 1, destination_tenant_name: 'Markaz', sent_at: '2026-12-16T05:10:00Z', created_by_name: 'Vali', items: [item(1, 'Choy'), item(2, 'Konfet', '3.000')] };
const sent = { id: 30, kind: 'internal', status: 'delivered_owner', source_tenant: 1, source_tenant_name: 'Markaz', destination_tenant: 2, destination_tenant_name: 'Chilonzor', sent_at: '2026-12-15T09:00:00Z', items: [item(2, 'Guruch'), item(3, 'Shakar'), item(4, 'Un')] };
const plan = {
  id: 31, kind: 'internal', status: 'pending', source_tenant_name: 'Chilonzor', note: 'Tez soting',
  items: [
    { item_id: 1, product_name: 'Choy', variant_name: 'Standart', barcode: '478001', unit: 'dona', currency: 'UZS', quantity_sent: '2.000', source_category_name: 'Ichimliklar', suggested_category_id: null, match: { variant_id: 70, product_name: 'Choy', variant_name: 'Standart', category_name: 'Ichimliklar' } },
    { item_id: 2, product_name: 'Konfet', variant_name: 'Standart', barcode: '', unit: 'dona', currency: 'UZS', quantity_sent: '3.000', source_category_name: 'Shirinliklar', suggested_category_id: null, match: null },
  ],
  categories: [{ id: 40, name: 'Ichimliklar', currency: 'UZS', parent_name: '' }, { id: 41, name: 'Sharbatlar', currency: 'UZS', parent_name: 'Ichimliklar' }, { id: 42, name: 'Aksessuarlar', currency: 'USD', parent_name: '' }],
};
const variant = (id: number, name: string, stock: string) => ({ id, product: id + 100, product_name: name, name: 'Standart', unit: 'dona', price_recommended: '1000', price_min: '900', price_partner: '0', barcode: '47' + id, stock_quantity: stock, currency: 'UZS' });
let mockTargets = [{ id: 2, name: 'Chilonzor', categories: [] as { id: number; name: string }[] }];
const answer = async (path: string) => {
  if (path.endsWith('capabilities/')) return { protocol: INVENTORY_PROTOCOL, operations: ['transfer.dispatch', 'transfer.receive'] };
  if (path.startsWith('/inventory/operations/transfer-options/')) return { categories: [], targets: mockTargets };
  if (path.startsWith('/inventory/transfers/31/receive-plan/')) return plan;
  if (path.startsWith('/inventory/transfers/?direction=incoming&status=pending')) return { count: 1, results: [incoming] };
  if (path.startsWith('/inventory/transfers/')) return { count: 2, results: [incoming, sent] };
  if (/^\/catalog\/variants\/\?(barcode|lookup)=4712$/.test(path)) return { count: 1, results: [variant(12, 'Sprite', '4.000')] };
  if (path.startsWith('/catalog/variants/')) return { count: 2, results: [variant(12, 'Sprite', '4.000'), variant(13, 'Fanta', '9.000')] };
  return [];
};
const show = (node: React.ReactElement) => render(<ThemeProvider>{node}</ThemeProvider>);
const posted = (path: string) => jest.mocked(request).mock.calls.find(([url, value]: any[]) => url === path && value?.method === 'POST') as any[] | undefined;

describe('Filialga o‘tkazish', () => {
  beforeEach(async () => {
    jest.clearAllMocks(); await AsyncStorage.clear(); for (const [key] of await recordStore.entries()) await recordStore.update(key, () => null);
    mockTargets = [{ id: 2, name: 'Chilonzor', categories: [] }];
    jest.mocked(request).mockImplementation(answer as any);
  });

  test('one screen: send to the branch, what waits here, and the latest transfers', async () => {
    const screen = await show(<TransfersScreen />);
    expect(await screen.findByText(/Faqat tovar va miqdorini tanlaysiz\. Filial qabul qilgach/)).toBeTruthy();
    expect(screen.getAllByText('Chilonzor').length).toBeGreaterThan(0);
    expect(await screen.findByText('Qabul qilish kerak · 1')).toBeTruthy();
    expect(screen.getByLabelText('O‘tkazma #31ni qabul qilish')).toBeTruthy();
    expect(await screen.findByText('Guruch, Shakar va yana 1 xil')).toBeTruthy();
    // Old transfers that moved at once read as received.
    expect(screen.getByText('Qabul qilindi')).toBeTruthy();
    expect(screen.getByText('Tovar jo‘natish').parent?.props.accessibilityState?.disabled).not.toBe(true);
    await fireEvent.press(screen.getByLabelText('Ko‘rsatish: Jo‘natilganlar'));
    await waitFor(() => expect(jest.mocked(request).mock.calls.some(([path]: any[]) => /^\/inventory\/transfers\/\?revision=\d+&direction=outgoing/.test(path))).toBe(true));
  });

  test('without another shop the button waits and says why', async () => {
    mockTargets = [];
    const screen = await show(<TransfersScreen />);
    expect(await screen.findByText(/Boshqa filial yo‘q\. Tovar faqat sizning boshqa faol do‘koningizga o‘tadi/)).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText('Tovar jo‘natish').props.accessibilityState?.disabled).toBe(true));
  });

  test('sending: the only branch is chosen by itself, goods and quantity only, no category', async () => {
    const saved = jest.fn();
    const screen = await show(<InventoryOperationSheet kind="dispatch" source={{ id: 7, product_variant: 11, product_name: 'Guruch', variant_name: 'Standart', quantity: '5.000', unit: 'dona' }} onClose={jest.fn()} onSaved={saved} />);
    await waitFor(() => expect(screen.getByLabelText('Qaysi filialga: Chilonzor').props.accessibilityState?.checked).toBe(true));
    expect(screen.getByText('Guruch')).toBeTruthy();
    expect(screen.getByText('Omborda: 5 dona')).toBeTruthy();
    expect(screen.queryByText(/kategoriya: avtomatik/i)).toBeNull();
    expect(screen.getByText(/Qaysi kategoriyaga qo‘yishni qabul qiluvchi o‘zi tanlaydi/)).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText('Guruch: miqdor').props.value).toBe('1'));
    await fireEvent.press(screen.getByLabelText('Guruch: miqdor: bittaga oshirish'));
    await waitFor(() => expect(screen.getByLabelText('Guruch: miqdor').props.value).toBe('2'));
    jest.mocked(request).mockImplementation((async (path: string, options?: any) => options?.method === 'POST'
      ? { id: 40, kind: 'internal', status: 'pending', source_tenant: 1, destination_tenant: 2, request_key: options.body.request_key, created_by: 5, items: [{ id: 9, source_variant: 11, quantity_sent: '2.000', quantity_received: '0.000' }] }
      : answer(path)) as any);
    await fireEvent.press(screen.getByText('Jo‘natish'));
    await waitFor(() => expect(posted('/inventory/transfers/')).toBeTruthy());
    expect(posted('/inventory/transfers/')![1].body).toMatchObject({ destination_tenant_id: 2, items: [{ source_variant_id: 11, quantity: '2.000', destination_category_id: null }] });
    await waitFor(() => expect(saved).toHaveBeenCalledWith('Tovar «Chilonzor» filialiga jo‘natildi. Filial qabul qilgach, uning omboriga qo‘shiladi.'));
  });

  test('goods come from the search box and the scanner code; a second tap adds one more', async () => {
    const screen = await show(<InventoryOperationSheet kind="dispatch" onClose={jest.fn()} onSaved={jest.fn()} />);
    expect(await screen.findByText(/Tovarni nomi bilan qidiring yoki shtrix-kodini skanerlang/)).toBeTruthy();
    await fireEvent(screen.getByLabelText('Jo‘natish uchun tovar qidirish'), 'focus');
    await fireEvent.changeText(screen.getByLabelText('Jo‘natish uchun tovar qidirish'), 'Spr');
    await fireEvent.press(await screen.findByLabelText('Sprite: ro‘yxatga qo‘shish'));
    await waitFor(() => expect(screen.getByLabelText('Sprite: miqdor').props.value).toBe('1'));
    expect(jest.mocked(request).mock.calls.some(([path]: any[]) => path.startsWith('/catalog/variants/?in_stock=true'))).toBe(true);
    await fireEvent(screen.getByLabelText('Jo‘natish uchun tovar qidirish'), 'focus');
    await fireEvent.changeText(screen.getByLabelText('Jo‘natish uchun tovar qidirish'), '4712');
    await fireEvent(screen.getByLabelText('Jo‘natish uchun tovar qidirish'), 'submitEditing');
    await waitFor(() => expect(screen.getByLabelText('Sprite: miqdor').props.value).toBe('2'));
    expect(await screen.findByText('Sprite: yana 1 dona qo‘shildi.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Sprite: miqdor'), '9');
    await fireEvent.press(screen.getByText('Jo‘natish'));
    expect(await screen.findByText('Omborda faqat 4 dona bor.')).toBeTruthy();
    expect(posted('/inventory/transfers/')).toBeUndefined();
    await waitFor(() => expect(screen.getByLabelText('Sprite: miqdor').props.editable).toBe(true));
    await fireEvent.press(screen.getByLabelText('Spriteni ro‘yxatdan olib tashlash'));
    // While the result list is open the empty hint stays hidden; closing the search brings it back.
    expect(screen.queryByText(/Tovarni nomi bilan qidiring/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('Qidiruvni yopish'));
    expect(await screen.findByText(/Tovarni nomi bilan qidiring/)).toBeTruthy();
  });

  test('receiving: known goods add up, new goods go to a category chosen or created here', async () => {
    const saved = jest.fn();
    const screen = await show(<InventoryOperationSheet kind="receive" source={incoming} onClose={jest.fn()} onSaved={saved} />);
    expect(await screen.findByText(/Omborda bor: Choy \(Ichimliklar\) — qoldig‘iga qo‘shiladi/)).toBeTruthy();
    expect(screen.getByText('Izoh: Tez soting')).toBeTruthy();
    // Nothing named Shirinliklar here: a new category of that name is offered, and it can be renamed.
    expect(screen.getByLabelText('Qaysi kategoriyaga: + Yangi kategoriya')).toBeTruthy();
    expect(screen.getByLabelText('Yangi kategoriya nomi').props.value).toBe('Shirinliklar');
    expect(screen.getByText(/Omborga qo‘shiladi: 5 dona · 1 ta yangi tovar kartasi · 1 ta yangi kategoriya/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Choy: kelgan miqdor'), '1');
    await fireEvent.changeText(screen.getByLabelText('Yangi kategoriya nomi'), ' Konfetlar ');
    await fireEvent.press(screen.getByText('Qabul qilish'));
    expect(await screen.findByText('Kam kelgan bo‘lsa, sababini yozing.')).toBeTruthy();
    expect(posted('/inventory/transfers/31/receive/')).toBeUndefined();
    await waitFor(() => expect(screen.getByLabelText('Kam keldi: sababi').props.editable).toBe(true));
    await fireEvent.changeText(screen.getByLabelText('Kam keldi: sababi'), 'Bittasi singan');
    jest.mocked(request).mockImplementation((async (path: string, options?: any) => options?.method === 'POST'
      ? { ...incoming, status: 'discrepancy', received_by: 5, items: [{ ...item(1, 'Choy'), quantity_received: '1.000' }, { ...item(2, 'Konfet', '3.000'), quantity_received: '3.000' }] }
      : answer(path)) as any);
    await fireEvent.press(screen.getByText('Qabul qilish'));
    await waitFor(() => expect(posted('/inventory/transfers/31/receive/')).toBeTruthy());
    expect(posted('/inventory/transfers/31/receive/')![1].body.items).toEqual([
      { item_id: 1, received_quantity: '1.000', destination_variant_id: null, destination_category_id: null, discrepancy_reason: 'Bittasi singan' },
      { item_id: 2, received_quantity: '3.000', destination_variant_id: null, destination_category_id: null, discrepancy_reason: '', new_category_name: 'Konfetlar' },
    ]);
    await waitFor(() => expect(saved).toHaveBeenCalledWith('O‘tkazma qabul qilindi: tovar omborga qo‘shildi.'));
  });

  test('receiving into an existing category of the same currency', async () => {
    const screen = await show(<InventoryOperationSheet kind="receive" source={incoming} onClose={jest.fn()} onSaved={jest.fn()} />);
    await fireEvent.press(await screen.findByLabelText('Qaysi kategoriyaga: + Yangi kategoriya'));
    expect(screen.queryByLabelText('Aksessuarlar')).toBeNull();
    await fireEvent.press(await screen.findByLabelText('Ichimliklar › Sharbatlar'));
    await waitFor(() => expect(screen.getByLabelText('Qaysi kategoriyaga: Ichimliklar › Sharbatlar')).toBeTruthy());
    expect(screen.queryByLabelText('Yangi kategoriya nomi')).toBeNull();
    jest.mocked(request).mockImplementation((async (path: string, options?: any) => options?.method === 'POST'
      ? { ...incoming, status: 'delivered', received_by: 5, items: [{ ...item(1, 'Choy'), quantity_received: '2.000' }, { ...item(2, 'Konfet', '3.000'), quantity_received: '3.000' }] }
      : answer(path)) as any);
    await fireEvent.press(screen.getByText('Qabul qilish'));
    await waitFor(() => expect(posted('/inventory/transfers/31/receive/')).toBeTruthy());
    expect(posted('/inventory/transfers/31/receive/')![1].body.items[1]).toEqual({ item_id: 2, received_quantity: '3.000', destination_variant_id: null, destination_category_id: 41, discrepancy_reason: '' });
  });

  test('the transfer card tells who sent it and offers receiving to the receiving shop only', async () => {
    const screen = await show(<TransfersScreen />);
    await fireEvent.press(await screen.findByLabelText('O‘tkazma #31: Chilonzor → Markaz, Yo‘lda'));
    expect(await screen.findByText(/Jo‘natdi: Vali/)).toBeTruthy();
    expect(screen.getAllByText('Qabul qilish').length).toBeGreaterThan(0);
    expect(screen.queryByText('Ortga qaytarish')).toBeNull();
  });
});

describe('transfer helpers', () => {
  test('an owner sees the section only with a second shop; staff by their right', () => {
    expect(offersTransfers(mockUser as any, true)).toBe(true);
    expect(offersTransfers({ ...mockUser, tenants: [mockTenant] } as any, true)).toBe(false);
    expect(offersTransfers({ ...mockUser, role: 'staff', tenants: [mockTenant] } as any, true)).toBe(true);
    expect(offersTransfers(mockUser as any, false)).toBe(false);
  });
  test('goods and time read as one line', () => {
    expect(transferGoods(sent as any)).toBe('Guruch, Shakar va yana 1 xil');
    const now = Date.parse('2026-12-16T07:00:00Z');
    expect(transferTime('2026-12-16T05:10:00Z', now)).toBe('Bugun 10:10');
    expect(transferTime('2026-12-15T09:00:00Z', now)).toBe('Kecha 14:00');
    expect(transferTime('2026-12-01T09:00:00Z', now)).toBe('01.12.2026 14:00');
  });
  test('quantities: steps, totals per unit and the field form', () => {
    expect(stepQuantity('1', 1)).toBe('2');
    expect(stepQuantity('0.5', -1)).toBe('0');
    expect(stepQuantity('2,5', 1)).toBe('3.5');
    expect(stepQuantity('', 1)).toBe('1');
    expect(plainQuantity('2.000')).toBe('2');
    expect(plainQuantity('1.250')).toBe('1.25');
    expect(unitTotals([{ quantity: '2', unit: 'dona' }, { quantity: '3', unit: 'dona' }, { quantity: '1.5', unit: 'kg' }, { quantity: 'x', unit: 'kg' }])).toBe('5 dona, 1,5 kg');
  });
  test('sending is checked before it leaves the phone', () => {
    expect(sendProblems([{ source_variant_id: 1, quantity: '1.5', unit: 'dona' }])).toEqual({ 'items.0.quantity': 'Dona butun son bo‘ladi.' });
    expect(sendProblems([{ source_variant_id: 1, quantity: '2', unit: 'kg', stock: '1.5' }])).toEqual({ 'items.0.quantity': 'Omborda faqat 1,5 kg bor.' });
    expect(sendProblems([{ source_variant_id: 1, quantity: '0', unit: 'dona' }])).toEqual({ 'items.0.quantity': 'Miqdorni yozing.' });
    expect(sendProblems([{ source_variant_id: 1, quantity: '1' }, { source_variant_id: 1, quantity: '1' }])['items.1.quantity']).toMatch(/ro‘yxatda bor/);
    expect(sendProblems([{ source_variant_id: 1, quantity: '2', unit: 'kg', stock: '3' }])).toEqual({});
  });
  test('the receive plan decides what needs a category', () => {
    const parsed = parseReceivePlan(plan);
    expect(categoryChoices(parsed.categories, 'UZS')).toEqual([{ value: '40', label: 'Ichimliklar' }, { value: '41', label: 'Ichimliklar › Sharbatlar' }]);
    const rows = [{ item_id: 1, received_quantity: '2' }, { item_id: 2, received_quantity: '3', new_category_name: ' ' }];
    expect(receiveProblems(parsed, rows)).toEqual({ 'items.1.new_category_name': 'Yangi kategoriya nomini yozing.' });
    expect(receiveProblems(parsed, [{ item_id: 1, received_quantity: '0', discrepancy_reason: 'Kelmadi' }, { item_id: 2, received_quantity: '0', discrepancy_reason: 'Kelmadi' }])).toEqual({});
    expect(receiveItems(parsed, [{ item_id: 1, received_quantity: '2', discrepancy_reason: 'eski' }, { item_id: 2, received_quantity: '3', category: '40' }])).toEqual([
      { item_id: 1, received_quantity: '2', destination_variant_id: null, destination_category_id: null, discrepancy_reason: '' },
      { item_id: 2, received_quantity: '3', destination_variant_id: null, destination_category_id: 40, discrepancy_reason: '' },
    ]);
    expect(receiveSummary(parsed, [{ item_id: 1, received_quantity: '0' }, { item_id: 2, received_quantity: '0' }])).toBe('Hech narsa omborga qo‘shilmaydi.');
    expect(receiveSummary(parsed, [{ item_id: 1, received_quantity: '2' }, { item_id: 2, received_quantity: '1', category: NEW_CATEGORY, new_category_name: 'Yangi' }])).toBe('Omborga qo‘shiladi: 3 dona · 1 ta yangi tovar kartasi · 1 ta yangi kategoriya');
    expect(() => parseReceivePlan({ ...plan, kind: 'other' })).toThrow('Qabul rejasi tasdiqlanmadi.');
  });
});
