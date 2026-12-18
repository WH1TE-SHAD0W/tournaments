import { groupStageState } from '@tournaments/rules';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { ComputeInput } from './compute.js';

/**
 * BRK-001 item 1: while a division's group stage is not complete, the `field` of the confirmation's 409 `INVALID_STATE`
 * refusal and the bracket preview's `blocker`.
 */
export const GROUP_STAGE_INCOMPLETE = 'group_stage_incomplete' as const;

/**
 * BRK-001 item 1: whether a division's group stage is complete, for the admin. `complete` is true when the division
 * has group matches and every one is completed, walked over, retired or cancelled (`groupStageState` in
 * `packages/rules`). `bracketOpen` says whether the bracket preview can be opened: the stage is complete, or the
 * bracket is already confirmed (stage `playoffs` or `completed`). Ids and counts only.
 */
export interface GroupStageView {
  divisionId: string;
  stage: string;
  complete: boolean;
  totalMatches: number;
  unfinishedMatches: number;
  bracketOpen: boolean;
}

const confirmedStage = (stage: string) => stage === 'playoffs' || stage === 'completed';

/** The view from one read of the division (the group matches `load` already reads). Pure. */
export function groupStageOf(input: Pick<ComputeInput, 'division' | 'matches'>): GroupStageView {
  const state = groupStageState(input.matches);
  return {
    divisionId: input.division.id,
    stage: input.division.stage,
    ...state,
    bracketOpen: state.complete || confirmedStage(input.division.stage),
  };
}

/** Refuses (409 `INVALID_STATE`, field `group_stage_incomplete`) while the bracket cannot be opened yet. */
export function assertBracketOpen(input: Pick<ComputeInput, 'division' | 'matches'>): void {
  if (!groupStageOf(input).bracketOpen) throw new AppError(409, ERROR_CODES.INVALID_STATE, GROUP_STAGE_INCOMPLETE);
}
