import { useCallback, useEffect, useRef, useState } from 'react';

const PREVIOUS_KEYS = new Set(['ArrowLeft', 'ArrowUp']);
const NEXT_KEYS = new Set(['ArrowRight', 'ArrowDown']);
/** How long a button's or key's scroll may take before scrolling by hand moves the indicator again. */
const SCROLL_WINDOW_MS = 1500;

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A key press already handled, inside a form field or with a modifier belongs to the browser, not to the showcase. */
function ownsKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const target = event.target as HTMLElement | null;
  if (!target || typeof target.closest !== 'function') return true;
  return !target.closest('input, textarea, select, [contenteditable="true"]');
}

/**
 * The stepping of the start page's showcase (DSH-013 items 3 and 4): the shown section, previous and
 * next, the arrow keys (Left/Up previous, Right/Down next), and the section that normal scrolling or
 * swiping brings into view. Under `prefers-reduced-motion` it jumps without the smooth scroll. The arrow
 * keys also move the keyboard focus to the section they show, so the next Tab continues from there.
 */
export function useShowcase(count: number) {
  const [current, setCurrent] = useState(0);
  const root = useRef<HTMLDivElement | null>(null);
  const sections = useRef<(HTMLElement | null)[]>([]);
  const currentRef = useRef(0);
  /**
   * The section a button or key is scrolling to. Sections passed on the way do not move the indicator;
   * neither does a swipe made while that scroll is still running (at most SCROLL_WINDOW_MS).
   */
  const pending = useRef<{ index: number; until: number } | null>(null);

  const goTo = useCallback((index: number, options: { focus?: boolean } = {}) => {
    const target = Math.max(0, Math.min(count - 1, index));
    const section = sections.current[target];
    if (options.focus) section?.focus?.({ preventScroll: true });
    if (target === currentRef.current) return;
    setCurrent(target);
    currentRef.current = target;
    pending.current = { index: target, until: Date.now() + SCROLL_WINDOW_MS };
    section?.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }, [count]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!ownsKey(event)) return;
      if (PREVIOUS_KEYS.has(event.key)) {
        event.preventDefault();
        goTo(currentRef.current - 1, { focus: true });
      } else if (NEXT_KEYS.has(event.key)) {
        event.preventDefault();
        goTo(currentRef.current + 1, { focus: true });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goTo]);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    // The section crossing the scroller's middle line is the shown one, however tall it is.
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const index = sections.current.indexOf(entry.target as HTMLElement);
        if (index < 0) continue;
        const goal = pending.current;
        if (goal && Date.now() < goal.until && index !== goal.index) continue;
        pending.current = null;
        currentRef.current = index;
        setCurrent(index);
      }
    }, { root: root.current, rootMargin: '-50% 0px -50% 0px', threshold: 0 });
    for (const section of sections.current) if (section) observer.observe(section);
    return () => observer.disconnect();
  }, [count]);

  const register = useCallback((index: number) => (element: HTMLElement | null) => {
    sections.current[index] = element;
  }, []);

  return { current, goTo, register, root };
}
