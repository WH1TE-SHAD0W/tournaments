import { previewBracket } from '@tournaments/rules';
import type { BracketPreviewView, PlayerRef, QualifiersView } from '../playoffs-api';

// Synthetic names from docs/05-slovak.md; no real player data.
const NAMES = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová', 'Ján Varga', 'Katarína Molnárová'];

const groupOf = (i: number) => (i % 2 === 0 ? { groupId: 'g-a', groupName: 'Skupina A' } : { groupId: 'g-b', groupName: 'Skupina B' });

export const player = (i: number): PlayerRef => ({ playerId: `p-${i + 1}`, name: NAMES[i]!, ...groupOf(i), withdrawn: false });

/** A settled division with `n` qualifiers in seed order (seed i+1 is NAMES[i]). */
export function settledView(n = 6): QualifiersView {
  return {
    divisionId: 'div-a',
    rule: { mode: 'per_group', count: n / 2 },
    status: 'settled',
    complete: true,
    unfinishedMatches: 0,
    qualifiersFinal: true,
    seedsFinal: true,
    qualifiers: Array.from({ length: n }, (_, i) => ({ ...player(i), seed: i + 1, seedTo: i + 1, seedFinal: true, position: Math.floor(i / 2) + 1 })),
    cutLine: {
      total: n,
      groups: [
        { groupId: 'g-a', groupName: 'Skupina A', size: 4, qualifying: n / 2, undecided: 0 },
        { groupId: 'g-b', groupName: 'Skupina B', size: 4, qualifying: n / 2, undecided: 0 },
      ],
    },
    seedTies: [],
    groupTies: [],
    lastSpotTie: null,
  };
}

/** Five go through, and players 6 and 7 are tied for the last spot; the criterion left them level. */
export function tiedView(): QualifiersView {
  const base = settledView(6);
  const tied = [player(5), player(6)];
  return {
    ...base,
    status: 'ties_to_settle',
    qualifiersFinal: false,
    seedsFinal: false,
    rule: { mode: 'total', count: 6 },
    qualifiers: base.qualifiers.slice(0, 5),
    cutLine: { ...base.cutLine, total: 5 },
    lastSpotTie: {
      position: 3,
      spots: 1,
      players: tied,
      criterion: { status: 'still_tied', stillTied: { players: tied, spots: 1 }, otherLevelRanks: false },
      decider: null,
    },
  };
}

/** RUL-010 item 5: two players of Skupina B and three of Skupina A are level across the cut; Lucia Szabová goes through. */
export function groupTiedView(): QualifiersView {
  const base = settledView(6);
  return {
    ...base,
    status: 'ties_to_settle',
    qualifiersFinal: false,
    seedsFinal: false,
    qualifiers: [{ ...base.qualifiers[3]!, seed: 1, seedTo: 1 }],
    cutLine: { ...base.cutLine, total: 1 },
    drawPending: false,
    settledGroupTies: [],
    groupTies: [
      { groupId: 'g-b', groupName: 'Skupina B', players: [player(5), player(7)], positionFrom: 2, positionTo: 3, spots: 1, heldBack: true, decider: null },
      { groupId: 'g-a', groupName: 'Skupina A', players: [player(0), player(2), player(4)], positionFrom: 1, positionTo: 3, spots: 2, heldBack: true, decider: null },
    ],
  };
}

/** The preview the server sends for a settled view: both brackets from the rules package, as the server builds them. */
export function previewFor(view: QualifiersView): BracketPreviewView {
  const qualifiers = view.qualifiers.map((q) => ({ seed: q.seed, playerId: q.playerId, name: q.name, groupId: q.groupId, groupName: q.groupName }));
  const empty: BracketPreviewView = {
    divisionId: view.divisionId,
    status: view.status,
    canConfirm: false,
    blocker: null,
    defaultMode: 'byes',
    version: null,
    qualifiers: [],
    countsSameInBothModes: null,
    players: [],
    brackets: null,
  };
  if (view.status === 'confirmed') return { ...empty, blocker: 'confirmed' };
  if (view.status !== 'settled') return { ...empty, blocker: 'not_settled' };
  const built = previewBracket(qualifiers.map((q) => ({ seed: q.seed, playerId: q.playerId, groupId: q.groupId })));
  if (!built.ok) return { ...empty, qualifiers, blocker: built.reason };
  return {
    ...empty,
    canConfirm: true,
    version: '0123456789abcdef0123456789abcdef',
    qualifiers,
    countsSameInBothModes: built.preview.countsSameInBothModes,
    players: [...built.preview.players],
    brackets: { byes: built.preview.brackets.byes, play_in: built.preview.brackets.play_in },
  };
}
