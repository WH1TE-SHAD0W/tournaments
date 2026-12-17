import type { TFunction } from 'i18next';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import type { MergeAnswer } from './duplicates-api';

/** The refusal reasons of merge.ts (REG-004 AC2), in the order the server checks them. */
export const MERGE_REASONS = [
  'PLAYER_IN_PLAY',
  'BOTH_IN_GROUPS',
  'GROUP_LOCKED',
  'DIVISIONS_DIFFER',
  'FINAL_PLACING_SET',
  'KEPT_PLAYER_NOT_ACTIVE',
  'MATCH_CONFLICT',
  'NOT_A_DUPLICATE',
] as const;
export type MergeReason = (typeof MERGE_REASONS)[number];

/** What a merge attempt came to, as the screen states it. `unknown`: no answer, so the save is not known. */
export type MergeFailure =
  | { kind: 'refused'; reason: MergeReason; matchCount: number }
  | { kind: 'gone' }
  | { kind: 'session' }
  | { kind: 'unknown' }
  | { kind: 'failed'; code: string };

export type MergeOutcome = { kind: 'merged'; keptId: string; movedMatches: number; movedMembership: boolean } | MergeFailure;

/** Statuses after which the save is not known: a gateway failure (the server may have done the work). */
const UNKNOWN_STATUSES = new Set([502, 503, 504]);

function isMergeReason(value: string | undefined): value is MergeReason {
  return value !== undefined && (MERGE_REASONS as readonly string[]).includes(value);
}

/** The outcome of an answer the server gave (a refusal, a 404, a 401, or a merged answer). */
export function mergeOutcomeOf(answer: MergeAnswer): MergeOutcome {
  if (answer.kind === 'merged') {
    return { kind: 'merged', keptId: answer.keptId, movedMatches: answer.movedMatches, movedMembership: answer.movedMembership };
  }
  if (answer.status === 409 && isMergeReason(answer.reason)) {
    return { kind: 'refused', reason: answer.reason, matchCount: answer.matchCount };
  }
  if (answer.status === 404) return { kind: 'gone' };
  if (answer.status === 401) return { kind: 'session' };
  // The same request with the same id is in progress, or the answer was cut off: not known yet.
  if (answer.code === 'REQUEST_IN_PROGRESS' || UNKNOWN_STATUSES.has(answer.status) || answer.status >= 520) return { kind: 'unknown' };
  return { kind: 'failed', code: answer.code };
}

/** The outcome of a request that threw: no answer at all is unknown; a typed error is read as its status and code. */
export function mergeOutcomeOfError(error: unknown): MergeOutcome {
  if (error instanceof RpcNetworkError) return { kind: 'unknown' };
  if (error instanceof RpcError) {
    return mergeOutcomeOf({ kind: 'answer', status: error.status, code: error.code, matchCount: 0 });
  }
  return { kind: 'failed', code: 'INTERNAL_ERROR' };
}

/** The Slovak text of a refusal or failure, with the next step the admin can take in this app. */
export function mergeFailureText(failure: MergeFailure, t: TFunction<'players'>): string {
  switch (failure.kind) {
    case 'refused':
      if (failure.reason === 'PLAYER_IN_PLAY') {
        return `${t('duplicates.refusal.PLAYER_IN_PLAY')} ${t('duplicates.refusal.matchCount', { count: failure.matchCount })}`;
      }
      return t(`duplicates.refusal.${failure.reason}`);
    case 'gone':
      return t('duplicates.refusal.gone');
    case 'session':
      return t('duplicates.refusal.session');
    case 'unknown':
      return t('duplicates.refusal.unknown');
    case 'failed':
      return `${t('duplicates.refusal.failed')} ${translateErrorCode(failure.code as Parameters<typeof translateErrorCode>[0])}`;
  }
}

/** True when the pairs on screen must be read again: every answer that may have changed a record. */
export function needsRefresh(failure: MergeFailure): boolean {
  return failure.kind !== 'session';
}
