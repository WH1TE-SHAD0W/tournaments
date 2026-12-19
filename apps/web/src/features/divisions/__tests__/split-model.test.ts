import { describe, it, expect } from 'vitest';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import type { AdminDivision } from '../divisions-model';
import {
  acceptAssignments,
  acceptOutcome,
  afterAccept,
  isStale,
  basisOf,
  buildReview,
  countsByDivision,
  reasonOf,
  refusalOf,
  type SplitPlayer,
  type SuggestionReply,
} from '../split-model';

// Synthetic data only: Slovak sample names from docs/05-slovak.md.
const division = (id: string, name: string, minAge: number, maxAge: number, sexRule: AdminDivision['sexRule'], stage = 'pool'): AdminDivision => ({
  id,
  name,
  minAge,
  maxAge,
  sexRule,
  stage: stage as AdminDivision['stage'],
});
const deti = division('d-deti', 'Deti', 0, 17, 'any');
const muzi = division('d-muzi', 'Muži 18–35', 18, 35, 'male');
const zeny = division('d-zeny', 'Ženy', 18, 120, 'female');
const divisions = [deti, muzi, zeny];

const player = (id: string, name: string, age: number | null, sex: string | null, divisionId: string | null = null, extra: Partial<SplitPlayer> = {}): SplitPlayer => ({
  id,
  name,
  age,
  sex,
  status: 'active',
  divisionId,
  divisionManual: false,
  ...extra,
});

const players = [
  player('p-jozef', 'Jozef Horváth', 25, 'M'),
  player('p-dusan', 'Dušan Hudák', 30, 'male'),
  player('p-lubomir', 'Ľubomír Baláž', 22, 'M'),
  player('p-maria', 'Mária Kováčová', 40, 'F'),
  player('p-zuzana', 'Zuzana Lukáčová', null, 'F'),
  player('p-tomas', 'Tomáš Greguš', null, null),
  player('p-ivana', 'Ivana Mikulová', 15, 'F'),
];

const suggestion: SuggestionReply = {
  assignments: [
    { playerId: 'p-jozef', divisionId: 'd-muzi' },
    { playerId: 'p-dusan', divisionId: 'd-muzi' },
    { playerId: 'p-lubomir', divisionId: 'd-muzi' },
    { playerId: 'p-maria', divisionId: 'd-zeny' },
    { playerId: 'p-ivana', divisionId: 'd-deti' },
  ],
  counts: [
    { divisionId: 'd-deti', count: 1 },
    { divisionId: 'd-muzi', count: 3 },
    { divisionId: 'd-zeny', count: 1 },
  ],
  unplaced: ['p-zuzana', 'p-tomas'],
  flagged: ['d-deti', 'd-zeny'],
};

describe('DIV-002 AC1: the suggestion covers the pool and shows the count per division', () => {
  it('DIV-002 AC1: every suggested player is in the review with the division the rules give, and the counts match', () => {
    const review = buildReview(suggestion, players, divisions);
    const byId = new Map(review.rows.map((row) => [row.playerId, row]));
    expect(byId.get('p-jozef')?.suggested).toBe('d-muzi');
    expect(byId.get('p-maria')?.suggested).toBe('d-zeny');
    expect(byId.get('p-ivana')?.suggested).toBe('d-deti');
    expect(review.rows).toHaveLength(7);
    const counts = afterAccept(review);
    expect(counts.find((c) => c.divisionId === 'd-muzi')?.suggested).toBe(3);
    expect(counts.find((c) => c.divisionId === 'd-zeny')?.suggested).toBe(1);
  });

  it('DIV-002 AC1: a division the suggestion does not list as open is no target', () => {
    const started = [division('d-deti', 'Deti', 0, 17, 'any', 'started'), muzi, zeny];
    const review = buildReview({ ...suggestion, counts: suggestion.counts.filter((c) => c.divisionId !== 'd-deti') }, players, started);
    expect(review.targets.map((d) => d.id)).not.toContain('d-deti');
  });

  it('DIV-002 AC1: an unplaced player gets a reason the app can tell truthfully: missing age, missing sex, closed division or no fit', () => {
    const closedMuzi = division('d-muzi', 'Muži', 18, 35, 'male', 'started');
    expect(reasonOf(players[4], divisions)).toBe('missingAge');
    expect(reasonOf(players[5], divisions)).toBe('missingAgeAndSex');
    expect(reasonOf(player('p-x', 'Test Hráč', 30, null), divisions)).toBe('missingSex');
    expect(reasonOf(player('p-y', 'Test Hráč', 30, 'M'), [closedMuzi])).toBe('closedOnly');
    expect(reasonOf(player('p-z', 'Test Hráč', 70, 'M'), [zeny])).toBe('noFit');
  });
});

