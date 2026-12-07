import { useEffect, useState } from 'react';
import { request } from '../../api/client';
import { useAuth } from '../auth/AuthContext';
import { usePermissions } from '../auth/usePermissions';

/**
 * Whether this user may give a discount at the till, the most percent of one line (null: no
 * limit, the owner), and how many promotions run today (F-11: the till asks for a quote only
 * while at least one does).
 */
export interface DiscountPolicy { canDiscount: boolean; limit: string | null; promotionsRunning: number; }

export function parseDiscountPolicy(input: unknown): DiscountPolicy | null {
  const value = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  if (typeof value.can_give_discount !== 'boolean') return null;
  const limit = value.discount_limit_percent;
  if (limit !== null && (typeof limit !== 'string' || !/^\d{1,3}(\.\d{1,2})?$/.test(limit))) return null;
  // An older server does not send it: the till then asks for no quote and the server, which
  // works the promotions out itself on the sale, still applies them.
  const running = Number(value.promotions_running);
  return {
    canDiscount: value.can_give_discount, limit,
    promotionsRunning: Number.isSafeInteger(running) && running > 0 ? running : 0,
  };
}

// The shop's till settings say who may give a discount and how much (F-03). Until they answer, or
// if they cannot, the user's own permission decides and the server checks the limit on the sale.
export function useDiscountPolicy(): DiscountPolicy {
  const { user, activeTenant } = useAuth();
  const { can } = usePermissions();
  const tenantId = activeTenant?.id, userId = user?.id;
  const [state, setState] = useState<{ key: string; policy: DiscountPolicy | null }>({ key: '', policy: null });
  const key = `${userId ?? ''}:${tenantId ?? ''}`;
  useEffect(() => {
    if (!tenantId || !userId) return undefined;
    const controller = new AbortController();
    request('/sales/pos-settings/', { signal: controller.signal })
      .then(raw => { if (!controller.signal.aborted) setState({ key: `${userId}:${tenantId}`, policy: parseDiscountPolicy(raw) }); })
      .catch(() => {});
    return () => controller.abort();
  }, [tenantId, userId]);
  const policy = state.key === key ? state.policy : null;
  return policy ?? { canDiscount: Boolean(tenantId) && can('sales.give_discount'), limit: null, promotionsRunning: 0 };
}
