import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_CUSTOMER,
  customerLookupPhone,
  customerPhones,
  knownCustomer,
  newCustomerName,
  newCustomerPayload,
  newCustomerProblem,
} from '../src/utils/newCustomer.js';

const draft = (values) => ({ ...EMPTY_CUSTOMER, ...values });

test('the sale sends only what was typed about the customer', () => {
  assert.equal(newCustomerPayload(null), null);
  assert.deepEqual(newCustomerPayload(draft({ first_name: ' Ali ', phone_number: '+998 ' })), { first_name: 'Ali' });
  assert.deepEqual(
    newCustomerPayload(draft({ first_name: 'Ali', last_name: ' Vali  o‘g‘li ', phone_number: '+998901234567', phone_number_2: '93 111 22 33' })),
    { first_name: 'Ali', last_name: 'Vali o‘g‘li', phone_number: '+998901234567', phone_number_2: '+998931112233' },
  );
  assert.equal(newCustomerName(draft({ first_name: ' Ali', last_name: 'Valiyev ' })), 'Ali Valiyev');
});

test('only the first name is a must; a number is whole or left out', () => {
  assert.equal(newCustomerProblem(null), null);
  assert.equal(newCustomerProblem(draft({ first_name: 'Ali' })), null);
  assert.match(newCustomerProblem(draft({ last_name: 'Valiyev' })), /ismini/);
  assert.match(newCustomerProblem(draft({ first_name: 'Ali', phone_number_2: '+99890123' })), /telefon/);
});

test('a customer is recognised by the number they gave', () => {
  const rows = [
    { id: 1, phone_number: '+998935556677', phone_number_2: '+998 90 123 45 67' },
    { id: 2, phone_number: '+998 90 123 45 67' },
    { id: 3, phone_number: '' },
  ];
  assert.equal(customerLookupPhone(draft({ phone_number: '+99890123' })), '');
  assert.equal(customerLookupPhone(draft({ phone_number_2: '+998901234567' })), '901234567');
  assert.equal(knownCustomer(rows, '901234567').id, 2, 'a main number comes first');
  assert.equal(knownCustomer(rows.slice(0, 1), '901234567').id, 1);
  assert.equal(knownCustomer(rows, ''), null);
  assert.equal(knownCustomer(rows, '997777777'), null);
  assert.equal(customerPhones(rows[0]), '+998935556677, +998 90 123 45 67');
  assert.equal(customerPhones(rows[2]), '');
});
