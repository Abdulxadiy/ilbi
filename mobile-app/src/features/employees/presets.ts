/** Qualified server codes only. IDs are resolved from the current server choices. */
const cash = ['cashbox.manage_shift', 'cashbox.view_cashbox', 'cashbox.record_income', 'cashbox.record_expense'];
const catalog = ['catalog.view_product', 'catalog.view_category'];
const sales = ['sales.add_sale', 'sales.view_sale', 'sales.record_debt_payment'];
// Warehouse staff and the manager also set minimum stock and the reorder rule (stage 3, F-09).
const stock = ['inventory.view_stock', 'inventory.add_stock_intake', 'inventory.adjust_stock', 'inventory.transfer_stock', 'inventory.manage_stock_norms'];
export const teamPresets = [
  { name: 'Kassir', codes: [...cash, ...catalog, ...sales, 'inventory.count_stock'] },
  { name: 'Katta kassir', codes: [...cash, ...catalog, ...sales, 'sales.void_sale', 'sales.give_discount', 'sales.manage_counterparty', 'inventory.count_stock'] },
  { name: 'Omborchi', codes: [...stock, ...catalog, 'catalog.add_product', 'catalog.change_product'] },
  { name: 'Bosh omborchi', codes: [...stock, ...catalog, 'catalog.add_product', 'catalog.change_product', 'catalog.archive_product', 'catalog.view_cost_price', 'inventory.view_supplier', 'inventory.manage_suppliers', 'sales.manage_b2b'] },
  { name: 'Menejer', codes: [...cash, ...catalog, ...sales, ...stock, 'sales.void_sale', 'sales.give_discount', 'sales.manage_counterparty', 'sales.manage_debt_limit', 'catalog.add_product', 'catalog.change_product', 'catalog.add_category', 'inventory.view_supplier', 'inventory.manage_suppliers', 'analytics.view_dashboard', 'analytics.view_reports'] },
  { name: 'Buxgalter', codes: [...cash, ...catalog, 'sales.view_sale', 'sales.record_debt_payment', 'catalog.view_cost_price', 'inventory.view_supplier', 'inventory.pay_supplier', 'inventory.view_stock', 'analytics.view_dashboard', 'analytics.view_reports'] },
  { name: 'Operator', codes: [...catalog, ...sales, 'sales.manage_counterparty', 'sales.manage_b2b', 'inventory.view_stock'] },
];
