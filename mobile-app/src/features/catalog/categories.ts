import { formError, type FieldErrors } from '../../api/validation';
export interface Category {
  id: number; name: string; parent: number | null; currency: 'UZS' | 'USD'; is_active: boolean;
  /** «Eng kam qoldiq» (platform v2.2.5): null when the category has none; older servers leave it out. */
  min_quantity?: string | null;
}
const amount = (value: string) => value.trim().replace(',', '.');
export function parseCategory(value: any): Category {
  if (!value || !Number.isInteger(value.id) || value.id < 1 || typeof value.name !== 'string' || !['UZS', 'USD'].includes(value.currency) || (value.parent !== null && (!Number.isInteger(value.parent) || value.parent < 1)) || typeof value.is_active !== 'boolean' || (value.min_quantity != null && !(Number(value.min_quantity) > 0))) throw Error('Kategoriya ma’lumotlari tasdiqlanmadi.');
  return value;
}
/** `minimum` is what the form holds and `savedMinimum` what the server had: only a change is sent, an emptied field as null. */
export function categoryPayload({ name, parent, currency, id, minimum = '', savedMinimum }: { name: string; parent: Category | null; currency: string; id?: number; minimum?: string; savedMinimum?: string | null }) {
  const errors: FieldErrors = {};
  if (!name.trim() || name.trim().length > 150) errors.name = 'Kategoriya nomi 1–150 belgidan iborat bo‘lsin.';
  if (!['UZS', 'USD'].includes(currency)) errors.currency = 'Valyutani tanlang.';
  if (parent && (parent.id === id || parent.parent !== null || !parent.is_active)) errors.parent_id = 'Faqat boshqa faol bosh kategoriyani tanlash mumkin.';
  const limit = amount(minimum);
  if (limit && !/^\d{1,11}(\.\d{1,3})?$/.test(limit)) errors.min_quantity = 'Eng kam qoldiqni son bilan yozing, masalan: 10.';
  if (Object.keys(errors).length) throw formError(errors, Object.values(errors).join(' '));
  return { name: name.trim(), parent_id: parent?.id || null, ...(id && !parent ? { clear_parent: true } : {}), currency: parent?.currency || currency, ...(limit !== (savedMinimum || '') ? { min_quantity: limit || null } : {}) };
}
