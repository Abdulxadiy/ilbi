import { debtLimitRefusal, debtLimitState, formatUzs, refusalRows } from '../src/features/checkout/debtLimit';
import { customerSelection } from '../src/features/customers/selection';
import { ApiError } from '../src/api/errors';

const plain = (text: string) => text.replace(/[  ]/g, ' ');

describe('customer credit limit (F-30)', () => {
  test('the customer list brings the limit and the UZS debt to the checkout', () => {
    expect(customerSelection({ id: 9, name: 'Aziz', phone_number: '', debt_balance_uzs: '60000.00', debt_limit_uzs: '100000.00' }))
      .toEqual(expect.objectContaining({ debtBalanceUzs: '60000.00', debtLimitUzs: '100000.00' }));
    expect(customerSelection({ id: 9, name: 'Aziz', debt_balance_uzs: '0.00', debt_limit_uzs: null }).debtLimitUzs).toBeNull();
    // A dollar debt comes along too, only when there is one.
    expect(customerSelection({ id: 9, name: 'Aziz', debt_balance_uzs: '0.00', debt_balance_usd: '25.50' }).debtBalanceUsd).toBe('25.50');
    expect(customerSelection({ id: 9, name: 'Aziz', debt_balance_uzs: '5.00', debt_balance_usd: '0.00' })).not.toHaveProperty('debtBalanceUsd');
    // An older server without limits: nothing is invented.
    expect(customerSelection({ id: 9, name: 'Aziz' })).not.toHaveProperty('debtLimitUzs');
  });

  test('no limit shows nothing; a zero limit is a limit; a prepayment adds room', () => {
    expect(debtLimitState(null, 100)).toBeNull();
    expect(debtLimitState({ id: 1, name: 'A', phoneNumber: '', debtLimitUzs: null }, 100)).toBeNull();
    expect(debtLimitState({ id: 1, name: 'A', phoneNumber: '' }, 100)).toBeNull();
    expect(debtLimitState({ id: 1, name: 'A', phoneNumber: '', debtLimitUzs: '0.00', debtBalanceUzs: '0.00' }, 1000))
      .toEqual({ limit: 0, debt: 0, available: 0, after: 1000, over: 1000 });
    expect(debtLimitState({ id: 1, name: 'A', phoneNumber: '', debtLimitUzs: '0', debtBalanceUzs: '-30000' }, 30000))
      .toEqual({ limit: 0, debt: -30000, available: 30000, after: 0, over: 0 });
    expect(debtLimitState({ id: 1, name: 'A', phoneNumber: '', debtLimitUzs: '50000', debtBalanceUzs: '60000' }, 0)!.available).toBe(0);
  });

  test('only the server refusal with figures opens the limit panel', () => {
    const data = { detail: 'Limit', code: 'debt_limit_exceeded', debt_limit: { limit_uzs: '100000.00', debt_uzs: '100000.00', available_uzs: '0.00', sale_uzs: '10000.00', debt_after_uzs: '110000.00', can_override: true } };
    expect(debtLimitRefusal(new ApiError('Limit', 400, data))).toEqual({ limit: 100000, debt: 100000, sale: 10000, after: 110000, over: 10000, canOverride: true, message: 'Limit' });
    expect(debtLimitRefusal(new ApiError('Limit', 400, { ...data, debt_limit: { ...data.debt_limit, can_override: 'yes' } }))!.canOverride).toBe(false);
    expect(debtLimitRefusal(new ApiError('Limit', 409, data))).toBeNull();
    expect(debtLimitRefusal(new ApiError('Omborda yetarli qoldiq yo‘q', 400, { detail: 'x' }))).toBeNull();
    expect(debtLimitRefusal(Error('offline'))).toBeNull();
    expect(debtLimitRefusal(undefined)).toBeNull();
  });

  test('the panel rows read limit, debt, sale, after and over', () => {
    const refusal = debtLimitRefusal(new ApiError('Limit', 400, { code: 'debt_limit_exceeded', debt_limit: { limit_uzs: '100000.00', debt_uzs: '100000.00', sale_uzs: '10000.00', debt_after_uzs: '110000.00', can_override: false } }))!;
    expect(refusalRows(refusal).map(([name, value]) => [name, plain(value)])).toEqual([
      ['Nasiya limiti', '100 000 so‘m'], ['Hozirgi qarz', '100 000 so‘m'], ['Bu savdo', '10 000 so‘m'],
      ['Savdodan keyin', '110 000 so‘m'], ['Limitdan oshadi', '10 000 so‘m'],
    ]);
    expect(plain(formatUzs('1234567.5'))).toBe('1 234 567,5 so‘m');
  });
});
