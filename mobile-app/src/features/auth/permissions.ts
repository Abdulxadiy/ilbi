import type { UserProfile, UserTenant } from './AuthContext';
export const ownerOnly = new Set(['employees.hire_employee', 'employees.fire_employee', 'employees.change_employee_permissions', 'sales.correct_debt_payment']);
/** The owner of this shop, or the owner's deputy (o‘rinbosar) here. Server checks remain authoritative. */
export function actsAsOwner(user: UserProfile | null, tenant: UserTenant | null): boolean {
  if (!user || user.terms_accepted !== true || !tenant) return false;
  const member = user.tenants.find(item => item.id === tenant.id);
  return Boolean(member && (user.role === 'owner' && member.is_owner || user.role === 'staff' && member.is_deputy === true));
}
/** Match the active membership; never union permissions across stores. Server checks remain authoritative. */
export function hasPermission(user: UserProfile | null, tenant: UserTenant | null, permission: string): boolean {
  if (!user || user.terms_accepted !== true || user.role === 'platform_admin' || !tenant) return false;
  const member = user.tenants.find(item => item.id === tenant.id);
  if (!member) return false;
  if (member.is_owner || actsAsOwner(user, member)) return true;
  return !ownerOnly.has(permission) && member.permissions.includes(permission);
}
export const modulePermissions: Record<string, string | string[]> = {
  Product: 'catalog.view_product', NewProduct: 'catalog.add_product', Categories: 'catalog.view_category', Tovar: 'catalog.view_product', Savdo: 'sales.add_sale', Checkout: 'sales.add_sale',
  Qarz: ['sales.manage_counterparty', 'sales.record_debt_payment'], Customers: ['sales.manage_counterparty', 'sales.record_debt_payment'], Customer: ['sales.manage_counterparty', 'sales.record_debt_payment'],
  CustomerImport: 'sales.manage_counterparty',
  Documents: 'sales.view_sale', ReceiptView: 'sales.view_sale', ShareSheet: 'sales.view_sale', PdfExport: 'sales.view_sale', InvoiceA4: 'sales.view_sale',
  SalesHistory: 'sales.view_sale',
  Cashbox: 'cashbox.view_cashbox',
  B2B: 'sales.manage_b2b',
  StoreSettings: 'tenants.manage_settings',
  Inventory: 'inventory.view_stock', Reports: ['analytics.view_dashboard', 'cashbox.view_cashbox'],
  // Counting a stocktake; whoever may adjust stock may count too.
  Stocktake: ['inventory.count_stock', 'inventory.adjust_stock'],
};
export function canOpenModule(user: UserProfile | null, tenant: UserTenant | null, module: string) {
  if (module === 'Employees') return Boolean(user?.terms_accepted && (user.role === 'platform_admin' || actsAsOwner(user, tenant)));
  if (['Profile', 'Notifications'].includes(module)) return Boolean(user?.terms_accepted && (user.role === 'platform_admin' || tenant && user.tenants.some(row => row.id === tenant.id)));
  if (module === 'History') return actsAsOwner(user, tenant);
  if (module === 'Admin') return user?.role === 'platform_admin';
  if (user?.role === 'platform_admin') return ['Settings', 'Stores', 'Support', 'Downloads'].includes(module);
  const required = modulePermissions[module];
  return !required || (Array.isArray(required) ? required.some(value => hasPermission(user, tenant, value)) : hasPermission(user, tenant, required));
}
