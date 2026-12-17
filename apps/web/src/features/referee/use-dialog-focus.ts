import { useEffect, useRef, type RefObject } from "react";

/** The buttons of a dialog that can take focus: enabled buttons, in document order. */
function focusables(root: HTMLElement | null): HTMLElement[] {
  return root ? Array.from(root.querySelectorAll<HTMLElement>("button:not([disabled])")) : [];
}

/**
 * Focus for a modal dialog (SCO-005 AC4, SCO-006 AC1). While it is open the start control (`data-dialog-start`, or the
 * first button) takes focus; Tab and Shift+Tab are handled here, so every press moves focus to the next or previous
 * enabled button of the dialog and never leaves it (Safari does not put every button in the Tab order, so the browser's
 * own order is not used). Escape calls `onEscape`. When the dialog closes, focus goes back to the control that had it,
 * or to `fallback()` when that control is gone or disabled.
 */
export function useDialogFocus(
  sheet: RefObject<HTMLElement | null>,
  onEscape: () => void,
  fallback?: () => HTMLElement | null,
): void {
  const escape = useRef(onEscape);
  const back = useRef(fallback);
  useEffect(() => {
    escape.current = onEscape;
    back.current = fallback;
  });

  useEffect(() => {
    // Read before the dialog takes focus: this is the control the referee had. A tap does not always focus a button
    // (Safari does not), so the page itself (the body) is no opener.
    const active = document.activeElement;
    const opener = active instanceof HTMLElement && active !== document.body ? active : null;
    const own = sheet.current;
    const start = sheet.current?.querySelector<HTMLElement>("[data-dialog-start]:not([disabled])") ?? focusables(sheet.current)[0];
    start?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        escape.current();
        return;
      }
      if (event.key !== "Tab") return;
      // Always handled here: the trap moves focus itself, so nothing can leave the dialog.
      event.preventDefault();
      const items = focusables(sheet.current);
      if (items.length === 0) return;
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : at === -1 || at === items.length - 1 ? 0 : at + 1;
      items[next].focus();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // Another dialog is open now (the leave question): it keeps the focus, this one does not pull it behind.
      const others = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')).filter((d) => d !== own);
      if (others.length > 0) return;
      const usable = opener !== null && opener.isConnected && !(opener as HTMLButtonElement).disabled;
      const target = usable ? opener : (back.current?.() ?? null);
      target?.focus();
    };
  }, [sheet]);
}
