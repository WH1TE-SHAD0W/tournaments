/**
 * Makes everything outside `el` inert (not focusable, not in the accessibility tree) and returns the undo. The overlay is
 * a modal: Tab cannot reach the panels behind it. Only the siblings along the path from `el` to the body are touched.
 */
export function inertOutside(el: HTMLElement): () => void {
  const touched: HTMLElement[] = [];
  let node: HTMLElement = el;
  while (node.parentElement && node.parentElement !== document.body) {
    for (const sibling of Array.from(node.parentElement.children) as HTMLElement[]) {
      if (sibling !== node && !sibling.hasAttribute("inert")) {
        sibling.setAttribute("inert", "");
        touched.push(sibling);
      }
    }
    node = node.parentElement;
  }
  return () => {
    for (const sibling of touched) sibling.removeAttribute("inert");
  };
}
