import { newDraft, validateCartDraft } from '../src/features/cart/drafts';
const item = { variantId: 1, productId: 2, productName: 'Sut', unit: 'kg', quantity: 0.125, unitPrice: 11.5, defaultPrice: 12 };
describe('Persisted draft schema', () => {
  test('a valid fractional draft retains exact prices and ownership', () => expect(validateCartDraft(newDraft(1, 2, [item]), 1, 2).items).toEqual([item]));
  test.each([
    { quantity: -1 }, { quantity: '2' }, { unitPrice: NaN }, { variantId: 0 }, { productId: undefined }, { quantity: Infinity },
  ])('rejects invalid persisted item %j', patch => expect(() => validateCartDraft(newDraft(1, 2, [{ ...item, ...patch } as any]), 1, 2)).toThrow());
  test('a customer being saved with the sale is kept with the draft, a damaged one is refused', () => {
    const newCustomer = { first_name: 'Sardor', last_name: '', phone_number: '+998', phone_number_2: '' };
    const draft = newDraft(1, 2, [item], null, { payment: { method: 'cash', cashReceived: '', dueDate: '', newCustomer } });
    expect(validateCartDraft(JSON.parse(JSON.stringify(draft)), 1, 2).payment.newCustomer).toEqual(newCustomer);
    expect(() => validateCartDraft({ ...draft, payment: { ...draft.payment, newCustomer: { first_name: 1 } } }, 1, 2)).toThrow();
  });
  test('another store cannot restore a valid draft', () => expect(() => validateCartDraft(newDraft(1, 2, [item]), 1, 3)).toThrow());
  test('unknown versions are quarantined rather than guessed', () => expect(() => validateCartDraft({ ...newDraft(1, 2, [item]), version: 99 }, 1, 2)).toThrow());
});
