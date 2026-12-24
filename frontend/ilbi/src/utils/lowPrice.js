// The owner's rule: the cashier may sell at any price they type. A price below the shop's own is
// never refused, whatever the cashier's discount right or limit; the till only points it out.

/**
 * The shop price a line's price went under, as { name, price }, or null. `list` is the price the
 * line sells at in the current price mode; `wholesale` (Ulgurji 1) is named instead when the line
 * went under that one too, because it is the lower of the two.
 */
export function lowPrice(price, list, wholesale) {
  const typed = Number(price);
  const listPrice = Number(list?.price);
  if (!(typed > 0) || !(listPrice > 0) || typed >= listPrice) return null;
  const wholesalePrice = Number(wholesale?.price);
  if (wholesalePrice > 0 && wholesalePrice < listPrice && typed < wholesalePrice) {
    return { name: wholesale.name, price: wholesalePrice };
  }
  return { name: list.name, price: listPrice };
}
