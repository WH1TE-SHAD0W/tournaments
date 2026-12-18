/**
 * The admin's bracket preview (BRK-004 item 1) and the plan of the matches a confirmed bracket
 * creates (BRK-004 item 3).
 *
 * `previewBracket` builds the bracket in both modes for the same qualifiers, with how many matches
 * each player would play under each (RUL-011 AC4, through `compareModes`), and says whether those
 * counts are the same in both modes (the owner's answer of 17 December 2026: they always are, so
 * the preview shows them once; this is computed, never assumed).
 *
 * `planBracketMatches` turns one bracket into the rows the server stores: one per match, in
 * bracket order, with its stage, round, the players known now and its links by match key. A match
 * whose two players are known is `ready`; the others wait for a winner (or a semi-final loser).
 *
 * Pure: no I/O, clock or randomness. Invalid qualifiers return a typed reason; nothing throws.
 */

import { buildBracket, type Bracket, type BracketMode, type BracketQualifier, type SlotName } from './bracket.js';
import { compareModes, type PlayerComparison } from './bracketCompare.js';

/** The mode the preview opens with (RUL-011 AC2). */
export const DEFAULT_BRACKET_MODE: BracketMode = 'byes';

export const BRACKET_MODES: readonly BracketMode[] = ['byes', 'play_in'];

export type BracketPreviewRefusal =
  /** Fewer than two qualifiers: there is no match to play. */
  | 'too_few_qualifiers'
  /** Seeds are not 1..n each once, or a player id is repeated. */
  | 'invalid_qualifiers';

export interface BracketPreview {
  readonly defaultMode: BracketMode;
  /** The bracket in each mode, for the same qualifiers. */
  readonly brackets: Readonly<Record<BracketMode, Bracket>>;
  /** Players in seed order, with their fewest and most matches under each mode. */
  readonly players: readonly PlayerComparison[];
  /** True when every player's counts are equal in both modes (then the preview shows them once). */
  readonly countsSameInBothModes: boolean;
  /** True when both modes build the same bracket (a power of two qualifiers). */
  readonly sameBracket: boolean;
}

export type BracketPreviewResult =
  | { readonly ok: true; readonly preview: BracketPreview }
  | { readonly ok: false; readonly reason: BracketPreviewRefusal };

function validQualifiers(qualifiers: readonly BracketQualifier[]): boolean {
  const seeds = qualifiers.map((q) => q.seed).sort((a, b) => a - b);
  if (seeds.some((s, i) => s !== i + 1)) return false;
  return new Set(qualifiers.map((q) => q.playerId)).size === qualifiers.length;
}

/** BRK-004 item 1: both modes and the match counts per player; nothing is chosen or saved. */
export function previewBracket(qualifiers: readonly BracketQualifier[]): BracketPreviewResult {
  if (qualifiers.length < 2) return { ok: false, reason: 'too_few_qualifiers' };
  if (!validQualifiers(qualifiers)) return { ok: false, reason: 'invalid_qualifiers' };
  const comparison = compareModes(qualifiers);
  const countsSameInBothModes = comparison.players.every(
    (p) => p.counts.byes.fewest === p.counts.play_in.fewest && p.counts.byes.most === p.counts.play_in.most,
  );
  return {
    ok: true,
    preview: {
      defaultMode: DEFAULT_BRACKET_MODE,
      brackets: { byes: buildBracket(qualifiers, 'byes'), play_in: buildBracket(qualifiers, 'play_in') },
      players: comparison.players,
      countsSameInBothModes,
      sameBracket: comparison.sameBracket,
    },
  };
}

/** One match a confirmed bracket creates (BRK-004 item 3), linked to the others by key. */
export interface PlannedBracketMatch {
  readonly key: string;
  readonly stage: 'play_in' | 'main' | 'third_place';
  /** The bracket's round: 0 for the play-in, 1 to the final for the main bracket; the third-place match has the final's. */
  readonly round: number;
  readonly position: number;
  /** Known now (a seed in the slot); null until a winner (or a semi-final loser) fills it. */
  readonly playerAId: string | null;
  readonly playerBId: string | null;
  /** Both players are known: the match can be dealt into a table queue now. */
  readonly ready: boolean;
  readonly nextMatchKey: string | null;
  readonly nextSlot: SlotName | null;
  readonly loserNextMatchKey: string | null;
  readonly loserNextSlot: SlotName | null;
}

/** BRK-004 item 3: the rows of a bracket, in bracket order (the final last). A bye is no match. */
export function planBracketMatches(bracket: Bracket): PlannedBracketMatch[] {
  return bracket.matches.map((m) => {
    const playerAId = m.slotA.kind === 'seed' ? m.slotA.playerId : null;
    const playerBId = m.slotB.kind === 'seed' ? m.slotB.playerId : null;
    return {
      key: m.key,
      stage: m.stage,
      round: m.round,
      position: m.position,
      playerAId,
      playerBId,
      ready: playerAId !== null && playerBId !== null,
      nextMatchKey: m.nextMatchKey,
      nextSlot: m.nextSlot,
      loserNextMatchKey: m.loserNextMatchKey,
      loserNextSlot: m.loserNextSlot,
    };
  });
}
