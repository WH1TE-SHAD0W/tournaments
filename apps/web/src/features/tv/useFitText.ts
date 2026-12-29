import { useLayoutEffect, type RefObject } from 'react';

/** Below the spec's smallest size only a text that would otherwise be cut off is drawn (DSH-007 item 1). */
const LAST_RESORT = 20;

/** The room for the marks above the first line and the tails under the last one, as a part of the text's size. */
const INK = 0.1;

/** The largest size in `[min, max]` that fits, to half a unit; `min` when none does. */
export function largestFit(min: number, max: number, fits: (size: number) => boolean): number {
  if (fits(max)) return max;
  let [low, high] = [min, max];
  while (high - low > 0.5) {
    const middle = (low + high) / 2;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return low;
}

/** What each box was last fitted for: the clock renders the cards every second, and nothing is measured for that. */
const fitted = new WeakMap<Element, string>();

function fitText(box: HTMLElement) {
  const text = box.firstElementChild as HTMLElement | null;
  if (!text || box.clientHeight === 0 || box.clientWidth === 0) return;
  const key = [box.clientWidth, box.clientHeight, text.querySelectorAll('*').length, text.textContent].join('|');
  if (fitted.get(text) === key) return;
  fitted.set(text, key);
  const style = getComputedStyle(box);
  const min = parseFloat(style.getPropertyValue('--fit-min'));
  const max = parseFloat(style.getPropertyValue('--fit-max'));
  const fits = (size: number) => {
    text.style.setProperty('--fit', String(size));
    // The letters' own marks and tails (Š, j) stand a little outside the lines.
    return text.offsetHeight + INK * parseFloat(getComputedStyle(text).fontSize) <= box.clientHeight && text.scrollWidth <= text.clientWidth;
  };
  text.removeAttribute('data-break');
  let size = largestFit(min, max, fits);
  if (!fits(size)) {
    // A word wider than the box at the smallest size breaks; only then, if it is still too tall, the text gets smaller.
    text.setAttribute('data-break', '');
    if (!fits(size)) size = largestFit(LAST_RESORT, min, fits);
  }
  fits(size);
}

/**
 * DSH-007 item 18 (#1726): every `.tv-wall-fit` box in the card draws its text as large as it holds, on as many lines as
 * it takes. The boxes' sizes do not depend on their texts, so this settles in one pass; it runs again when a box
 * changes (another line in the card, a resized window) or a font arrives, and before the first frame of a new text.
 */
export function useFitText(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const card = ref.current;
    if (!card || typeof ResizeObserver === 'undefined') return;
    const boxes = [...card.querySelectorAll<HTMLElement>('.tv-wall-fit')];
    const fit = () => boxes.forEach(fitText);
    fit();
    const refit = () => {
      boxes.forEach((box) => box.firstElementChild && fitted.delete(box.firstElementChild));
      fit();
    };
    const observer = new ResizeObserver(fit);
    boxes.forEach((box) => observer.observe(box));
    document.fonts?.addEventListener('loadingdone', refit);
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener('loadingdone', refit);
    };
  });
}
