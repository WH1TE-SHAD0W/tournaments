import { computeQualifiers, skipsBracketOf, type ComputeInput, type QualifiersView } from '../playoffs/service.js';
import type { PublicStandings } from './schemas.js';

export type PublicQualifiers = PublicStandings['divisions'][number]['qualifiers'];

/**
 * DSH-004 AC2, BRK-002 item 2: who goes through and who waits on a tie, for the public cut line. The rules
 * package decides (RUL-009, RUL-010) through the playoffs computation; the public answer carries only the rule,
 * a coarse status and player ids, never the admin's decider, seeds or draw.
 * - `final`: the qualifiers are settled (the seed order may still wait on a draw, which the public does not see);
 * - `tie`: a tie for the last spot, or a group tie held back, waits for the organisers (BRK-003);
 * - `provisional`: group matches are still to play, so the line follows the table as it stands;
 * - `none`: no locked group, a division of one group without a bracket, or nothing the rules can compute.
 * After the bracket is confirmed the qualifiers are the players of the division's playoff matches.
 */
export function publicQualifiers(input: ComputeInput): PublicQualifiers {
  const { stage } = input.division;
  const none = { mode: input.division.qualifiersMode, count: input.division.qualifiersCount, everyone: false, status: 'none' as const, qualified: [], tied: [] };
  // DIV-005 item 4: without a bracket nobody goes through; the group standings are the final placings. A division
  // completed that way has no playoff match; one whose bracket is confirmed keeps it whatever its players do later.
  if (stage === 'completed' ? input.bracketPlayers.size === 0 : stage !== 'playoffs' && skipsBracketOf(input)) return none;
  let view: QualifiersView;
  try {
    view = computeQualifiers(input).view;
  } catch {
    // A rule the groups cannot meet must not take the standings down with it: no line rather than no tab.
    return none;
  }
  // BRK-002 item 4: for one group with a bracket the number that really advances, and whether that is everyone.
  const rule = { ...view.rule, everyone: view.everyone };
  if (view.status === 'confirmed') {
    return { ...rule, status: 'final', qualified: [...input.bracketPlayers].sort(), tied: [] };
  }
  if (view.status === 'no_groups') return { ...rule, status: 'none', qualified: [], tied: [] };
  const qualified = view.qualifiers.map((q) => q.playerId);
  const inSet = new Set(qualified);
  const tied = new Set<string>();
  const t = view.lastSpotTie;
  if (t && t.decider?.status !== 'settled') for (const p of t.players) tied.add(p.playerId);
  for (const g of view.groupTies) if (g.heldBack) for (const p of g.players) tied.add(p.playerId);
  for (const id of inSet) tied.delete(id);
  const status: PublicQualifiers['status'] =
    view.status === 'provisional' ? 'provisional' : view.status === 'ties_to_settle' || tied.size > 0 ? 'tie' : 'final';
  return { ...rule, status, qualified, tied: [...tied].sort() };
}
