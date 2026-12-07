import { useCallback, useEffect, useRef, useState } from 'react';
import { salesApi } from '../api/client';
import { bonusState } from '../utils/bonus.js';

const DELAY_MS = 250;
const EMPTY = Object.freeze(bonusState(null));

/**
 * The selected customer's bonus card (F-10), asked again a moment after the cart settles:
 * the balance, the most of this receipt the points may cover and what the receipt earns.
 *
 * The balance lives in the cloud only, so an offline desktop register cannot ask; it then
 * shows no points, and a receipt paid with them is rung up live anyway. `enabled` is off
 * for a partner or B2B sale and for a user without "Bonus ball bilan to‘lash".
 *
 * Returns { card, ready, failed, refresh }: `card` is what the till shows, `ready` says it
 * belongs to this customer and this total, and `refresh()` asks now.
 */
export function useBonusCustomer(counterpartyId, total, enabled) {
  const [state, setState] = useState({ key: null, card: EMPTY, failed: false });
  const latest = useRef({ counterpartyId, total, enabled });
  useEffect(() => { latest.current = { counterpartyId, total, enabled }; }, [counterpartyId, total, enabled]);
  const active = Boolean(enabled && counterpartyId);
  const key = active ? `${counterpartyId}:${Number(total) || 0}` : null;

  const ask = useCallback(async (id, amount, signal) => {
    try {
      const answer = await salesApi.getBonusCustomer(id, { chek: String(Number(amount) || 0) }, { signal });
      if (signal?.aborted) return null;
      const card = bonusState(answer);
      setState({ key: `${id}:${Number(amount) || 0}`, card, failed: false });
      return card;
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') return null;
      // No points shown; the server still checks the sale.
      setState({ key: `${id}:${Number(amount) || 0}`, card: EMPTY, failed: true });
      return null;
    }
  }, []);

  useEffect(() => {
    // Nothing to clear when the card is not asked for: the key below never matches, so an
    // answer left from another customer is never shown.
    if (!active) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => { ask(counterpartyId, total, controller.signal); }, DELAY_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, ask, counterpartyId, total]);

  const refresh = useCallback(async () => {
    const { counterpartyId: id, total: amount, enabled: on } = latest.current;
    if (!on || !id) return EMPTY;
    return ask(id, amount);
  }, [ask]);

  const current = active && state.key === key;
  return {
    card: current ? state.card : EMPTY,
    ready: !active || current,
    failed: current && state.failed,
    refresh,
  };
}
