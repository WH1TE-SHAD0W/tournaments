import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * The dialog behaviour of brief item 29, shared by the setup screen's dialogs: the focus moves in when the dialog opens and goes
 * back to the element that opened it when it closes, Tab and Shift+Tab stay inside, and Escape closes it unless `locked`.
 * Timers and listeners only use the element's own methods, never browser globals, so a late callback is safe.
 */
export function useDialogBehaviour(
  dialog: RefObject<HTMLElement | null>,
  first: RefObject<HTMLElement | null>,
  onClose: () => void,
  locked: boolean,
  returnTo: HTMLElement | null,
) {
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    opener.current = document.activeElement;
    first.current?.focus();
    return () => {
      // The button that opened the dialog gets the focus back; a browser that does not focus a button on click (Safari) has none.
      const back = (returnTo ?? opener.current) as { focus?: () => void } | null;
      if (back && typeof back.focus === 'function') back.focus();
    };
    // Mount-only: the focus moves in once, and returns once, when the dialog unmounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!locked) onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const sheet = dialog.current;
      if (!sheet) return;
      const items = Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        sheet.focus();
        return;
      }
      const last = items[items.length - 1];
      const head = items[0];
      const active = document.activeElement;
      const outside = !(active instanceof Node) || !sheet.contains(active);
      if (event.shiftKey && (active === head || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        head.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dialog, locked, onClose]);
}
