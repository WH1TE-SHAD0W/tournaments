import type { TFunction } from 'i18next';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';

/** The refusal reasons of merge.ts (REG-004 AC2). */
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

/** The refusals that name matches in the way (merge.ts gives their ids); only these show a count. */
const COUNTED_REASONS: readonly MergeReason[] = ['PLAYER_IN_PLAY', 'MATCH_CONFLICT'];

/** What a merge attempt came to, as the screen states it. `unknown`: the save is not known (the screen sends it again). */
export type MergeFailure =
  | { kind: 'refused'; reason: MergeReason; matchCount: number }
  | { kind: 'gone' }
  | { kind: 'session' }
  | { kind: 'unknown' }
  | { kind: 'failed'; code: string };

export type MergeOutcome = { kind: 'merged'; keptId: string; movedMatches: number; movedMembership: boolean } | MergeFailure;

function isMergeReason(value: string | undefined): value is MergeReason {
  return value !== undefined && (MERGE_REASONS as readonly string[]).includes(value);
}

/**
 * The outcome of a merge request that threw. No answer at all is unknown; so is a gateway failure, a 520 and above, a
 * rate limit, a request still running with its id, and a 409 CONFLICT that names no reason (the id was not accepted,
 * so nothing is known about the save). A refusal names its reason; a 404 says one record is gone; a 401 ends the session.
 */
export function mergeOutcomeOfError(error: unknown): MergeOutcome {
  if (error instanceof RpcNetworkError) return { kind: 'unknown' };
  if (!(error instanceof RpcError)) return { kind: 'failed', code: 'INTERNAL_ERROR' };
  const status: number = error.status;
  const code: string = error.code;
  if (status === 409 && isMergeReason(error.reason)) {
    return { kind: 'refused', reason: error.reason, matchCount: error.matchIds?.length ?? 0 };
  }
  if (status === 409 && (code === 'REQUEST_IN_PROGRESS' || (code === 'CONFLICT' && error.reason === undefined))) return { kind: 'unknown' };
  if (status === 404) return { kind: 'gone' };
  if (status === 401) return { kind: 'session' };
  if (status === 429 || status === 502 || status === 503 || status === 504 || status >= 520) return { kind: 'unknown' };
  return { kind: 'failed', code };
}

/** The registration time as the screen shows it, in the language of the screen; `null` when the record has none. */
export function registeredText(createdAt: string | null, language: string): string | null {
  const when = createdAt ? new Date(createdAt) : null;
  if (!when || Number.isNaN(when.getTime())) return null;
  return when.toLocaleString(language || 'sk', { dateStyle: 'short', timeStyle: 'short' });
}

/** The Slovak text of a refusal or failure, with the next step the admin can take in this app. */
export function mergeFailureText(failure: MergeFailure, t: TFunction<'players'>): string {
  switch (failure.kind) {
    case 'refused': {
      const text = t(`duplicates.refusal.${failure.reason}`);
      if (COUNTED_REASONS.includes(failure.reason) && failure.matchCount > 0) {
        return `${text} ${t('duplicates.refusal.matchCount', { count: failure.matchCount })}`;
      }
      return text;
    }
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

/** The record's name with its registration time, so two records of the same name stay apart. */
export function recordLabel(record: { name: string; when: string | null }, t: TFunction<'players'>): string {
  return record.when ? t('duplicates.recordLabel', { name: record.name, when: record.when }) : t('duplicates.recordNoTime', { name: record.name });
}
