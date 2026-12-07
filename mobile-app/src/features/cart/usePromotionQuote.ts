import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { request } from '../../api/client';
import { getServerScope } from '../../api/environment';
import { useAuth } from '../auth/AuthContext';
import { EMPTY_QUOTE, cartQuery, parsePromotionQuote, type PromotionQuote } from './promotions';

const DELAY_MS = 250;

/**
 * What the cart gets from the shop's running promotions (F-11), asked a moment after the cart
 * settles. Nothing is asked while `enabled` is off (no promotion runs, or a partner or B2B sale)
 * or the cart is empty, and an answer is kept only for the shop and server it was asked of.
 *
 * Returns { quote, shown, ready, failed, refresh, accept }:
 *  - quote: the answer for this exact cart, or the empty quote while it is not known yet;
 *  - shown: what the till shows meanwhile — the last answer, so the total does not jump about
 *    while the cashier scans;
 *  - ready: the quote belongs to this cart (the checkout waits for it);
 *  - refresh(): asks now and resolves with the fresh quote (the empty one when it cannot ask);
 *  - accept(quote): takes the quote the server sent with a 409 "promotions_changed".
 */
export function usePromotionQuote(
  items: { variantId: number; quantity: number | string; unitPrice: number | string }[],
  enabled: boolean,
) {
  const { user, activeTenant } = useAuth();
  const cart = cartQuery(items);
  const scope = [getServerScope(), user?.id ?? '', activeTenant?.id ?? ''].join('|');
  const key = `${scope}|${cart}`;
  const active = Boolean(enabled && cart);
  const [state, setState] = useState<{ key: string; quote: PromotionQuote; failed: boolean }>({ key: '', quote: EMPTY_QUOTE, failed: false });
  // What the handlers below read: the cart as it is when they run, not when they were made.
  const latest = useRef({ key, cart, active });
  useLayoutEffect(() => { latest.current = { key, cart, active }; }, [cart, key, active]);

  const ask = useCallback(async (asked: string, cartText: string, signal?: AbortSignal) => {
    try {
      const raw = await request('/sales/pos-promotions/quote/?items=' + encodeURIComponent(cartText), { signal });
      if (signal?.aborted) return EMPTY_QUOTE;
      const quote = parsePromotionQuote(raw);
      setState({ key: asked, quote, failed: false });
      return quote;
    } catch {
      if (signal?.aborted) return EMPTY_QUOTE;
      // The till goes on without promotions; the server still works them out on the sale.
      setState({ key: asked, quote: EMPTY_QUOTE, failed: true });
      return EMPTY_QUOTE;
    }
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => { void ask(key, cart, controller.signal); }, DELAY_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, ask, cart, key]);

  const refresh = useCallback(async () => {
    const { key: asked, cart: cartText, active: on } = latest.current;
    if (!on) return EMPTY_QUOTE;
    return ask(asked, cartText);
  }, [ask]);
  const accept = useCallback((quote: PromotionQuote) => {
    setState({ key: latest.current.key, quote: quote || EMPTY_QUOTE, failed: false });
  }, []);

  const sameShop = active && state.key.startsWith(scope + '|');
  const current = sameShop && state.key === key;
  return {
    quote: current ? state.quote : EMPTY_QUOTE,
    shown: sameShop ? state.quote : EMPTY_QUOTE,
    ready: !active || current,
    failed: current && state.failed,
    refresh,
    accept,
  };
}
