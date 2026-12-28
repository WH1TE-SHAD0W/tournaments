import type { PlayerPool, SexRule } from './divisions.js';

/** A category as the lists of both pools name and order it. */
export interface ListedDivision {
  readonly name: string;
  readonly minAge: number;
  readonly maxAge?: number;
  readonly sexRule: SexRule;
  /** Absent means the normal pool. */
  readonly pool?: PlayerPool;
}

const SSTZ_PREFIX = 'SSTZ · ';
const SEX_ORDER: Record<SexRule, number> = { any: 0, male: 1, female: 2 };
const collator = new Intl.Collator('sk');

/** DIV-015 item 8: the name a category is listed with; an SSTZ category is named with its pool first ("SSTZ · Muži"). */
export function poolDivisionName(name: string, pool: PlayerPool = 'regular'): string {
  return pool === 'sstz' ? `${SSTZ_PREFIX}${name}` : name;
}

/**
 * DIV-015 item 8: the normal categories first, then the SSTZ ones, each in the order of DIV-001 item 9 (lower age, then
 * any sex, men, women, then name in Slovak collation). Takes the stored name, not the listed one.
 */
export function compareDivisions(a: ListedDivision, b: ListedDivision): number {
  return (
    Number(a.pool === 'sstz') - Number(b.pool === 'sstz') ||
    a.minAge - b.minAge ||
    SEX_ORDER[a.sexRule] - SEX_ORDER[b.sexRule] ||
    collator.compare(a.name, b.name)
  );
}
