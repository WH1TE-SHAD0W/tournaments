import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';

/**
 * A small bubble that says why a card's quick action is off (#1211). The button inside stays focusable and hoverable
 * (it is `aria-disabled`, not `disabled`, which gets no pointer events in Chromium and WebKit). The bubble opens on
 * mouse hover, on keyboard focus and on a tap (a second tap, a tap outside or Escape closes it, WCAG 1.4.13), the same
 * way as the console's section help (ADM-014, `SectionHelp`), and it reuses that help's `admin-help-bubble` card. It
 * is always in the document (hidden when closed) as the button's `aria-describedby` target. With no reason no bubble
 * exists, but the wrapper stays, so a button whose reason comes or goes is not remounted and keeps its focus (#1215).
 */
export function OffReason({ tipId, reason, children }: { tipId: string; reason: string | null; children: ReactNode }) {
  const root = useRef<HTMLSpanElement>(null);
  const pointerDown = useRef(false);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = reason !== null && (hover || focus || pinned);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setHover(false);
        setFocus(false);
        setPinned(false);
      }
    }
    function onOutside(e: globalThis.PointerEvent) {
      if (root.current && !root.current.contains(e.target as Node)) {
        setHover(false);
        setPinned(false);
      }
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onOutside);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onOutside);
    };
  }, [open]);

  // Hover is for a mouse only; a touch also fires pointerenter, and a tap is handled by the click.
  const isMouse = (e: PointerEvent) => e.pointerType === 'mouse';
  return (
    <span
      ref={root}
      className="admin-off-reason"
      onPointerEnter={(e) => isMouse(e) && setHover(true)}
      onPointerLeave={(e) => isMouse(e) && setHover(false)}
      onPointerDown={() => {
        pointerDown.current = true;
      }}
      // Focus from a click or tap is handled by the click; only keyboard focus opens the bubble by itself.
      onFocus={() => {
        if (!pointerDown.current) setFocus(true);
      }}
      onBlur={() => {
        setFocus(false);
        setPinned(false);
      }}
      onClick={() => {
        pointerDown.current = false;
        setFocus(false);
        // A press of a button that is on is its action, not a request for the bubble.
        if (reason !== null) setPinned((p) => !p);
      }}
    >
      {children}
      {reason !== null && (
        <span id={tipId} role="tooltip" className="admin-help-bubble admin-off-reason-tip" hidden={!open}>
          {reason}
        </span>
      )}
    </span>
  );
}
