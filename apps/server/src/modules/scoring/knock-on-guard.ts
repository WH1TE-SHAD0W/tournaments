import type { Db } from '../../lib/db.js';
import { ERROR_CODES } from '../../lib/errors.js';
import type { DbTransaction } from '../../lib/events.js';
import type { KnockOnPreview, ResultChange } from '../playoffs/service.js';
import { MatchConflictError } from './match-version.js';

/**
 * The knock-on preview of a result change (SCO-012 item 3, ADM-006 item 2, #415), from the playoffs module. The import
 * is dynamic for the reason advance-bracket.ts gives: the playoffs module imports the scoring service at load time.
 */
export async function previewKnockOn(tx: DbTransaction, change: ResultChange): Promise<KnockOnPreview> {
  const { playoffsService } = await import('../playoffs/service.js');
  return playoffsService.previewResultChange(tx as unknown as Db, change);
}

/**
 * Checks a result change against its knock-on effect before the first write, and returns the preview:
 * - a change that needs later matches reset or replayed is refused with 409 CORRECTION_WINNER_BLOCKED (BRK-005 item 3,
 *   the reset is #429);
 * - a change that alters who advances needs `confirm` (409 KNOCK_ON_CONFIRM_REQUIRED without it), so the caller has
 *   seen the preview first.
 */
export async function guardKnockOn(tx: DbTransaction, change: ResultChange, confirm: boolean | undefined): Promise<KnockOnPreview> {
  const preview = await previewKnockOn(tx, change);
  if (preview.needsReset) throw new MatchConflictError(change.matchId, ERROR_CODES.CORRECTION_WINNER_BLOCKED);
  if (preview.advancesChange && confirm !== true) throw new MatchConflictError(change.matchId, ERROR_CODES.KNOCK_ON_CONFIRM_REQUIRED);
  return preview;
}

/** What the audit entry keeps of a confirmed knock-on: player ids only, never names. */
export function knockOnAudit(preview: KnockOnPreview) {
  if (!preview.advancesChange) return undefined;
  return {
    confirmed: true,
    added: preview.qualifiers.added.map((p) => p.playerId),
    removed: preview.qualifiers.removed.map((p) => p.playerId),
    seedsChanged: preview.qualifiers.seedsChanged,
  };
}
