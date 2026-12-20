/**
 * Club players (ADM-018, DIV-001 items 6 and 7, DIV-004 item 3).
 *
 * A club player under 18 is counted in, reassigned to and started into the adult divisions of their sex as if
 * their age were 18, never into the 0–18 division; the narrowest-range rule of `suggestSplit` then picks the
 * narrowest adult range that fits. A club player aged 18 or over, and every other player, keeps their age.
 *
 * Pure: no I/O.
 */

/** The age the division rules use for a player. A missing age stays missing. */
export function divisionAge(age: number | null, clubPlayer: boolean): number | null {
  if (age === null) return null;
  return clubPlayer && age < ADULT_AGE ? ADULT_AGE : age;
}

/** The lowest adult age: a club player under it is placed as if this old. */
export const ADULT_AGE = 18;
