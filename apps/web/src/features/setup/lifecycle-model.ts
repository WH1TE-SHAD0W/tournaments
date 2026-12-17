import type { DivisionFormatRecord } from './setup-api';
import type { TableRow } from './tables-model';

export type LifecycleStatus = 'Draft' | 'Running' | 'Completed';
export type LifecycleKind = 'start' | 'complete';

/** The status a change of this kind leaves the tournament in. */
export const TARGET_STATUS: Record<LifecycleKind, LifecycleStatus> = { start: 'Running', complete: 'Completed' };

/** The status a change of this kind needs before it, as the server checks it. */
export const SOURCE_STATUS: Record<LifecycleKind, LifecycleStatus> = { start: 'Draft', complete: 'Running' };

/** The fewest tables an event has (TAB-001; the tables panel keeps the same floor). */
export const MIN_TABLES = 4;

/** Tables still missing to reach the floor: 0 when there are enough. */
export function missingTables(count: number): number {
  return Math.max(0, MIN_TABLES - count);
}

/**
 * The facts the screen has, each one only when it was read in this check: `null` means it was not read (the read failed or
 * has not run yet). A `null` is never shown as "nothing missing"; see `uncheckedFacts`.
 */
export interface LifecycleFacts {
  tables: TableRow[] | null;
  /** From the record read again in the check; `null` when that read failed. */
  refereePinSet: boolean | null;
  divisions: DivisionFormatRecord[] | null;
}

export type Missing = { key: 'tables'; count: number } | { key: 'noPin' } | { key: 'noDivisionStarted' };

/**
 * What still looks unfinished before a start (ADM-002 item 2). A warning only: the server does not block the start. Only the facts
 * that were read take part; `uncheckedFacts` names the ones that were not.
 */
export function startMissing(facts: LifecycleFacts): Missing[] {
  const missing: Missing[] = [];
  if (facts.tables !== null) {
    const count = missingTables(facts.tables.length);
    if (count > 0) missing.push({ key: 'tables', count });
  }
  if (facts.refereePinSet === false) missing.push({ key: 'noPin' });
  if (facts.divisions !== null && !facts.divisions.some((division) => division.stage !== 'pool')) missing.push({ key: 'noDivisionStarted' });
  return missing;
}

/** The facts a change of this kind depends on for its warnings that were not read in this check. */
export type UncheckedFact = 'tables' | 'divisions' | 'setup';

export function uncheckedFacts(facts: LifecycleFacts, kind: LifecycleKind): UncheckedFact[] {
  const unchecked: UncheckedFact[] = [];
  if (kind === 'start') {
    if (facts.tables === null) unchecked.push('tables');
    if (facts.refereePinSet === null) unchecked.push('setup');
  }
  if (facts.divisions === null) unchecked.push('divisions');
  return unchecked;
}

/**
 * What is still open before a completion: the divisions that are not completed. Matches are not counted here: the admin screens
 * have no cheap read of the open matches (reported as a server gap), so that fact is left out. Returns the number of open divisions,
 * or `null` when the divisions were not read.
 */
export function openDivisionCount(facts: LifecycleFacts): number | null {
  if (facts.divisions === null) return null;
  return facts.divisions.filter((division) => division.stage !== 'completed').length;
}

/**
 * Whether a refused change means the other admin already did what this one asked for (the status is the target), or moved it on
 * to another status. The screen reads the record again and says which one it was.
 */
export function refusedOutcome(kind: LifecycleKind, current: LifecycleStatus): 'alreadyDone' | 'changed' {
  return current === TARGET_STATUS[kind] ? 'alreadyDone' : 'changed';
}
