import { cartCurrency, currencySign, mixedCurrencyProblem } from '../src/features/cart/currency';
import { acceptedRetailSale } from '../src/features/checkout/saleResponse';
import { mixedPaymentPlan } from '../src/features/checkout/mixedPayment';

describe('dollar goods on the phone till', () => {
  it('sells a cart in one currency: dollar goods make a dollar receipt', () => {
    expect(cartCurrency([])).toBe('UZS');
    expect(cartCurrency([{ currency: 'USD' }])).toBe('USD');
    expect(currencySign('USD')).toBe('$');
    expect(mixedCurrencyProblem([], 'USD')).toBeNull();
    expect(mixedCurrencyProblem([{ currency: 'USD' }], 'USD')).toBeNull();
    expect(mixedCurrencyProblem([{ currency: 'UZS' }], 'USD')).toMatch('alohida chekda');
    expect(mixedCurrencyProblem([{ currency: 'USD' }], 'UZS')).toMatch('keyingi chekda');
  });

  it('accepts the one receipt only in the cart currency', () => {
    expect(acceptedRetailSale([{ id: 7, currency: 'USD', total_amount: '12.50' }], 'USD').id).toBe(7);
    expect(() => acceptedRetailSale([{ id: 7, currency: 'USD', total_amount: '12.50' }])).toThrow();
    expect(() => acceptedRetailSale([{ id: 7, currency: 'UZS', total_amount: '1000' }], 'USD')).toThrow();
  });

  it('counts mixed payment parts in dollars', () => {
    expect(mixedPaymentPlan({ cash: '10', card: '' }, 12.5, 0, '$').problem).toBe('Yana 2.50 $ taqsimlanishi kerak.');
  });
});
