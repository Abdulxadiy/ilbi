import { useRef, useState } from 'react';
import { assertAuthScope, captureAuthScope } from '../api/client';
import { useAuth } from '../features/auth/AuthContext';
import { usePermissions } from '../features/auth/usePermissions';
import { useFormErrors } from './useFormErrors';
import { failureDetails } from '../api/errors';
/** Non-financial catalog/account/settings mutations. Financial and stock writes use durable domain methods. */
export function useApiAction(permission?: string) {
  const { user } = useAuth(), { requirePermission } = usePermissions();
  const lock = useRef(false);
  const validation = useFormErrors();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const run = async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); validation.clear();
    const scope = captureAuthScope();
    try {
      if (!user) throw Error('Avval hisobga kiring.');
      if (permission) requirePermission(permission);
      const result = await action(); assertAuthScope(scope); return result;
    } catch (failure) {
      const details = failureDetails(failure);
      validation.capture(failure);
      setError((details.message || 'Amal bajarilmadi.') + (['NETWORK', 'TIMEOUT'].includes(details.code) ? ' Qayta yaratishdan oldin ro‘yxatdan amal natijasini tekshiring.' : ''));
      return undefined;
    } finally { lock.current = false; setBusy(false); }
  };
  return { busy, error, run, fields: validation.errors, clearField: validation.clear, clearError: () => { setError(''); validation.clear(); } };
}
