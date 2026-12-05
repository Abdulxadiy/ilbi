import { useCallback } from 'react';
import { useAuth } from '../../../hooks/useAuth';
import { useTenant } from '../../../context/TenantContext';

/** `can('inventory.view_supplier')` for the active shop; the owner may do everything. */
export function usePermission() {
  const { isOwner } = useAuth();
  const { activeTenant } = useTenant();
  return useCallback(code => Boolean(
    isOwner
    || activeTenant?.is_owner
    || activeTenant?.permissions?.includes('*')
    || activeTenant?.permissions?.includes(code),
  ), [isOwner, activeTenant]);
}
