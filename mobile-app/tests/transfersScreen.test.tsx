import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { TransfersScreen } from '../src/features/inventory/TransfersScreen';
import { InventoryOperationSheet } from '../src/features/inventory/InventoryOperationSheet';
import { arrivesAtOnce, offersTransfers, transferGoods, transferTime } from '../src/features/inventory/transfers';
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

const item = (id: number, name: string) => ({ id, source_product_name: name, source_variant_name: 'Standart', quantity_sent: '2.000', quantity_received: '0.000', quantity_returned: '0.000', quantity_return_in_transit: '0.000' });
const incoming = { id: 31, kind: 'internal', status: 'pending', source_tenant: 2, source_tenant_name: 'Chilonzor', destination_tenant: 1, destination_tenant_name: 'Markaz', sent_at: '2026-12-16T05:10:00Z', items: [item(1, 'Choy')] };
const sent = { id: 30, kind: 'internal', status: 'delivered_owner', source_tenant: 1, source_tenant_name: 'Markaz', destination_tenant: 2, destination_tenant_name: 'Chilonzor', sent_at: '2026-12-15T09:00:00Z', items: [item(2, 'Guruch'), item(3, 'Shakar'), item(4, 'Un')] };
let mockTargets = [{ id: 2, name: 'Chilonzor', categories: [] as { id: number; name: string }[] }];
const answer = async (path: string) => {
  if (path.endsWith('capabilities/')) return { protocol: INVENTORY_PROTOCOL, operations: ['transfer.dispatch', 'transfer.receive'] };
  if (path.startsWith('/inventory/operations/transfer-options/')) return { categories: [], targets: mockTargets };
  if (path.startsWith('/inventory/transfers/?status=pending')) return { count: 1, results: [incoming] };
  if (path.startsWith('/inventory/transfers/')) return { count: 2, results: [incoming, sent] };
  return [];
};
const show = (node: React.ReactElement) => render(<ThemeProvider>{node}</ThemeProvider>);

describe('Filialga o‘tkazish', () => {
  beforeEach(async () => {
    jest.clearAllMocks(); await AsyncStorage.clear(); for (const [key] of await recordStore.entries()) await recordStore.update(key, () => null);
    mockTargets = [{ id: 2, name: 'Chilonzor', categories: [] }];
    jest.mocked(request).mockImplementation(answer as any);
  });

  test('one screen: send to the branch, what waits here, and the latest transfers', async () => {
    const screen = await show(<TransfersScreen />);
    expect(await screen.findByText('Ikkala do‘kon ham sizniki: tovar darhol o‘tadi, qabul qilish shart emas.')).toBeTruthy();
    expect(screen.getAllByText('Chilonzor').length).toBeGreaterThan(0);
    expect(await screen.findByText('Qabul qilish kerak · 1')).toBeTruthy();
    expect(screen.getByLabelText('O‘tkazma #31ni qabul qilish')).toBeTruthy();
    expect(await screen.findByText('Guruch, Shakar va yana 1 xil')).toBeTruthy();
    expect(screen.getByText('O‘tkazildi')).toBeTruthy();
    expect(screen.getByText('Tovar jo‘natish').parent?.props.accessibilityState?.disabled).not.toBe(true);
  });

  test('without another shop the button waits and says why', async () => {
    mockTargets = [];
    const screen = await show(<TransfersScreen />);
    expect(await screen.findByText(/Boshqa filial yo‘q\. Tovar faqat sizning boshqa faol do‘koningizga o‘tadi/)).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText('Tovar jo‘natish').props.accessibilityState?.disabled).toBe(true));
  });

  test('the only branch is chosen by itself and the category is matched unless asked', async () => {
    const saved = jest.fn();
    const screen = await show(<InventoryOperationSheet kind="dispatch" source={{ id: 7, product_variant: 11, product_name: 'Guruch', variant_name: 'Standart' }} onClose={jest.fn()} onSaved={saved} />);
    await waitFor(() => expect(screen.getByLabelText('Qaysi filialga: Chilonzor').props.accessibilityState?.checked).toBe(true));
    expect(screen.getByText('Tovar: Guruch')).toBeTruthy();
    expect(screen.getByText('Filialdagi kategoriya: avtomatik')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Miqdor'), '2');
    await waitFor(() => expect(screen.getByText('Jo‘natish').parent?.props.accessibilityState?.disabled).not.toBe(true));
    jest.mocked(request).mockImplementation((async (path: string, options?: any) => options?.method === 'POST'
      ? { id: 40, kind: 'internal', status: 'delivered_owner', source_tenant: 1, destination_tenant: 2, request_key: options.body.request_key, created_by: 5, items: [{ id: 9, source_variant: 11, quantity_sent: '2.000', quantity_received: '2.000' }] }
      : answer(path)) as any);
    await fireEvent.press(screen.getByText('Jo‘natish'));
    await waitFor(() => expect(jest.mocked(request).mock.calls.some(([path, value]: any[]) => path === '/inventory/transfers/' && value?.method === 'POST')).toBe(true));
    const post = jest.mocked(request).mock.calls.find(([path, value]: any[]) => path === '/inventory/transfers/' && value?.method === 'POST') as any[];
    expect(post[1].body).toMatchObject({ destination_tenant_id: 2, items: [{ source_variant_id: 11, quantity: '2.000', destination_category_id: null }] });
    await waitFor(() => expect(saved).toHaveBeenCalledWith('Tovar «Chilonzor» filialiga o‘tdi.'));
  });
});

describe('transfer helpers', () => {
  test('only the owner of both shops gets the goods at once', () => {
    expect(arrivesAtOnce(mockUser as any, mockTenant, 2)).toBe(true);
    expect(arrivesAtOnce({ ...mockUser, role: 'staff' } as any, mockTenant, 2)).toBe(false);
    expect(arrivesAtOnce({ ...mockUser, tenants: [mockTenant] } as any, mockTenant, 2)).toBe(false);
  });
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
});
