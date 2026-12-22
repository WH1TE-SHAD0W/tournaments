import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';

/**
 * ADM-004 item 11 e, BUF-001 item 7: the warning that a PIN change signs everyone out, shown as a popup on the "Zmeniť
 * PIN" button instead of a box in the panel (#1264). No v0 design exists for it (ADR 0015): it is composed from the
 * console's help card (`admin-help-bubble`, as `SectionHelp` and `OffReason`), on a wrapper, never the native `title`.
 *
 * It opens on mouse hover and on keyboard focus (focus from a tap does not count). A touch screen has no hover, so the
 * first tap only opens the popup and sends nothing; a second tap while it is open is the button's click, so the
 * panel's confirmation question follows (ADM-004 Default). A tap while the popup already shows (opened by focus, for
 * example the focus coming back after "Zrušiť") is a second tap. A click with no pointer (`detail === 0`: Enter or Space
 * on the button, or Enter in the field) always passes. A mouse leaving, the keyboard focus leaving, a tap outside or
 * Escape closes it (WCAG 1.4.13). It is always in the document (hidden when closed) as the button's description.
 */
export function PinChangeWarning({
  tipId,
  warning,
  restoring,
  children,
}: {
  tipId: string;
  warning: string;
  /** True while the panel puts the focus back after a save: that focus does not open the popup, which would cover the result. */
  restoring?: RefObject<boolean>;
  children: ReactNode;
}) {
  const root = useRef<HTMLSpanElement>(null);
  // The pointer type of the press in progress; cleared when it ends without a click (a scroll, a long-press).
  const pointer = useRef<string | null>(null);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hover || focus || pinned;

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

  const isMouse = (e: PointerEvent) => e.pointerType === 'mouse';

  function onClickCapture(e: MouseEvent) {
    const touch = e.detail !== 0 && pointer.current !== null && pointer.current !== 'mouse';
    pointer.current = null;
    if (!touch) return;
    if (!open) {
      // The first tap only shows the warning; the form is not sent.
      e.preventDefault();
      e.stopPropagation();
      setPinned(true);
      return;
    }
    // The second tap is the button's own click.
    setPinned(false);
  }

  return (
    <span
      ref={root}
      className="admin-pin-change"
      onPointerEnter={(e) => isMouse(e) && setHover(true)}
      onPointerLeave={(e) => isMouse(e) && setHover(false)}
      onPointerDown={(e) => {
        pointer.current = e.pointerType || 'mouse';
      }}
      onPointerCancel={() => {
        pointer.current = null;
      }}
      onFocus={() => {
        if (pointer.current === null && !restoring?.current) setFocus(true);
      }}
      onBlur={() => {
        setFocus(false);
        setPinned(false);
      }}
      onClickCapture={onClickCapture}
    >
      {children}
      <span id={tipId} role="tooltip" className="admin-help-bubble admin-pin-change-tip" hidden={!open}>
        {warning}
      </span>
    </span>
  );
}
