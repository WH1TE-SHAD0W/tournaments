import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/** The result of a panel's action: saved or unchanged (`status`), refused (`error`), or a version conflict (`stale`). */
export type PanelNoticeValue = { tone: 'status' | 'error' | 'stale'; text: string } | null;

/** A notice on screen; the id tells two equal results apart, so the second is announced and timed as a new one. */
export type ShownNotice = (NonNullable<PanelNoticeValue> & { id: number }) | null;

/** One panel's own notice (ADM-002 item 1 Default). */
export function usePanelNotice(): [ShownNotice, (next: PanelNoticeValue) => void] {
  const [notice, setShown] = useState<ShownNotice>(null);
  const count = useRef(0);
  const setNotice = useCallback((next: PanelNoticeValue) => {
    count.current += 1;
    setShown(next && { ...next, id: count.current });
  }, []);
  return [notice, setNotice];
}

/**
 * Keeps the focus on the save button (ADM-002 item 1 Default). The button is disabled while its panel saves, and a browser drops
 * the focus of a disabled button to the body: when the save ends, the button (or `fallback`, when the button is gone or
 * still off) takes it back without scrolling. Focus the admin moved elsewhere in the meantime is left alone.
 */
export function useKeepFocus(
  pending: boolean,
  button: RefObject<HTMLButtonElement | null>,
  fallback?: RefObject<HTMLElement | null>,
) {
  const was = useRef(false);
  useEffect(() => {
    const ended = was.current && !pending;
    was.current = pending;
    if (!ended) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const target = button.current && !button.current.disabled ? button.current : fallback?.current;
    target?.focus({ preventScroll: true });
  }, [pending, button, fallback]);
}
