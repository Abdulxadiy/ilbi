// “Dona” goods are counted in whole pieces; kg, litr and metr may be fractional.
export const countsPieces = (unit) => !unit || unit === 'dona';

// The quantity a cart line settles on when the cashier leaves its field: positive,
// whole for “dona”, and no more than the stock holds (whole pieces of it for “dona”).
export function settleCartQuantity(quantity, unit, available) {
  const pieces = countsPieces(unit);
  let settled = Number(quantity) || 0;
  if (pieces) settled = Math.round(settled);
  if (settled <= 0) settled = 1;
  const stock = Number(available) || 0;
  const limit = pieces ? Math.floor(stock) : stock;
  const capped = limit > 0 && settled > limit;
  return { quantity: capped ? limit : settled, capped };
}
