import type { FieldErrors } from '../../api/validation';

/** The customer a cashier saves with the sale (platform v2.2.4): only the first name is a must. */
export interface NewCustomerDraft { first_name: string; last_name: string; phone_number: string; phone_number_2: string }
export const emptyNewCustomer = (): NewCustomerDraft => ({ first_name: '', last_name: '', phone_number: '', phone_number_2: '' });
const FIELDS = ['first_name', 'last_name', 'phone_number', 'phone_number_2'] as const;
const PHONES = ['phone_number', 'phone_number_2'] as const;

export const isNewCustomerDraft = (value: any): value is NewCustomerDraft =>
  Boolean(value) && typeof value === 'object' && FIELDS.every(field => typeof value[field] === 'string');

const words = (value: string) => value.trim().replace(/\s+/g, ' ');
/** A number's digits; "+998" alone is an empty field. */
export const phoneDigits = (value: unknown) => {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits === '998' ? '' : digits;
};
/** The server keeps 7 to 15 digits. */
export const phoneComplete = (value: unknown) => { const length = phoneDigits(value).length; return length >= 7 && length <= 15; };

export const newCustomerName = (draft: NewCustomerDraft) => [words(draft.first_name), words(draft.last_name)].filter(Boolean).join(' ');

/** What the sale sends as `new_customer`: only what was typed. */
export function newCustomerPayload(draft: NewCustomerDraft): Record<string, string> {
  const payload: Record<string, string> = { first_name: words(draft.first_name) };
  if (words(draft.last_name)) payload.last_name = words(draft.last_name);
  for (const field of PHONES) if (phoneDigits(draft[field])) payload[field] = draft[field].trim();
  return payload;
}

/** The fields to correct before the sale, under the server's own field names. */
export function newCustomerErrors(draft: NewCustomerDraft): FieldErrors {
  const errors: FieldErrors = {};
  if (!words(draft.first_name)) errors['new_customer.first_name'] = 'Ismni kiriting yoki «Saqlamaslik»ni bosing.';
  for (const field of PHONES) {
    if (phoneDigits(draft[field]) && !phoneComplete(draft[field])) errors['new_customer.' + field] = 'Raqamni to‘liq kiriting yoki bo‘sh qoldiring.';
  }
  return errors;
}

/** The last nine digits that say who the customer is: the first number, or the second when it is alone. */
export function customerLookupPhone(draft: NewCustomerDraft): string {
  const phone = phoneDigits(draft.phone_number) || phoneDigits(draft.phone_number_2);
  return phone.length >= 9 ? phone.slice(-9) : '';
}

/** The base's customer with this number, main numbers first, as the server looks them up. */
export function knownCustomer<T extends { phoneNumber: string; phoneNumber2?: string }>(rows: T[], national: string): T | null {
  if (!national) return null;
  const has = (key: 'phoneNumber' | 'phoneNumber2') => rows.find(row => phoneDigits(row[key]).slice(-9) === national);
  return has('phoneNumber') || has('phoneNumber2') || null;
}
