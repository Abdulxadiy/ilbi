import { isIsoDate } from '../../domain/date';
import { positiveId } from '../reports/model';
import type { SelectedCustomer } from '../cart/CartContext';
export function customerSelection(value: any): SelectedCustomer {
  if (!value || typeof value.name !== 'string' || value.debt_due_date && !isIsoDate(value.debt_due_date)) throw Error('Mijoz ma’lumotlari tasdiqlanmadi.');
  return { id: positiveId(value.id), name: value.name, phoneNumber: String(value.phone_number || ''), ...(value.phone_number_2 ? { phoneNumber2: String(value.phone_number_2) } : {}), ...(value.target_tenant !== undefined ? { targetTenantId: value.target_tenant === null ? null : positiveId(value.target_tenant), targetTenantName: String(value.target_tenant_name || '') } : {}), ...(value.debt_due_date !== undefined ? { debtDueDate: value.debt_due_date || null } : {}), ...(value.debt_balance_uzs !== undefined ? { debtBalanceUzs: String(value.debt_balance_uzs ?? '0') } : {}), ...(Number(value.debt_balance_usd) > 0 ? { debtBalanceUsd: String(value.debt_balance_usd) } : {}), ...(value.debt_limit_uzs !== undefined ? { debtLimitUzs: value.debt_limit_uzs === null ? null : String(value.debt_limit_uzs) } : {}) };
}
