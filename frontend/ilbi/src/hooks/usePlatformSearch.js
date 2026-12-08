import { useEffect, useMemo, useState } from 'react';
import { useAuth } from './useAuth';
import { useOwnerRights } from './useOwnerRights';
import { useTenant } from '../context/TenantContext';
import { getNavigation } from '../components/layout/navigation';
import { SEARCH_PLACES } from '../components/layout/searchIndex';
import { searchPlaces } from '../utils/platformSearch';
import { canUse } from '../utils/workspace';
import { workspaceApi } from '../api/workspace';

/** Who is searching: their menu, their role and the open shop's permissions. */
export function useSearchContext() {
  const { user, isAdmin } = useAuth();
  const { actsAsOwner, isDeputy } = useOwnerRights();
  const { activeTenant } = useTenant();
  return useMemo(() => {
    const navItems = getNavigation({ user, isOwner: actsAsOwner, isAdmin, isDeputy });
    const userPerms = user?.permissions || [];
    return {
      navItems,
      isAdmin,
      actsAsOwner,
      isDeputy,
      routes: new Set(navItems.map(item => item.to)),
      desktop: typeof window !== 'undefined' && Boolean(window.ilbiDesktop),
      can: code => canUse(activeTenant, code) || userPerms.includes('*') || userPerms.includes(code),
    };
  }, [user, isAdmin, actsAsOwner, isDeputy, activeTenant]);
}

/** The cards, tabs, settings and actions that answer the query. */
export function usePlaceResults(query, context, limit) {
  return useMemo(() => searchPlaces(SEARCH_PLACES, query, context, limit), [query, context, limit]);
}

/**
 * The shop's own records (products, customers, receipts) for two letters or more; the server
 * returns only what the person's permissions allow. The administrator has no open shop.
 */
export function useRecordResults(query) {
  const { isAdmin } = useAuth();
  const { activeTenant } = useTenant();
  const clean = query.trim();
  const enabled = clean.length >= 2 && Boolean(activeTenant?.id) && !isAdmin;
  const [snapshot, setSnapshot] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      workspaceApi.search(clean, controller.signal).then(data => {
        if (!controller.signal.aborted) setSnapshot({ query: clean, tenant: activeTenant.id, results: data.results || [] });
      }).catch(error => {
        if (!controller.signal.aborted) setSnapshot({ query: clean, tenant: activeTenant.id, results: [], error: error.message });
      });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [clean, activeTenant?.id, enabled]);
  const current = enabled && snapshot?.query === clean && snapshot?.tenant === activeTenant?.id ? snapshot : null;
  return { enabled, searching: enabled && !current, results: current?.results || [], error: current?.error || '', settled: Boolean(current) };
}

/** Where a record result opens: its page, with the search the page already understands. */
export function recordTarget(row) {
  const params = new URLSearchParams();
  if (row.search) params.set('workspace_search', row.search);
  if (row.id) params.set('workspace_id', row.id);
  return `${row.url}${params.size ? `?${params}` : ''}`;
}
