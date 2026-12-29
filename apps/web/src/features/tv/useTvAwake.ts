import { useCallback, useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';

/** The controls fade out this long after the last mouse move, touch or key press (DSH-007 item 14). */
export const TV_CONTROLS_MS = 5_000;

/** Whether the TV's fading controls show: the row in the footer and the two toggles in the header (item 18, PLT-012 item 5). */
export interface TvAwake {
  awake: boolean;
  bar: RefObject<HTMLDivElement | null>;
  toggles: RefObject<HTMLDivElement | null>;
  /** Goes on `onClickCapture`: takes away the click of a press that began while the controls were faded out. */
  guard: (event: MouseEvent) => void;
}

/** Whether the element's focus came from the keyboard. */
export function focusVisible(element: Element | null | undefined): boolean {
  try {
    return element?.matches(':focus-visible') ?? false;
  } catch {
    return true;
  }
}

/**
 * Whether the controls show: for a while after somebody moves, touches or types, and while the keyboard is on them.
 * `asleepAtPress` says whether they were faded out when the last press began: such a press only shows them (item 14).
 */
export function useTvAwake(fits: boolean): TvAwake {
  const bar = useRef<HTMLDivElement>(null);
  const toggles = useRef<HTMLDivElement>(null);
  const asleepAtPress = useRef(false);
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    if (!fits) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: string | null = null;
    let shown = false;
    const sleep = () => {
      const focused = document.activeElement;
      if (focused && (bar.current?.contains(focused) || toggles.current?.contains(focused)) && focusVisible(focused)) timer = setTimeout(sleep, TV_CONTROLS_MS);
      else {
        shown = false;
        setAwake(false);
      }
    };
    const wake = () => {
      shown = true;
      setAwake(true);
      clearTimeout(timer);
      timer = setTimeout(sleep, TV_CONTROLS_MS);
    };
    // A browser can report a move when the page changes under a mouse that stands still.
    const move = (event: PointerEvent) => {
      const place = `${event.clientX},${event.clientY}`;
      if (place !== last) wake();
      last = place;
    };
    const press = () => {
      asleepAtPress.current = !shown;
      wake();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerdown', press);
    window.addEventListener('keydown', wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', press);
      asleepAtPress.current = false;
      window.removeEventListener('keydown', wake);
    };
  }, [fits]);
  const guard = useCallback((event: MouseEvent) => {
    if (event.detail === 0 || !asleepAtPress.current) return;
    event.preventDefault();
    event.stopPropagation();
    // The press may have focused a button nobody saw: Space must pause, not press it (item 15).
    if (event.target instanceof Element) event.target.closest('button')?.blur();
  }, []);
  return { awake: awake || !fits, bar, toggles, guard };
}
