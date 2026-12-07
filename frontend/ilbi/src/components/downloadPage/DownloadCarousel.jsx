import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import PlatformIcon from './PlatformIcon';

// A swipeable row of download cards: the chosen card sits in the middle, its
// neighbours stay visible at the sides. Native scroll-snap does the swiping;
// arrows, platform pills, Tab focus and ←/→ keys move it too.
export default function DownloadCarousel({ items, initial, label }) {
  const initialIndex = items.findIndex(item => item.id === initial);
  const trackRef = useRef(null);
  // The keyboard and resize handlers read the current slide from here, so it
  // is written together with the state rather than during render.
  const activeRef = useRef(Math.max(0, initialIndex));
  const [active, setActive] = useState(() => Math.max(0, initialIndex));

  const select = useCallback(index => {
    activeRef.current = index;
    setActive(index);
  }, []);

  const goTo = useCallback((index, smooth = true) => {
    const track = trackRef.current;
    const slide = track?.children[index];
    if (!slide) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    track.scrollTo({ left: slide.offsetLeft - (track.clientWidth - slide.offsetWidth) / 2, behavior: smooth && !reduced ? 'smooth' : 'auto' });
    select(index);
  }, [select]);

  useLayoutEffect(() => {
    if (initialIndex >= 0) goTo(initialIndex, false);
  }, [initialIndex, goTo]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return undefined;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const middle = track.scrollLeft + track.clientWidth / 2;
        let best = 0, distance = Infinity;
        Array.from(track.children).forEach((slide, index) => {
          const gap = Math.abs(slide.offsetLeft + slide.offsetWidth / 2 - middle);
          if (gap < distance) { distance = gap; best = index; }
        });
        select(best);
      });
    };
    const onResize = () => goTo(activeRef.current, false);
    track.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    return () => { cancelAnimationFrame(frame); track.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onResize); };
  }, [goTo, select]);

  const onKeyDown = event => {
    if (event.key === 'ArrowLeft' && activeRef.current > 0) { event.preventDefault(); goTo(activeRef.current - 1); }
    if (event.key === 'ArrowRight' && activeRef.current < items.length - 1) { event.preventDefault(); goTo(activeRef.current + 1); }
  };

  return <div className="downloads-carousel" role="region" aria-roledescription="karusel" aria-label={label} onKeyDown={onKeyDown}>
    <div className="downloads-carousel-track" ref={trackRef}>
      {items.map((item, index) => <div key={item.id} className={`downloads-slide${index === active ? ' is-active' : ''}`} role="group" aria-roledescription="slayd" aria-label={`${index + 1} / ${items.length}: ${item.name}`} onFocus={() => { if (index !== activeRef.current) goTo(index); }}>
        {item.node}
      </div>)}
    </div>
    <div className="downloads-carousel-controls">
      <button type="button" className="downloads-carousel-arrow" aria-label="Oldingi qurilma" disabled={active === 0} onClick={() => goTo(active - 1)}><ChevronLeft size={20} aria-hidden="true" /></button>
      <div className="downloads-carousel-pills" aria-label="Qurilmani tanlang">
        {items.map((item, index) => <button key={item.id} type="button" className="downloads-carousel-pill" data-platform={item.id} aria-current={index === active ? 'true' : undefined} onClick={() => goTo(index)}>
          <PlatformIcon platform={item.id} size={15} /><span>{item.name}</span>
        </button>)}
      </div>
      <button type="button" className="downloads-carousel-arrow" aria-label="Keyingi qurilma" disabled={active === items.length - 1} onClick={() => goTo(active + 1)}><ChevronRight size={20} aria-hidden="true" /></button>
    </div>
  </div>;
}