describe('DIV-002 AC2: the admin changes, leaves out or ignores; only the accepted rows are sent', () => {
  it('DIV-002 AC2: a left-out player is not sent, and a changed choice is sent with manual true', () => {
    const review = buildReview(suggestion, players, divisions);
    const rows = review.rows.map((row) => {
      if (row.playerId === 'p-dusan') return { ...row, chosen: 'd-deti' };
      if (row.playerId === 'p-lubomir') return { ...row, chosen: null };
      return row;
    });
    const sent = acceptAssignments(rows);
    expect(sent.find((a) => a.playerId === 'p-lubomir')).toBeUndefined();
    expect(sent.find((a) => a.playerId === 'p-dusan')).toEqual({ playerId: 'p-dusan', divisionId: 'd-deti', manual: true });
    expect(sent.find((a) => a.playerId === 'p-jozef')).toEqual({ playerId: 'p-jozef', divisionId: 'd-muzi', manual: false });
  });

  it('DIV-002 AC2: an unplaced player the admin places by hand is sent as manual', () => {
    const review = buildReview(suggestion, players, divisions);
    const rows = review.rows.map((row) => (row.playerId === 'p-tomas' ? { ...row, chosen: 'd-muzi' } : row));
    expect(acceptAssignments(rows)).toContainEqual({ playerId: 'p-tomas', divisionId: 'd-muzi', manual: true });
  });

  it('DIV-002 AC2: a review with every player left out sends nothing', () => {
    const review = buildReview(suggestion, players, divisions);
    expect(acceptAssignments(review.rows.map((row) => ({ ...row, chosen: null })))).toEqual([]);
  });

  it('DIV-002 AC2: a review goes stale when one of its own rows or its open divisions changes', () => {
    const review = buildReview(suggestion, players, divisions);
    const closedSuggestion = { ...suggestion, counts: suggestion.counts.filter((c) => c.divisionId !== 'd-muzi') };
    expect(isStale(review, closedSuggestion, players)).toBe(true);
    expect(isStale(review, suggestion, players.filter((p) => p.id !== 'p-jozef'))).toBe(true);
    expect(isStale(review, suggestion, players.map((p) => (p.id === 'p-dusan' ? { ...p, divisionId: 'd-deti' } : p)))).toBe(true);
    expect(basisOf(review.rows, review.targets, suggestion, players)).toBe(review.basis);
  });

  it('DIV-002 AC2: an unrelated waiting player or an unrelated edit does not make the review stale', () => {
    const review = buildReview(suggestion, players, divisions);
    const waiting = player('p-waiting', 'Peter Mäsiar', 20, 'M', null, { status: 'waitlist' });
    const renamed = players.map((p) => (p.id === 'p-tomas' ? { ...p, name: 'Tomáš Greguš ml.' } : p));
    expect(isStale(review, suggestion, [...players, waiting])).toBe(false);
    expect(isStale(review, suggestion, renamed)).toBe(false);
  });

  it('DIV-002 AC4: the counts of a review come from its snapshot; a player placed later is not counted twice', () => {
    const review = buildReview(suggestion, players, divisions);
    const before = afterAccept(review).find((c) => c.divisionId === 'd-muzi');
    const laterPlaced = players.map((p) => (p.id === 'p-maria' ? { ...p, divisionId: 'd-muzi' } : p));
    expect(afterAccept(review).find((c) => c.divisionId === 'd-muzi')).toEqual(before);
    // Mária is no longer waiting: her row is gone, so the review is stale, and its counts still come from the snapshot.
    expect(isStale(review, suggestion, laterPlaced)).toBe(true);
  });
});

