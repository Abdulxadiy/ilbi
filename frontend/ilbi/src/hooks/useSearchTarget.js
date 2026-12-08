import { useContext, useEffect, useRef } from 'react';
import { UNSAFE_LocationContext } from 'react-router-dom';

// The location without useLocation's demand for a router: a page drawn on its own (a test, a
// desktop window) simply has no search target.
const NO_LOCATION = { key: 'none', state: null };
const useOptionalLocation = () => useContext(UNSAFE_LocationContext)?.location || NO_LOCATION;

/**
 * A page whose tabs live in its own state opens the tab a search result asked for
 * (router state `searchTab`), also when the page is already open. `apply` gets the tab's key
 * and ignores the ones it does not have.
 */
export function useSearchTab(apply) {
  const location = useOptionalLocation();
  const current = useRef(apply);
  useEffect(() => { current.current = apply; });
  const tab = location.state?.searchTab;
  useEffect(() => {
    if (tab) current.current(tab);
  }, [location.key, tab]);
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * After a search result opens a page, scroll to the card it named (data-search-anchor) and light
 * it up for a moment. The card may appear late — a lazy page, a tab that switches, data that
 * loads — so the page is watched for a few seconds.
 */
export function useSearchSpotlight() {
  const location = useOptionalLocation();
  const anchor = location.state?.searchAnchor;
  useEffect(() => {
    if (!anchor || typeof document === 'undefined') return undefined;
    const selector = `[data-search-anchor~="${CSS.escape(anchor)}"]`;
    let fade;
    let observer;
    let lit = null;
    const show = element => {
      observer?.disconnect();
      lit = element;
      element.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
      element.setAttribute('data-search-spotlight', '');
      if (element.matches('input, select, textarea, button, a[href], [tabindex]')) element.focus({ preventScroll: true });
      fade = setTimeout(() => element.removeAttribute('data-search-spotlight'), 2600);
    };
    // A card inside a folded <details> (or a folded <details> itself) is opened first.
    const visible = () => {
      const nodes = [...document.querySelectorAll(selector)];
      const shown = nodes.find(node => node.getClientRects().length > 0);
      const folded = nodes.find(node => node.closest('details'));
      if (shown) {
        if (shown.tagName === 'DETAILS') shown.open = true;
        return shown;
      }
      if (!folded) return undefined;
      for (let box = folded.closest('details'); box; box = box.parentElement?.closest('details')) box.open = true;
      return folded.getClientRects().length > 0 ? folded : undefined;
    };
    const found = visible();
    if (found) show(found);
    else {
      observer = new MutationObserver(() => { const node = visible(); if (node) show(node); });
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
    }
    const stop = setTimeout(() => observer?.disconnect(), 8000);
    return () => { observer?.disconnect(); clearTimeout(stop); clearTimeout(fade); lit?.removeAttribute('data-search-spotlight'); };
  }, [location.key, anchor]);
}
