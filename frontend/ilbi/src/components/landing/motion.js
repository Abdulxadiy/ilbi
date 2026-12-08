import { useEffect, useRef, useState } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

/** Follows the visitor's motion preference, also when it changes while the page is open. */
export function useReducedMotion() {
  const [reduced, setReduced] = useState(
    () => typeof window !== "undefined" && window.matchMedia(QUERY).matches,
  );
  useEffect(() => {
    const media = window.matchMedia(QUERY);
    const update = () => setReduced(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return reduced;
}

/** True while the element is on screen. */
export function useInView(ref, threshold = 0.25) {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { threshold },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, threshold]);
  return inView;
}

/** Counts smoothly to a new value; jumps at once when motion is reduced. */
export function useCountUp(value, reduced) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (reduced) {
      from.current = value;
      return undefined;
    }
    const start = performance.now();
    const origin = from.current;
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - start) / 520);
      const eased = 1 - (1 - t) ** 3;
      const next = origin + (value - origin) * eased;
      from.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, reduced]);
  return reduced ? value : shown;
}

/** 4500000 → "4 500 000" with no-break spaces, as amounts are written in the app. */
export const money = (value) =>
  String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");

/**
 * Marks [data-reveal] blocks inside root as visible once they enter the screen.
 * Blocks stay visible afterwards, so scrolling back never hides text again.
 * The mark is an attribute React does not manage (data-shown), not a class: React rewrites
 * className whenever a block's own classes change (the workflow switches to "is-manual"
 * when a step is clicked), and a class added here would be wiped and the block hidden again.
 */
export function useReveal(root) {
  useEffect(() => {
    const node = root.current;
    if (!node) return undefined;
    const targets = [...node.querySelectorAll("[data-reveal]")];
    if (window.matchMedia(QUERY).matches || !("IntersectionObserver" in window)) {
      targets.forEach((target) => target.setAttribute("data-shown", ""));
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.setAttribute("data-shown", "");
          observer.unobserve(entry.target);
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
    );
    targets.forEach((target) => observer.observe(target));
    return () => observer.disconnect();
  }, [root]);
}
