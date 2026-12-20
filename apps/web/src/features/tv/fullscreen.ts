import { useCallback, useEffect, useState } from 'react';

/** The part of `document` the toggle uses; injected in tests. */
export interface FullscreenDocument {
  fullscreenEnabled?: boolean;
  fullscreenElement?: Element | null;
  documentElement: { requestFullscreen?: () => Promise<void> };
  exitFullscreen?: () => Promise<void>;
  addEventListener: (type: 'fullscreenchange', listener: () => void) => void;
  removeEventListener: (type: 'fullscreenchange', listener: () => void) => void;
}

/** Whether this browser can show the page in fullscreen (DSH-007 item 1: without it the toggle is not shown). */
export function fullscreenSupported(doc: FullscreenDocument | undefined): boolean {
  return Boolean(doc && doc.fullscreenEnabled && typeof doc.documentElement.requestFullscreen === 'function');
}

/**
 * DSH-007 item 1 (#1310): the TV's fullscreen toggle. `active` follows the browser's real state through
 * `fullscreenchange`, so leaving with Esc updates the label too. A refused request (no user gesture, a policy) leaves
 * the state as it was.
 */
export function useFullscreen(doc: FullscreenDocument | undefined = typeof document === 'undefined' ? undefined : document) {
  const supported = fullscreenSupported(doc);
  const [active, setActive] = useState(() => Boolean(doc?.fullscreenElement));
  useEffect(() => {
    if (!doc || !supported) return;
    const sync = () => setActive(Boolean(doc.fullscreenElement));
    sync();
    doc.addEventListener('fullscreenchange', sync);
    return () => doc.removeEventListener('fullscreenchange', sync);
  }, [doc, supported]);
  const toggle = useCallback(() => {
    if (!doc || !supported) return;
    const request = doc.fullscreenElement ? doc.exitFullscreen?.() : doc.documentElement.requestFullscreen?.();
    void request?.catch(() => undefined);
  }, [doc, supported]);
  return { supported, active, toggle };
}
