import { useContext } from 'react';
import { useAuth } from './useAuth';
import TenantContext from '../context/tenantContextObject.js';
import { deputyOf } from '../utils/deputy.js';

export function useOwnerRights() {
  const { isOwner, isStaff } = useAuth();
  // Outside a TenantProvider (a lone component in a test) there is no open shop.
  const activeTenant = useContext(TenantContext)?.activeTenant ?? null;
  const deputy = isStaff ? deputyOf(activeTenant) : null;
  return {
    /** The owner, or the owner's deputy in the open shop. */
    actsAsOwner: Boolean(isOwner || deputy),
    isDeputy: Boolean(deputy),
    deputy,
  };
}
