import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { request } from '../src/api/client';
import { ApiError } from '../src/api/errors';
import { fieldErrors } from '../src/api/validation';
import { canOpenModule } from '../src/features/auth/permissions';
import { teamPresets } from '../src/features/employees/presets';
import {
  countQuantity, differenceText, minusOne, parseCountLine, parseOpenStocktake, quantityText, sendCount,
} from '../src/features/stocktake/model';
import { StocktakeScreen } from '../src/features/stocktake/StocktakeScreen';
import { ThemeProvider } from '../src/theme/ThemeContext';

const mockTenant = { id: 7, name: 'A', is_owner: false, permissions: ['inventory.count_stock', 'catalog.view_product'] };
const mockUser = { id: 41, username: 'kassir', role: 'staff', terms_accepted: true, tenants: [mockTenant] };
jest.mock('../src/api/client', () => ({ request: jest.fn() }));
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: mockUser, activeTenant: mockTenant }) }));
jest.mock('expo-camera', () => {
  const React = jest.requireActual('react'), { View } = jest.requireActual('react-native');
  return { CameraView: (props: any) => React.createElement(View, { ...props, testID: 'scan-camera' }), useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn(), jest.fn()] };
});
jest.mock('expo-linking', () => ({ openSettings: jest.fn() }));

const plain = (text: string) => text.replace(/[  ]/g, ' ');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const open = { id: 2, number: 2, display_number: 'IN-00002', note: 'Yil yakuni', scope_label: 'Barcha tovarlar', lines_count: 1, completion_pending: false, created_by_name: 'Sessiya Sinov', created_at: '2026-12-05T09:00:00Z', updated_at: '2026-12-05T09:00:00Z' };
const line = (fields: Record<string, unknown> = {}) => ({
  id: 501, position: 1, product_variant: 61, product_name: 'Sut', variant_name: '1 l', sku: 'SKU-61', barcode: '00061', unit: 'dona', currency: 'UZS',
  category_name: 'Sut', quantity: '1.000', sale_price: '12000.00', note: '', counted_by: 41, counted_by_name: 'Kassir Sanovchi', counted_at: '2026-12-05T09:10:00Z', movement: null, ...fields,
});

