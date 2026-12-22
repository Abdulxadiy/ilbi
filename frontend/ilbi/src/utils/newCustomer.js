// The customer a cashier saves while selling: name, surname and two optional numbers.
import { cleanPhoneUz, extractNationalDigits, isValidPhoneUz } from './phoneFormat.js';

export const EMPTY_CUSTOMER = { first_name: '', last_name: '', phone_number: '', phone_number_2: '' };

const words = (value) => String(value || '').trim().replace(/\s+/g, ' ');

export const newCustomerName = (draft) => [words(draft?.first_name), words(draft?.last_name)].filter(Boolean).join(' ');

/** What the sale sends as `new_customer`: only what was typed. Null when nobody is being saved. */
export function newCustomerPayload(draft) {
  if (!draft) return null;
  const payload = { first_name: words(draft.first_name) };
  if (words(draft.last_name)) payload.last_name = words(draft.last_name);
  for (const field of ['phone_number', 'phone_number_2']) {
    if (extractNationalDigits(draft[field])) payload[field] = cleanPhoneUz(draft[field]);
  }
  return payload;
}

/** Why the sale cannot save this customer yet, or null. */
export function newCustomerProblem(draft) {
  if (!draft) return null;
  if (!words(draft.first_name)) return 'Mijoz ismini kiriting yoki «Saqlamaslik»ni bosing.';
  const incomplete = ['phone_number', 'phone_number_2']
    .some((field) => extractNationalDigits(draft[field]) && !isValidPhoneUz(draft[field]));
  return incomplete ? 'Mijozning telefon raqamini to‘liq kiriting yoki bo‘sh qoldiring.' : null;
}

/** The number that says who the customer is: the first one, or the second when it is alone. */
export function customerLookupPhone(draft) {
  const phone = extractNationalDigits(draft?.phone_number) ? draft.phone_number : draft?.phone_number_2;
  return isValidPhoneUz(phone) ? extractNationalDigits(phone) : '';
}

/** The base's customer with this number, main numbers first, as the server looks them up. */
export function knownCustomer(rows, national) {
  if (!national) return null;
  const has = (field) => rows.find((row) => String(row[field] || '').replace(/\D/g, '').slice(-9) === national);
  return has('phone_number') || has('phone_number_2') || null;
}

export const customerPhones = (row) => [row?.phone_number, row?.phone_number_2].filter(Boolean).join(', ');
