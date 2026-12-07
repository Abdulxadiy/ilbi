import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { request } from '../../api/client';
import { getServerScope } from '../../api/environment';
import { useAuth } from '../auth/AuthContext';
import { EMPTY_CARD, parseBonusCard, type BonusCard } from './bonus';

const DELAY_MS = 250;

/**
 * The selected customer's bonus card (F-10), asked a moment after the receipt settles: the
 * balance, the most of this receipt the points may cover and what the receipt earns.
 *
 * Nothing is asked without a customer, or while `enabled` is off (no tier runs, a partner or B2B
 * sale, or no "Bonus ball bilan to‘lash" permission), and an answer is kept only for the shop and
 * server it was asked of.
 *
 * Returns { card, ready, failed, refresh }: `card` is what the till shows (the empty card until
 * the answer belongs to this customer and this total) and `refresh()` asks now.
 */
export function useBonusCustomer(counterpartyId: number | null | undefined, total: number, enabled: boolean) {
  const { user, activeTenant } = useAuth();
  const id = Number(counterpartyId) > 0 ? Number(counterpartyId) : null;
  const amount = Number.isFinite(Number(total)) ? Math.round(Number(total) * 100) / 100 : 0;
  const scope = [getServerScope(), user?.id ?? '', activeTenant?.id ?? ''].join('|');
  const key = `${scope}|${id ?? ''}:${amount}`;
  const active = Boolean(enabled && id);
  const [state, setState] = useState<{ key: string; card: BonusCard; failed: boolean }>({ key: '', card: EMPTY_CARD, failed: false });
  const latest = useRef({ key, id, amount, active });
  useLayoutEffect(() => { latest.current = { key, id, amount, active }; }, [key, id, amount, active]);

  const ask = useCallback(async (asked: string, customer: number, chek: number, signal?: AbortSignal) => {
    try {
      const raw = await request(`/sales/bonus/customer/${customer}/?chek=${encodeURIComponent(chek.toFixed(2))}`, { signal });
      if (signal?.aborted) return EMPTY_CARD;
      const card = parseBonusCard(raw);
      setState({ key: asked, card, failed: false });
      return card;
    } catch {
      if (signal?.aborted) return EMPTY_CARD;
      // No points are shown; the server still checks the sale, so nothing is charged wrongly.
      setState({ key: asked, card: EMPTY_CARD, failed: true });
      return EMPTY_CARD;
    }
  }, []);

  useEffect(() => {
    if (!active || id === null) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => { void ask(key, id, amount, controller.signal); }, DELAY_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, amount, ask, id, key]);

  const refresh = useCallback(async () => {
    const { key: asked, id: customer, amount: chek, active: on } = latest.current;
    if (!on || customer === null) return EMPTY_CARD;
    return ask(asked, customer, chek);
  }, [ask]);

  const current = active && state.key === key;
  return { card: current ? state.card : EMPTY_CARD, ready: !active || current, failed: current && state.failed, refresh };
}
