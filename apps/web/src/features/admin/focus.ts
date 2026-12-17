/** Ref for a result heading that replaces a form: moves the focus there so a keyboard or screen-reader user lands on the news. */
export function focusHeading(el: HTMLElement | null): void {
  el?.focus();
}
