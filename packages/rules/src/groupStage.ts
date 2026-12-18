/**
 * BRK-001 item 1: whether a division's group stage is complete. A group match counts as finished once it is
 * completed, walked over, retired or cancelled; the stage is complete when it has at least one group match and
 * every one of them is finished. Pure: no I/O, no clock, no randomness (ADR 0005).
 */

/** The statuses that end a group match (SCO: finished, walkover, retirement; an admin cancellation). */
export const GROUP_MATCH_END_STATES = ['completed', 'walkover', 'retired', 'cancelled'] as const;
export type GroupMatchEndState = (typeof GROUP_MATCH_END_STATES)[number];

export interface GroupStageState {
  /** True when there is at least one group match and every group match is finished. */
  complete: boolean;
  /** How many group matches the division has. */
  totalMatches: number;
  /** How many of them are not finished yet (scheduled, called, in play or any other status). */
  unfinishedMatches: number;
}

const END = new Set<string>(GROUP_MATCH_END_STATES);

/** True when the status ends a group match. */
export function isGroupMatchFinished(status: string): boolean {
  return END.has(status);
}

/**
 * The state of a division's group stage from its group matches' statuses. With no group match (no group locked yet)
 * the stage is not complete: there is nothing to qualify from.
 */
export function groupStageState(matches: ReadonlyArray<{ status: string }>): GroupStageState {
  const unfinishedMatches = matches.filter((m) => !isGroupMatchFinished(m.status)).length;
  return { complete: matches.length > 0 && unfinishedMatches === 0, totalMatches: matches.length, unfinishedMatches };
}
