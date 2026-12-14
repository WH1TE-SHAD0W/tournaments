/** Shared Slovak collator (`I18N-005`) matching Postgres ICU `sk` order. */
export const slovakCollator = new Intl.Collator('sk');

/** Compare two strings using Slovak alphabetical order (`Č` after `C`, `Ch` after `H`). */
export function compareSlovak(a: string, b: string): number {
  return slovakCollator.compare(a, b);
}

/** Return a new array sorted in Slovak order without mutating `items`. */
export function sortSlovak<T>(
  items: readonly T[],
  getKey: (item: T) => string = (item) => String(item),
): T[] {
  return [...items].sort((a, b) => slovakCollator.compare(getKey(a), getKey(b)));
}
