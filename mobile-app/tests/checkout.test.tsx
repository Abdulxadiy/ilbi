import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import { CheckoutScreen } from '../src/features/checkout/CheckoutScreen';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { confirmFinancialIdentity, rejectFinancialIdentity, getFinancialIntent } from '../src/api/financialIdentity';
import { request } from '../src/api/client';

const mockClearCart = jest.fn(), mockSetCustomer = jest.fn();
const mockQuote = { totalAmount: 23000, subtotalAmount: 23000, taxAmount: 0, settings: { is_vat_payer: false, vat_rate: '12.00', price_includes_vat: true }, warnings: [] as string[], warningKey: '[]' };
jest.mock('../src/features/checkout/useRetailQuote', () => ({ useRetailQuote: () => ({ quote: mockQuote, error: '', loading: false, reload: async () => mockQuote }) }));
// No promotion runs in this shop (F-11), so the screen asks for no quote and sends none.
jest.mock('../src/features/cart/useDiscountPolicy', () => ({ useDiscountPolicy: () => ({ canDiscount: true, limit: null, promotionsRunning: 0 }) }));
let mockOwner = true;
let mockCustomer: any = null;
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: () => ({}), assertAuthScope: jest.fn() }));
jest.mock('../src/api/financialIdentity', () => ({ withFinancialIdentity: jest.fn(async (_operation, payload) => ({ ...payload, idempotency_key: 'stable-key' })), confirmFinancialIdentity: jest.fn(async () => {}), rejectFinancialIdentity: jest.fn(async () => {}), getFinancialIntent: jest.fn(async () => null) }));
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'owner', terms_accepted: true, tenants: [{ id: 2, is_owner: mockOwner, permissions: [] }] }, activeTenant: { id: 2, is_owner: mockOwner, permissions: [] } }) }));
jest.mock('../src/features/cart/CartContext', () => ({ useCart: () => { const [payment, set] = jest.requireActual('react').useState({ method: 'cash', cashReceived: '', dueDate: '' }); return ({
  ready: true, partner: false, cartId: 'cart-fixture', payment, setPayment: (patch: any) => set((old: any) => ({ ...old, ...patch })), flushDraft: async () => {},
  items: [{ variantId: 1, quantity: 2, unitPrice: 11500 }], customer: mockCustomer, setCustomer: mockSetCustomer,
  totalAmount: 23000, totalQuantity: 2, totalTypes: 1, clearCart: mockClearCart,
}); } }));
describe('Checkout confirmation boundary', () => {
  beforeEach(() => { jest.clearAllMocks(); mockOwner = true; mockCustomer = null; jest.mocked(confirmFinancialIdentity).mockResolvedValue(undefined); jest.mocked(rejectFinancialIdentity).mockResolvedValue(undefined); jest.mocked(getFinancialIntent).mockResolvedValue(null); });

  test('confirmed change uses the accepted server total, including decimals', async () => {
    jest.mocked(request).mockResolvedValueOnce([{ id: 55, total_amount: '24000.50', payment_type: 'cash' }]);
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '30000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(await screen.findByText(/5\s?999,5/)).toBeTruthy();
  });
  test('a rejection storage failure preserves the original server error', async () => {
    jest.mocked(request).mockRejectedValueOnce(Object.assign(Error('Insufficient stock'), { status: 400 }));
    jest.mocked(rejectFinancialIdentity).mockRejectedValueOnce(Error('Storage full'));
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '30000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(await screen.findByText(/Insufficient stock.*qurilmaga yozilmadi/)).toBeTruthy();
    expect(mockClearCart).not.toHaveBeenCalled(); expect(confirmFinancialIdentity).not.toHaveBeenCalled();
  });
  test('a confirmed sale remains confirmed when local journal save fails; retry only saves locally', async () => {
    jest.mocked(request).mockResolvedValueOnce([{ id: 55, total_amount: '23000', payment_type: 'cash' }]);
    jest.mocked(confirmFinancialIdentity).mockRejectedValueOnce(Error('Storage full'));
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '30000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(await screen.findByText('Savdo yakunlandi')).toBeTruthy();
    expect(screen.getByText(/Savdo serverda tasdiqlandi, qurilmaga yozish yakunlanmadi/)).toBeTruthy();
    expect(mockClearCart).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Tasdiqni qurilmaga qayta saqlash'));
    expect(request).toHaveBeenCalledTimes(1); expect(mockClearCart).toHaveBeenCalledTimes(1);
  });
  test('a restored confirmed cart reuses its saved result without another POST', async () => {
    jest.mocked(getFinancialIntent).mockResolvedValueOnce({ status: 'confirmed', result: { id: 55, total_amount: '23000', payment_type: 'cash' } } as any);
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '30000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(await screen.findByText('Savdo yakunlandi')).toBeTruthy(); expect(request).not.toHaveBeenCalled();
  });
  test('debt due date is chosen for this sale and sent in its payload', async () => {
    mockCustomer = { id: 9, name: 'Customer' };
    jest.mocked(request).mockResolvedValueOnce([{ id: 55, total_amount: '23000', payment_type: 'debt' }]);
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText('Nasiya'));
    await fireEvent.changeText(screen.getByLabelText('Qarzni qaytarish sanasi'), '2026-10-31');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(request).toHaveBeenCalledWith('/sales/', expect.objectContaining({ body: expect.objectContaining({ payment_type: 'debt', counterparty_id: 9, debt_due_date: '2026-10-31' }) }));
  });
  test('an invalid calendar date cannot be submitted as a debt deadline', async () => {
    mockCustomer = { id: 9, name: 'Customer' };
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText('Nasiya'));
    await fireEvent.changeText(screen.getByLabelText('Qarzni qaytarish sanasi'), '2026-02-30');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(request).not.toHaveBeenCalled(); expect(screen.getByText(/Qaytarish sanasini YYYY/)).toBeTruthy();
  });
  test('losing the active store permission prevents a financial request', async () => {
    mockOwner = false;
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '30000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(await screen.findByText('Bu amal uchun faol do‘konda vakolat berilmagan.')).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });
  test('a server error keeps the cart and shows the real failure', async () => {
    jest.mocked(request).mockRejectedValueOnce(Error('Server offline'));
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '30000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(await screen.findByText('Server offline')).toBeTruthy();
    expect(mockClearCart).not.toHaveBeenCalled();
    expect(screen.queryByText('Savdo yakunlandi')).toBeNull();
  });
  const limitRefusal = (canOverride: boolean) => Object.assign(Error('Customer uchun nasiya limiti 30 000 UZS.'), {
    status: 400,
    data: { detail: 'Customer uchun nasiya limiti 30 000 UZS.', code: 'debt_limit_exceeded', debt_limit: {
      limit_uzs: '30000.00', debt_uzs: '20000.00', available_uzs: '10000.00', sale_uzs: '23000.00', debt_after_uzs: '43000.00', can_override: canOverride,
    } },
  });
  test('the debt checkout shows the customer limit and warns before paying (F-30)', async () => {
    mockCustomer = { id: 9, name: 'Customer', debtBalanceUzs: '20000.00', debtLimitUzs: '30000.00' };
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    expect(screen.queryByTestId('checkout-debt-limit')).toBeNull();
    await fireEvent.press(screen.getByText('Nasiya'));
    expect(screen.getByText(/Nasiya limiti: 30\s000 so‘m · Yana berish mumkin: 10\s000 so‘m/)).toBeTruthy();
    expect(screen.getByText(/qarz 43\s000 so‘m bo‘ladi va limitdan 13\s000 so‘m oshadi/)).toBeTruthy();
    mockCustomer = { id: 9, name: 'Customer', debtBalanceUzs: '0', debtLimitUzs: null };
    await screen.rerender(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    expect(screen.queryByTestId('checkout-debt-limit')).toBeNull();
  });
  test('an owner confirms a credit sale past the limit and it is sent again with the flag (F-30)', async () => {
    mockCustomer = { id: 9, name: 'Customer', debtBalanceUzs: '20000.00', debtLimitUzs: '30000.00' };
    jest.mocked(request).mockRejectedValueOnce(limitRefusal(true)).mockResolvedValueOnce([{ id: 56, total_amount: '23000', payment_type: 'debt' }]);
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText('Nasiya'));
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(await screen.findByText('Nasiya limitidan oshadi')).toBeTruthy();
    expect(screen.getByText('Limitdan oshadi')).toBeTruthy();
    expect(screen.getAllByText(/13\s000 so‘m/).length).toBeGreaterThan(0);
    // The refused attempt is closed on the phone; the confirmation is a new request.
    expect(rejectFinancialIdentity).toHaveBeenCalledTimes(1);
    expect(jest.mocked(request).mock.calls[0][1]!.body).not.toHaveProperty('allow_over_limit');
    await fireEvent.press(screen.getByText('Baribir nasiyaga berish'));
    expect(await screen.findByText('Savdo yakunlandi')).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(2);
    expect(jest.mocked(request).mock.calls[1][1]!.body).toEqual(expect.objectContaining({ payment_type: 'debt', counterparty_id: 9, allow_over_limit: true }));
  });
  test('a cashier past the limit is told who can confirm and cannot send it again (F-30)', async () => {
    mockCustomer = { id: 9, name: 'Customer', debtBalanceUzs: '20000.00', debtLimitUzs: '30000.00' };
    jest.mocked(request).mockRejectedValueOnce(limitRefusal(false));
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText('Nasiya'));
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(await screen.findByText('Nasiya limiti yetmaydi')).toBeTruthy();
    expect(screen.getByText(/faqat qarz limitiga ruxsati bor xodim/)).toBeTruthy();
    expect(screen.queryByText('Baribir nasiyaga berish')).toBeNull();
    await fireEvent.press(screen.getByText('Tushunarli'));
    expect(screen.queryByTestId('checkout-over-limit')).toBeNull();
    expect(request).toHaveBeenCalledTimes(1); expect(mockClearCart).not.toHaveBeenCalled();
  });
  test('only a server-confirmed sale clears the cart', async () => {
    jest.mocked(request).mockResolvedValueOnce([{ id: 55, total_amount: 23000, payment_type: 'cash' }]);
    const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '30000');
    await fireEvent.press(screen.getByText('Savdoni yakunlash'));
    expect(await screen.findByText('Savdo yakunlandi')).toBeTruthy();
    expect(mockClearCart).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/7\s?000/)).toBeTruthy();
  });

  describe('«Mijozni bazaga saqlaysizmi?»', () => {
    const complete = async (screen: any) => { await fireEvent.changeText(screen.getByLabelText('Mijoz berdi'), '30000'); await fireEvent.press(screen.getByText('Savdoni yakunlash')); };
    const body = () => jest.mocked(request).mock.calls.find(([path]) => path === '/sales/')?.[1]?.body as any;

    test('left unanswered, a sale goes out as before; a chosen customer leaves nothing to ask', async () => {
      jest.mocked(request).mockResolvedValueOnce([{ id: 55, total_amount: '23000', payment_type: 'cash' }]);
      const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
      expect(screen.getByText('Mijozni bazaga saqlaysizmi?')).toBeTruthy();
      await complete(screen);
      expect(await screen.findByText('Savdo yakunlandi')).toBeTruthy();
      expect(body()).not.toHaveProperty('new_customer');
      expect(screen.queryByTestId('confirmed-saved-customer')).toBeNull();
      mockCustomer = { id: 9, name: 'Customer' };
      const chosen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
      expect(chosen.queryByText('Mijozni bazaga saqlaysizmi?')).toBeNull();
    });
    test('a cash sale saves the name, surname and two numbers; only the name is a must', async () => {
      const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
      await fireEvent.press(screen.getByText('Ha, saqlash'));
      await complete(screen);
      expect(screen.getByLabelText('Ism').props['aria-invalid']).toBe(true);
      expect(request).not.toHaveBeenCalled();
      await fireEvent.changeText(screen.getByLabelText('Ism'), ' Sardor ');
      await fireEvent.changeText(screen.getByLabelText('Ikkinchi telefon (ixtiyoriy)'), '12');
      await fireEvent.press(screen.getByText('Savdoni yakunlash'));
      expect(screen.getByText('Raqamni to‘liq kiriting yoki bo‘sh qoldiring.')).toBeTruthy();
      expect(request).not.toHaveBeenCalled();
      await fireEvent.changeText(screen.getByLabelText('Familiya'), 'Karimov');
      await fireEvent.changeText(screen.getByLabelText('Telefon (ixtiyoriy)'), '+998 90 123 45 67');
      await fireEvent.changeText(screen.getByLabelText('Ikkinchi telefon (ixtiyoriy)'), '');
      jest.mocked(request).mockImplementation(async path => path === '/sales/' ? [{ id: 55, total_amount: '23000', payment_type: 'cash', counterparty_name: 'Sardor Karimov' }] : { results: [], count: 0, next: null });
      await fireEvent.press(screen.getByText('Savdoni yakunlash'));
      expect(await screen.findByText('Mijoz bazaga saqlandi')).toBeTruthy();
      expect(body()).toMatchObject({ counterparty_id: null, new_customer: { first_name: 'Sardor', last_name: 'Karimov', phone_number: '+998 90 123 45 67' } });
      expect(body().new_customer).not.toHaveProperty('phone_number_2');
    });
    test('a credit sale may go to the customer typed in; «Saqlamaslik» puts the question back', async () => {
      const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
      await fireEvent.press(screen.getByText('Nasiya'));
      await fireEvent.press(screen.getByText('Savdoni yakunlash'));
      expect(await screen.findByText('Nasiya savdo uchun mijozni tanlang yoki bazaga saqlang.')).toBeTruthy();
      await fireEvent.press(screen.getByText('Ha, saqlash'));
      await fireEvent.press(screen.getByText('Saqlamaslik'));
      await fireEvent.press(screen.getByText('Ha, saqlash'));
      await fireEvent.changeText(screen.getByLabelText('Ism'), 'Sardor');
      jest.mocked(request).mockResolvedValueOnce([{ id: 55, total_amount: '23000', payment_type: 'debt', counterparty_name: 'Sardor' }]);
      await fireEvent.press(screen.getByText('Savdoni yakunlash'));
      expect(await screen.findByText('Mijoz bazaga saqlandi')).toBeTruthy();
      expect(body()).toMatchObject({ payment_type: 'debt', new_customer: { first_name: 'Sardor' } });
    });
    test('a number the base has offers its customer; an old server is reported', async () => {
      jest.mocked(request).mockImplementation(async path => path === '/sales/' ? [{ id: 55, total_amount: '23000', payment_type: 'cash' }]
        : { results: [{ id: 4, name: 'Boshqa', phone_number: '+998901234568' }, { id: 5, name: 'Vali', phone_number: '90 123 45 67', phone_number_2: '935556677' }], count: 2, next: null });
      const screen = await render(<ThemeProvider><CheckoutScreen /></ThemeProvider>);
      await fireEvent.press(screen.getByText('Ha, saqlash'));
      await fireEvent.changeText(screen.getByLabelText('Ism'), 'Vali');
      await fireEvent.changeText(screen.getByLabelText('Telefon (ixtiyoriy)'), '+998 (90) 123-45-67');
      expect(await screen.findByText(/Bu raqam bazada bor: Vali \(90 123 45 67, 935556677\)/)).toBeTruthy();
      await fireEvent.press(screen.getByText('Shu mijozni tanlash'));
      expect(mockSetCustomer).toHaveBeenCalledWith(expect.objectContaining({ id: 5, name: 'Vali', phoneNumber2: '935556677' }));
      await complete(screen);
      expect(await screen.findByText('Mijoz bazaga saqlanmadi: avval platformani yangilang.')).toBeTruthy();
    });
  });
});