describe('Stocktake counting on the phone', () => {
  beforeEach(() => jest.clearAllMocks());

  test('a counted quantity is zero or more, three decimals at most, whole for pieces', () => {
    expect(countQuantity('12')).toBe('12.000');
    expect(countQuantity(' 1 250 ')).toBe('1250.000');
    expect(countQuantity('0')).toBe('0.000');
    expect(countQuantity('0,375', 'kg')).toBe('0.375');
    expect(fieldErrors(captured(() => countQuantity('2,5'))).quantity).toMatch(/butun/);
    expect(fieldErrors(captured(() => countQuantity('-1'))).quantity).toMatch(/0 yoki musbat/);
    expect(fieldErrors(captured(() => countQuantity('1.2345', 'kg'))).quantity).toMatch(/3 kasr/);
    expect(fieldErrors(captured(() => countQuantity('100000000', 'kg'))).quantity).toMatch(/katta/);
    expect(plain(quantityText('1250.500', 'kg'))).toBe('1 250,5 kg');
    expect([differenceText('-2.000'), plain(differenceText('0.250')), differenceText('0.000')]).toEqual(['-2', '+0,25', '0']);
    expect([minusOne('4.000'), minusOne('0.500')]).toEqual(['3.000', '0.000']);
  });

  test('a blind line carries no system figures; a checked one does', () => {
    const blind = parseCountLine(line());
    expect(blind.expected_quantity).toBeUndefined();
    expect(parseCountLine(line({ expected_quantity: '10.000', difference: '-9.000' })).difference).toBe('-9.000');
    expect(() => parseCountLine(line({ quantity: 'abc' }))).toThrow(/miqdor/);
    expect(() => parseOpenStocktake({ ...open, id: 0 })).toThrow();
  });

  test('a count whose answer is lost is sent once more with the same key; a refusal is not', async () => {
    jest.mocked(request).mockRejectedValueOnce(new ApiError('Internet yoki server bilan aloqa uzildi.', 0, null, 0, 'NETWORK')).mockResolvedValueOnce(line());
    const result = await sendCount(2, { barcode: '00061', quantity: '1', mode: 'add' }, 0);
    expect(result.quantity).toBe('1.000');
    const [first, second] = jest.mocked(request).mock.calls;
    expect(first[0]).toBe('/inventory/documents/2/counts/');
    expect((first[1] as any).body.idempotency_key).toMatch(UUID);
    expect((second[1] as any).body).toEqual((first[1] as any).body);
    jest.mocked(request).mockReset().mockRejectedValueOnce(new ApiError('Inventarizatsiya yakunlanmoqda.', 400, { detail: 'Inventarizatsiya yakunlanmoqda.' }));
    await expect(sendCount(2, { barcode: '00061', quantity: '1', mode: 'add' }, 0)).rejects.toThrow(/yakunlanmoqda/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  test('cashier presets may count; the screen opens for counting or adjusting rights only', () => {
    expect(teamPresets.find(preset => preset.name === 'Kassir')?.codes).toContain('inventory.count_stock');
    expect(teamPresets.find(preset => preset.name === 'Kassir')?.codes).not.toContain('inventory.adjust_stock');
    const tenant = (permissions: string[]) => ({ ...mockTenant, permissions });
    const user = (permissions: string[]) => ({ ...mockUser, tenants: [tenant(permissions)] }) as any;
    expect(canOpenModule(user(['inventory.count_stock']), tenant(['inventory.count_stock']), 'Stocktake')).toBe(true);
    expect(canOpenModule(user(['inventory.adjust_stock']), tenant(['inventory.adjust_stock']), 'Stocktake')).toBe(true);
    expect(canOpenModule(user(['sales.add_sale']), tenant(['sales.add_sale']), 'Stocktake')).toBe(false);
  });

  test('warehouse presets and the manager may set minimum stock; cashiers and the accountant may not', () => {
    for (const preset of teamPresets) {
      expect([preset.name, preset.codes.includes('inventory.manage_stock_norms')])
        .toEqual([preset.name, ['Omborchi', 'Bosh omborchi', 'Menejer'].includes(preset.name)]);
    }
  });

  test('a cashier joins an open count, scans, corrects and writes an exact number', async () => {
    let quantity = 0;
    jest.mocked(request).mockImplementation(async (path: string, options: any = {}) => {
      if (path.startsWith('/inventory/documents/open-stocktakes/')) return [open];
      if (path.startsWith('/inventory/documents/2/counts/?mine=true')) return { count: quantity ? 1 : 0, next: null, results: quantity ? [line({ quantity: `${quantity}.000` })] : [] };
      if (path === '/inventory/documents/2/counts/' && options.method === 'POST') {
        const body = options.body;
        if (body.barcode === '99999') throw new ApiError('Bu shtrix-kod bo‘yicha tovar topilmadi.', 404, { detail: 'Bu shtrix-kod bo‘yicha tovar topilmadi.', code: 'barcode_not_found' });
        quantity = body.mode === 'add' ? quantity + Number(body.quantity) : Number(body.quantity);
        return line({ quantity: `${quantity}.000` });
      }
      throw Error('Unexpected ' + path);
    });
    const screen = await render(<ThemeProvider><StocktakeScreen /></ThemeProvider>);
    expect(await screen.findByText('IN-00002')).toBeTruthy();
    expect(screen.getByText('1 ta tovar sanaldi · Yil yakuni')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('IN-00002: sanashni boshlash'));
    expect(await screen.findByText('Inventarizatsiya IN-00002')).toBeTruthy();
    expect(await screen.findByText('Siz hali hech narsa sanamadingiz.')).toBeTruthy();

    // A hand scanner types the code and presses Enter.
    const codeInput = screen.getByLabelText('Shtrix-kod (qo‘l skaneri yoki klaviatura)');
    await fireEvent.changeText(codeInput, '00061');
    await fireEvent(codeInput, 'submitEditing');
    expect(await screen.findByText('Sut / 1 l: 1 dona sanaldi.')).toBeTruthy();
    const posts = () => jest.mocked(request).mock.calls.filter(([, options]: any[]) => options?.method === 'POST').map(([, options]: any[]) => options.body);
    expect(posts()[0]).toEqual({ barcode: '00061', quantity: '1', mode: 'add', idempotency_key: expect.stringMatching(UUID) });
    expect(screen.getByLabelText('Shtrix-kod (qo‘l skaneri yoki klaviatura)').props.value).toBe('');

    await fireEvent.press(screen.getByText('+1'));
    expect(await screen.findByText('Sut / 1 l: 2 dona sanaldi.')).toBeTruthy();
    expect(posts()[1]).toMatchObject({ product_variant_id: 61, quantity: '1', mode: 'add' });
    await fireEvent.press(screen.getByText('−1'));
    expect(await screen.findByText('Sut / 1 l: 1 dona sanaldi.')).toBeTruthy();
    expect(posts()[2]).toMatchObject({ product_variant_id: 61, quantity: '1.000', mode: 'set' });

    // Half a piece is refused before anything is sent; a whole number replaces the count.
    await fireEvent.changeText(screen.getByLabelText('Aniq soni'), '2,5');
    await fireEvent.press(screen.getByText('Sonini yozish'));
    expect(await screen.findByText('“Dona” tovar soni butun bo‘lishi kerak.')).toBeTruthy();
    expect(posts()).toHaveLength(3);
    await fireEvent.changeText(screen.getByLabelText('Aniq soni'), '7');
    await fireEvent.press(screen.getByText('Sonini yozish'));
    expect(await screen.findByText('Sut / 1 l: 7 dona sanaldi.')).toBeTruthy();
    expect(posts()[3]).toMatchObject({ product_variant_id: 61, quantity: '7.000', mode: 'set' });

    // An unknown code says so and counts nothing.
    await fireEvent.changeText(screen.getByLabelText('Shtrix-kod (qo‘l skaneri yoki klaviatura)'), '99999');
    await fireEvent.press(screen.getByText('Kod bo‘yicha +1'));
    expect(await screen.findByText(/Bu shtrix-kod bo‘yicha tovar topilmadi: 99999/)).toBeTruthy();
    expect(quantity).toBe(7);
  });

  test('the camera stays open while counting and shows what each code did', async () => {
    jest.mocked(request).mockImplementation(async (path: string, options: any = {}) => {
      if (path.startsWith('/inventory/documents/open-stocktakes/')) return [open];
      if (path.startsWith('/inventory/documents/2/counts/?mine=true')) return { count: 0, next: null, results: [] };
      if (options.method === 'POST') return line({ quantity: '3.000' });
      throw Error('Unexpected ' + path);
    });
    const screen = await render(<ThemeProvider><StocktakeScreen /></ThemeProvider>);
    await fireEvent.press(await screen.findByLabelText('IN-00002: sanashni boshlash'));
    await fireEvent.press(await screen.findByText('Kamera bilan sanash'));
    const camera = await screen.findByTestId('scan-camera');
    await act(async () => { camera.props.onBarcodeScanned({ data: '00061', type: 'ean13' }); });
    await waitFor(() => expect(screen.getAllByText('Sut / 1 l: 3 dona sanaldi.').length).toBeGreaterThan(0));
    expect(screen.getByTestId('scan-camera')).toBeTruthy();
    expect(screen.getByText('Sanashni to‘xtatish')).toBeTruthy();
  });

  test('a stocktake being completed takes no counts', async () => {
    jest.mocked(request).mockImplementation(async (path: string) => {
      if (path.startsWith('/inventory/documents/open-stocktakes/')) return [{ ...open, completion_pending: true }];
      return { count: 0, next: null, results: [] };
    });
    const screen = await render(<ThemeProvider><StocktakeScreen /></ThemeProvider>);
    expect(await screen.findByText('Yakunlanmoqda')).toBeTruthy();
    expect(screen.getByLabelText('IN-00002: sanashni boshlash').props.accessibilityState?.disabled).toBe(true);
  });
});

function captured(work: () => unknown) {
  try { work(); } catch (error) { return error; }
  throw Error('Expected a refusal');
}
