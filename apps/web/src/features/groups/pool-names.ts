import type { AdminDivision } from '../divisions/divisions-model';

/**
 * DIV-015 item 8 on the groups page: the normal categories first, then the SSTZ ones, each in the given order, and an
 * SSTZ category named with its pool first (`sstzName`).
 */
export function byPool<D extends Pick<AdminDivision, 'name' | 'pool'>>(divisions: readonly D[], sstzName: (name: string) => string): D[] {
  const sstz = divisions.filter((division) => division.pool === 'sstz');
  return [...divisions.filter((division) => division.pool !== 'sstz'), ...sstz.map((division) => ({ ...division, name: sstzName(division.name) }))];
}
