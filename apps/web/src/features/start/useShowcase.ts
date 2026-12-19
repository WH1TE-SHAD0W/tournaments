import { useCallback, useEffect, useRef, useState } from 'react';

const PREVIOUS_KEYS = new Set(['ArrowLeft', 'ArrowUp']);
const NEXT_KEYS = new Set(['ArrowRight', 'ArrowDown']);

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A key press inside a form field or with a modifier belongs to the browser, not to the showcase. */
function ownsKey(event: KeyboardEvent): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const target = event.target as HTMLElement | null;
  if (!target || typeof target.closest !== 'function') return true;
  return !target.closest('input, textarea, select, [contenteditable="true"]');
}

/**
 * The stepping of the start page's showcase (DSH-013 items 3 and 4): the shown section, previous and
 * next, the arrow keys (Left/Up previous, Right/Down next), and the section that normal scrolling or
 * swiping brings into view. Under `prefers-reduced-motion` it jumps without the smooth scroll.
 */
export function useShowcase(count: number) {
  const [current, setCurrent] = useState(0);
  const sections = useRef<(HTMLElement | null)[]>([]);
  const currentRef = useRef(0);
  /** The section a button or key is scrolling to; scrolling past others on the way does not move the indicator. */
  const pending = useRef<{ index: number; until: number } | null>(null);
  useEffect(() => { currentRef.current = current; }, [current]);

  const goTo = useCallback((index: number) => {
    const target = Math.max(0, Math.min(count - 1, index));
    setCurrent(target);
    currentRef.current = target;
    pending.current = { index: target, until: Date.now() + 1500 };
    sections.current[target]?.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }, [count]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!ownsKey(event)) return;
      if (PREVIOUS_KEYS.has(event.key)) {
        event.preventDefault();
        goTo(currentRef.current - 1);
      } else if (NEXT_KEYS.has(event.key)) {
        event.preventDefault();
        goTo(currentRef.current + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goTo]);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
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
    }, { threshold: 0.6 });
    for (const section of sections.current) if (section) observer.observe(section);
    return () => observer.disconnect();
  }, [count]);

  const register = useCallback((index: number) => (element: HTMLElement | null) => {
    sections.current[index] = element;
  }, []);

  return { current, goTo, register };
}