describe('DIV-002 AC3: the outcome shows what the server proves; a manual move is skipped, not overwritten', () => {
  it('DIV-002 AC3: the outcome counts the assigned, the skipped by hand and the rest the server left as they were', () => {
    expect(acceptOutcome(5, { assignedCount: 3, skippedManual: ['p-a'] })).toEqual({ assigned: 3, skipped: 1, kept: 1 });
    expect(acceptOutcome(2, { assignedCount: 2, skippedManual: [] })).toEqual({ assigned: 2, skipped: 0, kept: 0 });
  });

  it('DIV-002 AC3: the counts after an accept come from the current players, manual moves included', () => {
    const after = countsByDivision([...players, player('p-new', 'Test Hráč', 20, 'M', 'd-muzi', { divisionManual: true })], divisions);
    expect(after.find((c) => c.divisionId === 'd-muzi')?.active).toBe(1);
  });
});

describe('DIV-002 AC4: a division with fewer than 3 players after accepting is flagged for a merge', () => {
  it('DIV-002 AC4: the flag counts what the division has after accepting, including players it already had', () => {
    const existing = [player('p-old-1', 'Peter Mäsiar', 25, 'M', 'd-muzi'), player('p-old-2', 'Juraj Kollár', 27, 'M', 'd-muzi')];
    const review = buildReview({ ...suggestion, assignments: [{ playerId: 'p-jozef', divisionId: 'd-muzi' }], unplaced: [], counts: [{ divisionId: 'd-muzi', count: 1 }, { divisionId: 'd-deti', count: 0 }, { divisionId: 'd-zeny', count: 0 }] }, [...players, ...existing], divisions);
    const muziCount = afterAccept(review).find((c) => c.divisionId === 'd-muzi');
    expect(muziCount).toMatchObject({ suggested: 1, existing: 2, after: 3, small: false });
    const deticount = afterAccept(review).find((c) => c.divisionId === 'd-deti');
    expect(deticount).toMatchObject({ suggested: 0, after: 0, small: true });
  });
});

describe('DIV-002 AC2-3: every refusal of an accept has its own text, and the list is read again', () => {
  it('DIV-002 AC2: a division started meanwhile (409 MATCH_LOCKED) says so and reads the list again', () => {
    expect(refusalOf(new RpcError(409, 'MATCH_LOCKED'))).toEqual({ key: 'locked', refresh: true });
  });

  it('DIV-002 AC2: a player or division that is gone (404) reads the list again', () => {
    expect(refusalOf(new RpcError(404, 'NOT_FOUND', 'assignments'))).toEqual({ key: 'notFound', code: 'NOT_FOUND', refresh: true });
  });

  it('DIV-002 AC3: a player withdrawn meanwhile (400 on assignments) reads the list again', () => {
    expect(refusalOf(new RpcError(400, 'VALIDATION_ERROR', 'assignments'))).toEqual({ key: 'withdrawn', refresh: true });
  });

  it('DIV-002 AC2: an ended session asks for the sign-in and does not read the list', () => {
    expect(refusalOf(new RpcError(401, 'UNAUTHORIZED'))).toEqual({ key: 'session', refresh: false });
  });

  it('DIV-002 AC2: no answer (a lost connection) is its own text, and the list is read again so the admin sees what was stored', () => {
    expect(refusalOf(new RpcNetworkError(false))).toEqual({ key: 'noAnswer', refresh: true });
    expect(refusalOf(new RpcNetworkError(true))).toEqual({ key: 'noAnswer', refresh: true });
  });

  it('DIV-002 AC2: any other refusal shows the server code and reads the list again', () => {
    expect(refusalOf(new RpcError(500, 'INTERNAL_ERROR'))).toEqual({ key: 'other', code: 'INTERNAL_ERROR', refresh: true });
  });
});

describe('DIV-002 AC5: a player who fits two divisions is flagged in the review (#1114)', () => {
  it('DIV-002 AC5: the rows of the players the server lists in fitsTwo carry the flag; the others do not', () => {
    const review = buildReview({ ...suggestion, fitsTwo: ['p-dusan'] }, players, divisions);
    expect(review.rows.find((row) => row.playerId === 'p-dusan')?.fitsTwo).toBe(true);
    expect(review.rows.find((row) => row.playerId === 'p-jozef')?.fitsTwo).toBe(false);
  });

  it('DIV-002 AC5: an answer without fitsTwo (an older server) flags nobody', () => {
    expect(buildReview(suggestion, players, divisions).rows.every((row) => !row.fitsTwo)).toBe(true);
  });
});
