/** The owner's deputy (o‘rinbosar) in a shop: a staff member who acts with every right the
 * owner has, in the owner's name. The server is the judge; this only decides what the page shows. */
export function deputyOf(tenant) {
  return tenant?.is_deputy === true ? { ownerName: tenant.deputy_owner_name || 'Do‘kon egasi', since: tenant.deputy_since || null } : null;
}
