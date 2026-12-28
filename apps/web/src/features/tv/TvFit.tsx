import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { tvFitScale } from './rotation';

/** The TV layout of tv.css: the page is the viewport and this room has a fixed height (below it the page scrolls). */
export const TV_LAYOUT_QUERY = '(min-width: 1024px) and (min-height: 600px)';

/**
 * DSH-007 item 1 (#1310): the room between the title and the footer. Its content is drawn at full size and, when it
 * would not fit (a page of 6 cards with their queues, a tall standings page, a large bracket), scaled down as a whole
 * so nothing is cut off and nothing scrolls. `onArea` reports the room, so the standings can be split into pages that
 * fit it; on a narrow screen (below the TV layout in tv.css) it reports `null`, as the room then has no fixed height,
 * the page scrolls as before and no scale applies.
 */
export function TvFit({ children, onArea }: { children: ReactNode; onArea?: (area: { width: number; height: number } | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const b = box.current;
    const i = inner.current;
    if (!b || !i || typeof ResizeObserver === 'undefined') return;
    const fit = () => {
      const area = { width: b.clientWidth, height: b.clientHeight };
      const tvLayout = typeof window.matchMedia !== 'function' || window.matchMedia(TV_LAYOUT_QUERY).matches;
      if (!tvLayout) onArea?.(null);
      else if (area.width > 0 && area.height > 0) onArea?.(area);
      setScale(tvFitScale(area, { width: i.scrollWidth, height: i.offsetHeight }));
    };
    const observer = new ResizeObserver(fit);
    observer.observe(b);
    observer.observe(i);
    fit();
    return () => observer.disconnect();
  }, [onArea]);
  // The observer reports after the browser has laid the page out: a taller page would show with the scale of the one
  // before it, cut off. Measured with every change of the content, it is right from its first frame.
  useLayoutEffect(() => {
    const b = box.current;
    const i = inner.current;
    if (b && i) setScale(tvFitScale({ width: b.clientWidth, height: b.clientHeight }, { width: i.scrollWidth, height: i.offsetHeight }));
  }, [children]);
  return (
    <div ref={box} className="tv-fit" data-scale={scale}>
      <div ref={inner} className="tv-fit-inner" style={scale < 1 ? { transform: `scale(${scale})` } : undefined}>
        {children}
      </div>
    </div>
  );
}
