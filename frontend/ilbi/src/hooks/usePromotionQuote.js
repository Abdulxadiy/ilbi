import { useCallback, useEffect, useRef, useState } from 'react';
import { salesApi } from '../api/client';
import { EMPTY_QUOTE } from '../utils/promotions.js';

const DELAY_MS = 250;

/**
 * What the cart gets from the shop's running promotions (F-11), asked again a moment after
 * the cart settles. `cartKey` is promotions.cartQuery(lines); an empty key, or `enabled`
 * off (no promotion runs, a partner or B2B sale), gives the empty quote without asking.
 *
 * Returns { quote, shown, ready, failed, refresh, accept }:
 *  - quote: the answer for this exact cart, or the empty quote while it is not known yet;
 *  - shown: what the till shows meanwhile: the last answer, so the total does not jump
 *    back and forth while the cashier scans;
 *  - ready: the quote belongs to this cart (checkout waits for it);
 *  - refresh(): asks now and resolves with the fresh quote (or null when it could not ask);
 *  - accept(quote): takes the quote the server sent with a 409 "promotions_changed".
 */
export function usePromotionQuote(cartKey, enabled, tenantId) {
  const [state, setState] = useState({ key: null, tenantId: null, quote: EMPTY_QUOTE, failed: false });
  // What the handlers below read: the cart as it is when they run, not when they were made.
  const latest = useRef({ cartKey, enabled, tenantId });
  useEffect(() => { latest.current = { cartKey, enabled, tenantId }; }, [cartKey, enabled, tenantId]);
  const active = Boolean(enabled && cartKey);

  const ask = useCallback(async (key, signal) => {
    try {
      const quote = await salesApi.quotePromotions(key, { signal });
      if (signal?.aborted) return null;
      setState({ key, tenantId: latest.current.tenantId, quote, failed: false });
      return quote;
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') return null;
      // The till goes on without promotions; the server still checks the sale.
      setState({ key, tenantId: latest.current.tenantId, quote: EMPTY_QUOTE, failed: true });
      return null;
    }
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => { ask(cartKey, controller.signal); }, DELAY_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, ask, cartKey, tenantId]);

  const refresh = useCallback(async () => {
    const { cartKey: key, enabled: on } = latest.current;
    if (!on || !key) return EMPTY_QUOTE;
    return ask(key);
  }, [ask]);

  const accept = useCallback((quote) => {
    setState({ key: latest.current.cartKey, tenantId: latest.current.tenantId, quote: quote || EMPTY_QUOTE, failed: false });
  }, []);

  const sameShop = active && String(state.tenantId) === String(tenantId);
  const current = sameShop && state.key === cartKey;
  return {
    quote: current ? state.quote : EMPTY_QUOTE,
    shown: sameShop ? state.quote : EMPTY_QUOTE,
    ready: !active || current,
    failed: current && state.failed,
    refresh,
    accept,
  };
}
