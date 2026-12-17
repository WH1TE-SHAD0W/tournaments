import type { DivisionFormatRecord } from './setup-api';
import type { TableRow } from './tables-model';

export type LifecycleStatus = 'Draft' | 'Running' | 'Completed';
export type LifecycleKind = 'start' | 'complete';

/** The status a change of this kind leaves the tournament in. */
export const TARGET_STATUS: Record<LifecycleKind, LifecycleStatus> = { start: 'Running', complete: 'Completed' };

/** The status a change of this kind needs before it, as the server checks it. */
export const SOURCE_STATUS: Record<LifecycleKind, LifecycleStatus> = { start: 'Draft', complete: 'Running' };

/** The facts the screen has, each one only when it was read: `null` means not read yet, so no warning is shown for it. */
export interface LifecycleFacts {
  tables: TableRow[] | null;
  refereePinSet: boolean;
  divisions: DivisionFormatRecord[] | null;
}

/**
 * What still looks unfinished before a start (ADM-002 item 2). A warning only: the server does not block the start. A fact that
 * was not read is left out. Returns message keys in the `setup.lifecycle.missing` namespace.
 */
export type MissingKey = 'noTables' | 'noPin' | 'noDivisionStarted';

export function startMissing(facts: LifecycleFacts): MissingKey[] {
  const missing: MissingKey[] = [];
  if (facts.tables !== null && facts.tables.length === 0) missing.push('noTables');
  if (!facts.refereePinSet) missing.push('noPin');
  if (facts.divisions !== null && !facts.divisions.some((division) => division.stage !== 'pool')) missing.push('noDivisionStarted');
  return missing;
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
