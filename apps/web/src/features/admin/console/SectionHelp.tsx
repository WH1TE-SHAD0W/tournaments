import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { CircleHelp } from 'lucide-react';

interface SectionHelpProps {
  /** Accessible name of the button, e.g. "Nápoveda: Hráči". */
  label: string;
  /** The help text shown in the bubble. */
  text: string;
}

/**
 * ADM-014: the help button next to a section heading. The bubble opens on mouse hover, on keyboard focus and on
 * a tap (a second tap, a tap outside or Escape closes it). No v0 design exists for it (ADR 0015): the button
 * follows the header's outline buttons and the bubble the sidebar's surface card. The bubble is always in the
 * document (hidden when closed) so `aria-describedby` points at it.
 */
export function SectionHelp({ label, text }: SectionHelpProps) {
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const pointerDown = useRef(false);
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

  // Hover is for a mouse only; a touch also fires pointerenter, and a tap is handled by the click.
  const isMouse = (e: PointerEvent) => e.pointerType === 'mouse';

  return (
    <span className="admin-section-help" ref={root}>
      <button
        type="button"
        className="admin-help-button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={id}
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
          setPinned((p) => !p);
        }}
      >
        <CircleHelp aria-hidden="true" />
      </button>
      <span role="tooltip" id={id} className="admin-help-bubble" hidden={!open}>
        {text}
      </span>
    </span>
  );
}
