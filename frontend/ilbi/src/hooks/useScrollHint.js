import { useCallback } from 'react';

/** Which edges of a sideways-scrolling row still hide something: { left, right }. */
export function scrollEdges({ scrollLeft, scrollWidth, clientWidth }) {
  const hidden = scrollWidth - clientWidth;
  return { left: hidden > 1 && scrollLeft > 1, right: hidden > 1 && hidden - scrollLeft > 1 };
}

/**
 * A ref for a row that scrolls sideways. While part of the row is out of view it carries
 * data-more-left / data-more-right, so the stylesheet can fade that edge (.scroll-hint) and
 * show that the row goes on.
 */
export function useScrollHint() {
  return useCallback((node) => {
    if (!node) return undefined;
    const update = () => {
      const edges = scrollEdges(node);
      node.dataset.moreLeft = String(edges.left);
      node.dataset.moreRight = String(edges.right);
    };
    update();
    node.addEventListener('scroll', update, { passive: true });
    // The row changes width with the window, and its content when categories load.
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    resize?.observe(node);
    const content = typeof MutationObserver === 'function' ? new MutationObserver(update) : null;
    content?.observe(node, { childList: true, subtree: true, characterData: true });
    // React 19 calls this when the row leaves the page.
    return () => {
      node.removeEventListener('scroll', update);
      resize?.disconnect();
      content?.disconnect();
    };
  }, []);
}
