/**
 * The standings settings of the tournament (RUL-007 item 2: the points for a win, a played loss and a walkover loss; RUL-008
 * item 2: the order of the ranking criteria). Pure functions, shared by the panel and the tests. The limits mirror the server
 * (`standingsPointsSchema`, `rankingCriterionEnum`); the server stays the check.
 */

import { RANKING_CRITERIA, STORED_RANKING_CRITERIA, resolveRankingCriteria, type RankingCriterion, type StoredRankingCriterion } from '@tournaments/rules';

/**
 * The criteria the server accepts, in their default order (RUL-008 item 1). The admin's decision or a draw is not one of
 * them: it always comes last.
 */
export { RANKING_CRITERIA };
export type { RankingCriterion };

export interface StandingsSettings {
  winPoints: number;
  playedLossPoints: number;
  walkoverLossPoints: number;
  tiebreakOrder: RankingCriterion[];
  /** True when the stored order is not the full list the server ranks by (criteria left out, an old name, or the earlier
   *  default): the screen shows that full list, and the next save writes it. */
  orderPartial: boolean;
}

/** The typed points are text; the order is the list as the admin arranged it. */
export interface StandingsForm {
  winPoints: string;
  playedLossPoints: string;
  walkoverLossPoints: string;
  tiebreakOrder: RankingCriterion[];
}

export type StandingsProblem = 'pointsInvalid' | 'orderInvalid';

export const DEFAULT_STANDINGS: StandingsSettings = {
  winPoints: 2,
  playedLossPoints: 1,
  walkoverLossPoints: 0,
  tiebreakOrder: resolveRankingCriteria(null),
  orderPartial: false,
};

/** A name a stored order may hold, "matches won" (stored before 2026-12-19, read as win percentage) included. */
const isStoredCriterion = (value: unknown): value is StoredRankingCriterion => (STORED_RANKING_CRITERIA as readonly unknown[]).includes(value);

/** The stored settings as the server means them: a missing or broken value is the default (RUL-007 and RUL-008 defaults). */
export function standingsOf(settings: unknown): StandingsSettings {
  const record = settings && typeof settings === 'object' ? (settings as Record<string, unknown>) : {};
  const points = record.standingsPoints && typeof record.standingsPoints === 'object' ? (record.standingsPoints as Record<string, unknown>) : {};
  const whole = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fallback);
  // The server takes any list of the criteria (RUL-008 AC2) and ranks by the full list `resolveRankingCriteria` makes of it
  // (the earlier default reads as today's, "matches won" as win percentage, a shorter list is completed), so the screen
  // shows that list. A list with an
  // unknown value is not a valid order: the default is shown.
  const order = Array.isArray(record.tiebreakOrder) ? record.tiebreakOrder : null;
  // A repeated criterion is dropped, as the server does (`resolveRankingCriteria`); an unknown value makes the list invalid.
  const valid = order !== null && order.length > 0 && order.every(isStoredCriterion);
  const stored = valid ? (order as StoredRankingCriterion[]) : null;
  const tiebreakOrder = resolveRankingCriteria(stored);
  const orderPartial = stored !== null && (stored.length !== tiebreakOrder.length || stored.some((c, i) => c !== tiebreakOrder[i]));
  return {
    winPoints: whole(points.winPoints, DEFAULT_STANDINGS.winPoints),
    playedLossPoints: whole(points.playedLossPoints, DEFAULT_STANDINGS.playedLossPoints),
    walkoverLossPoints: whole(points.walkoverLossPoints, DEFAULT_STANDINGS.walkoverLossPoints),
    tiebreakOrder,
    orderPartial,
  };
}

/** The form as the stored values show it. */
export function toStandingsForm(saved: StandingsSettings): StandingsForm {
  return {
    winPoints: String(saved.winPoints),
    playedLossPoints: String(saved.playedLossPoints),
    walkoverLossPoints: String(saved.walkoverLossPoints),
    tiebreakOrder: [...saved.tiebreakOrder],
  };
}

/** A points value as the server takes it: a whole number from 0 (the server's `int().min(0)`); `undefined` when it is not. */
export function parsePoints(text: string): number | undefined {
  const value = text.trim();
  if (!/^\d+$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : undefined;
}

/** The first problem with the form; `null` when it can be saved. The order must hold each criterion once. */
export function checkStandingsForm(form: StandingsForm): StandingsProblem | null {
  if ([form.winPoints, form.playedLossPoints, form.walkoverLossPoints].some((text) => parsePoints(text) === undefined)) return 'pointsInvalid';
  const distinct = new Set(form.tiebreakOrder);
  if (form.tiebreakOrder.length !== RANKING_CRITERIA.length || distinct.size !== RANKING_CRITERIA.length) return 'orderInvalid';
  return null;
}

/** Moves the criterion at `index` one place up (-1) or down (+1); a move past either end leaves the list as it is. */
export function moveCriterion(order: RankingCriterion[], index: number, direction: -1 | 1): RankingCriterion[] {
  const target = index + direction;
  if (index < 0 || index >= order.length || target < 0 || target >= order.length) return [...order];
  const next = [...order];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/**
 * The settings the admin changed, as the server patch takes them: only the points that differ and the order if it differs.
 * `null` when nothing changed.
 */
export function standingsPatch(saved: StandingsSettings, form: StandingsForm): Record<string, unknown> | null {
  if (checkStandingsForm(form) !== null) return null;
  const points: Record<string, number> = {};
  const winPoints = parsePoints(form.winPoints) as number;
  const playedLossPoints = parsePoints(form.playedLossPoints) as number;
  const walkoverLossPoints = parsePoints(form.walkoverLossPoints) as number;
  if (winPoints !== saved.winPoints) points.winPoints = winPoints;
  if (playedLossPoints !== saved.playedLossPoints) points.playedLossPoints = playedLossPoints;
  if (walkoverLossPoints !== saved.walkoverLossPoints) points.walkoverLossPoints = walkoverLossPoints;
  const patch: Record<string, unknown> = {};
  if (Object.keys(points).length > 0) patch.standingsPoints = points;
  // A partial stored order is sent whole on the next save, even if the admin changed nothing else.
  if (saved.orderPartial || form.tiebreakOrder.some((criterion, index) => criterion !== saved.tiebreakOrder[index])) {
    patch.tiebreakOrder = [...form.tiebreakOrder];
  }
  return Object.keys(patch).length === 0 ? null : patch;
}
