import { describe, expect, it } from 'vitest';
import {
  createMatchScoreState,
  addPoint,
  confirmSet,
  isSetFinished,
  matchWinner,
  currentServer,
  undo,
  validateScore,
  walkoverResult,
  retirementResult,
  tryUndo,
  tryReopenDecidingSet,
  UndoRefusedError,
} from './index';

describe('Match scoring and set confirmation (RUL-001)', () => {
  it('RUL-001 AC4: adds a point to player 1 current points', () => {
    const state = createMatchScoreState(5, 1);
    const next = addPoint(state, 1);
    expect(next.player1CurrentPoints).toBe(1);
    expect(next.player2CurrentPoints).toBe(0);
    expect(next.sets).toHaveLength(0);
  });

  it('RUL-001 AC4: adds a point to player 2 current points', () => {
    const state = createMatchScoreState(5, 1);
    const next = addPoint(state, 2);
    expect(next.player1CurrentPoints).toBe(0);
    expect(next.player2CurrentPoints).toBe(1);
    expect(next.sets).toHaveLength(0);
  });

  it('RUL-001 AC4: refuses adding a point when match is already won', () => {
    let s = createMatchScoreState(3, 1);
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    s = confirmSet(s);
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    s = confirmSet(s);

    expect(s.sets).toHaveLength(2);
    expect(() => addPoint(s, 1)).toThrowError(/match is already won/i);
  });

  it('RUL-001 AC4: confirms set when set is finished and opens the next set', () => {
    let s = createMatchScoreState(5, 1);
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    
    expect(isSetFinished(s.player1CurrentPoints, s.player2CurrentPoints)).toBe(true);
    
    const confirmed = confirmSet(s);
    expect(confirmed.sets).toHaveLength(1);
    expect(confirmed.sets[0]).toEqual({ player1Points: 11, player2Points: 0 });
    expect(confirmed.player1CurrentPoints).toBe(0);
    expect(confirmed.player2CurrentPoints).toBe(0);
    expect(confirmed.setIndex).toBe(1);
  });

  it('RUL-001 AC4: refuses confirming an unfinished set', () => {
    let s = createMatchScoreState(5, 1);
    s = addPoint(s, 1);
    s = addPoint(s, 2);
    expect(isSetFinished(s.player1CurrentPoints, s.player2CurrentPoints)).toBe(false);
    expect(() => confirmSet(s)).toThrowError(/set is not finished/i);
  });

  it('RUL-001 AC4: refuses adding a point to a finished set until next set is opened (confirmed)', () => {
    let s = createMatchScoreState(5, 1);
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    
    expect(isSetFinished(s.player1CurrentPoints, s.player2CurrentPoints)).toBe(true);
    expect(() => addPoint(s, 1)).toThrowError(/set is finished/i);
  });
});

describe('Match winner determination (RUL-001 AC2)', () => {
  it('RUL-001 AC2: returns null while match is undecided', () => {
    const s = createMatchScoreState(3, 1);
    expect(matchWinner(s)).toBeNull();
  });

  it('RUL-001 AC2: best of 3 match is won by first player to win 2 sets', () => {
    let s = createMatchScoreState(3, 1);
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    s = confirmSet(s);
    expect(matchWinner(s)).toBeNull();

    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    s = confirmSet(s);
    expect(matchWinner(s)).toBe(1);
  });

  it('RUL-001 AC2: best of 5 match is won by first player to win 3 sets', () => {
    let s = createMatchScoreState(5, 1);
    for (let set = 0; set < 3; set++) {
      for (let i = 0; i < 11; i++) s = addPoint(s, 2);
      s = confirmSet(s);
    }
    expect(matchWinner(s)).toBe(2);
  });

  it('RUL-001 AC2: best of 7 match is won by first player to win 4 sets', () => {
    let s = createMatchScoreState(7, 1);
    for (let set = 0; set < 4; set++) {
      for (let i = 0; i < 11; i++) s = addPoint(s, 1);
      s = confirmSet(s);
    }
    expect(matchWinner(s)).toBe(1);
  });
});

describe('Current server computation (RUL-002)', () => {
  it('RUL-002 AC1 & AC2: server changes every 2 points and every point from 10-10', () => {
    let s = createMatchScoreState(5, 1); // Player 1 serves first

    // 0-0: server 1 (0 changes)
    expect(currentServer(s)).toBe(1);

    // 1-0: server 1 (0 changes)
    s = addPoint(s, 1);
    expect(currentServer(s)).toBe(1);

    // 1-1: server 2 (1 change after 2 points)
    s = addPoint(s, 2);
    expect(currentServer(s)).toBe(2);

    // 2-1: server 2 (1 change)
    s = addPoint(s, 1);
    expect(currentServer(s)).toBe(2);

    // 2-2: server 1 (2 changes)
    s = addPoint(s, 2);
    expect(currentServer(s)).toBe(1);

    // Fast-forward to 10-10 (20 total points -> 10 server changes: 1 -> 2 -> 1 -> 2 -> 1 -> 2 -> 1 -> 2 -> 1 -> 2 -> 1)
    s = createMatchScoreState(5, 1);
    for (let i = 0; i < 10; i++) {
      s = addPoint(s, 1);
      s = addPoint(s, 2);
    }
    expect(s.player1CurrentPoints).toBe(10);
    expect(s.player2CurrentPoints).toBe(10);
    const serverAt1010 = currentServer(s);

    // 10-11: server changes every point from 10-10
    s = addPoint(s, 2);
    expect(currentServer(s)).toBe(serverAt1010 === 1 ? 2 : 1);

    // 11-11: server changes again
    s = addPoint(s, 1);
    expect(currentServer(s)).toBe(serverAt1010);

    // 11-12: server changes again
    s = addPoint(s, 2);
    expect(currentServer(s)).toBe(serverAt1010 === 1 ? 2 : 1);

    // 12-12: server changes again
    s = addPoint(s, 1);
    expect(currentServer(s)).toBe(serverAt1010);
  });

  it('RUL-002 AC3: first server alternates each set from set 1 to set 7', () => {
    // Set 1: first server = player 1
    let s = createMatchScoreState(7, 1);
    expect(s.firstServer).toBe(1);
    expect(currentServer(s)).toBe(1); // Set 1, 0-0

    // Finish set 1
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    s = confirmSet(s);
    expect(s.setIndex).toBe(1);
    // Set 2: first server should be player 2 (alternated)
    expect(currentServer(s)).toBe(2);

    // Finish set 2
    for (let i = 0; i < 11; i++) s = addPoint(s, 2);
    s = confirmSet(s);
    expect(s.setIndex).toBe(2);
    // Set 3: first server should be player 1
    expect(currentServer(s)).toBe(1);

    // Finish set 3
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    s = confirmSet(s);
    expect(s.setIndex).toBe(3);
    // Set 4: first server should be player 2
    expect(currentServer(s)).toBe(2);

    // Finish set 4
    for (let i = 0; i < 11; i++) s = addPoint(s, 2);
    s = confirmSet(s);
    expect(s.setIndex).toBe(4);
    // Set 5: first server should be player 1
    expect(currentServer(s)).toBe(1);

    // Finish set 5
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    s = confirmSet(s);
    expect(s.setIndex).toBe(5);
    // Set 6: first server should be player 2
    expect(currentServer(s)).toBe(2);

    // Finish set 6
    for (let i = 0; i < 11; i++) s = addPoint(s, 2);
    s = confirmSet(s);
    expect(s.setIndex).toBe(6);
    // Set 7: first server should be player 1
    expect(currentServer(s)).toBe(1);
  });
});

describe('Undo and server recomputation (RUL-003, RUL-002 AC4)', () => {
  it('RUL-003 AC1: undo removes the last point of the current set', () => {
    let s = createMatchScoreState(5, 1);
    s = addPoint(s, 1);
    s = addPoint(s, 2);
    expect(s.player1CurrentPoints).toBe(1);
    expect(s.player2CurrentPoints).toBe(1);

    const undone = undo(s);
    expect(undone.player1CurrentPoints).toBe(1);
    expect(undone.player2CurrentPoints).toBe(0);
  });

  it('RUL-003 AC2: undo at 0-0 of a set after the first reopens the previous confirmed set at its final score', () => {
    let s = createMatchScoreState(5, 1);
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    s = confirmSet(s);
    expect(s.setIndex).toBe(1);
    expect(s.player1CurrentPoints).toBe(0);
    expect(s.player2CurrentPoints).toBe(0);
    expect(s.sets).toHaveLength(1);

    const undone = undo(s);
    expect(undone.setIndex).toBe(0);
    expect(undone.sets).toHaveLength(0);
    expect(undone.player1CurrentPoints).toBe(11);
    expect(undone.player2CurrentPoints).toBe(0);
  });

  it('RUL-003 AC3: undo at 0-0 of the first set does nothing and throws', () => {
    const s = createMatchScoreState(5, 1);
    expect(s.setIndex).toBe(0);
    expect(s.player1CurrentPoints).toBe(0);
    expect(s.player2CurrentPoints).toBe(0);
    expect(() => undo(s)).toThrowError(/cannot undo at 0-0 of the first set/i);
  });

  it('RUL-002 AC4: after an undo the computed server is the one for the restored score', () => {
    let s = createMatchScoreState(5, 1); // Server 1
    expect(currentServer(s)).toBe(1);

    s = addPoint(s, 1); // 1-0, server 1
    s = addPoint(s, 1); // 2-0, server 2
    expect(currentServer(s)).toBe(2);

    // Undo last point
    s = undo(s);
    expect(s.player1CurrentPoints).toBe(1);
    expect(s.player2CurrentPoints).toBe(0);
    // Server for 1-0 should be 1
    expect(currentServer(s)).toBe(1);
  });
});

describe('Score validation and rejection of impossible scores (RUL-001 AC3)', () => {
  it('RUL-001 AC3: validates valid scores successfully', () => {
    expect(validateScore([{ player1Points: 11, player2Points: 5 }, { player1Points: 12, player2Points: 10 }], 3)).toBeNull();
  });

  it('RUL-001 AC3: rejects sets that should already have ended (12-9, 13-10)', () => {
    expect(validateScore([{ player1Points: 12, player2Points: 9 }], 3)).not.toBeNull();
    expect(validateScore([{ player1Points: 13, player2Points: 10 }], 3)).not.toBeNull();
  });

  it('RUL-001 AC3: rejects negative or non-integer points', () => {
    expect(validateScore([{ player1Points: -1, player2Points: 11 }], 3)).not.toBeNull();
    expect(validateScore([{ player1Points: 11.5, player2Points: 3 }], 3)).not.toBeNull();
  });

  it('RUL-001 AC3: rejects sets added after the match is won', () => {
    const sets = [
      { player1Points: 11, player2Points: 0 },
      { player1Points: 11, player2Points: 0 },
      { player1Points: 11, player2Points: 0 }, // Extra set after best of 3 won (2 sets needed)
    ];
    expect(validateScore(sets, 3)).not.toBeNull();
  });

  it('RUL-001 AC3: rejects more sets than best-of allows', () => {
    const sets = [
      { player1Points: 11, player2Points: 0 },
      { player1Points: 0, player2Points: 11 },
      { player1Points: 11, player2Points: 0 },
      { player1Points: 0, player2Points: 11 }, // 4 sets in best of 3
    ];
    expect(validateScore(sets, 3)).not.toBeNull();
  });
});

describe('Walkover results (RUL-014 AC1, AC3)', () => {
  it('RUL-014 AC1 & AC3: default flagged walkover produces sets needed to win with 0 points (2-0, 3-0, 4-0)', () => {
    const w3 = walkoverResult(1, 3, 'flagged');
    expect(w3).toHaveLength(2);
    expect(w3).toEqual([
      { player1Points: 0, player2Points: 0 },
      { player1Points: 0, player2Points: 0 },
    ]);

    const w5 = walkoverResult(2, 5, 'flagged');
    expect(w5).toHaveLength(3);
    expect(w5).toEqual([
      { player1Points: 0, player2Points: 0 },
      { player1Points: 0, player2Points: 0 },
      { player1Points: 0, player2Points: 0 },
    ]);

    const w7 = walkoverResult(1, 7, 'flagged');
    expect(w7).toHaveLength(4);
    expect(w7).toEqual([
      { player1Points: 0, player2Points: 0 },
      { player1Points: 0, player2Points: 0 },
      { player1Points: 0, player2Points: 0 },
      { player1Points: 0, player2Points: 0 },
    ]);
  });

  it('RUL-014 AC1: 11-0 mode produces 11-0 for every set needed to win', () => {
    const w3 = walkoverResult(1, 3, '11-0');
    expect(w3).toHaveLength(2);
    expect(w3).toEqual([
      { player1Points: 11, player2Points: 0 },
      { player1Points: 11, player2Points: 0 },
    ]);

    const w5 = walkoverResult(2, 5, '11-0');
    expect(w5).toHaveLength(3);
    expect(w5).toEqual([
      { player1Points: 0, player2Points: 11 },
      { player1Points: 0, player2Points: 11 },
      { player1Points: 0, player2Points: 11 },
    ]);
  });

  it('RUL-014 AC2: retirement result keeps the sets and points played and awards the match to the opponent', () => {
    let s = createMatchScoreState(5, 1);
    // Complete set 1: 11-5 for player 1
    for (let i = 0; i < 5; i++) s = addPoint(s, 2);
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    s = confirmSet(s);

    // In-progress set 2: player 1 has 4 points, player 2 has 7 points
    s = addPoint(s, 1);
    s = addPoint(s, 1);
    s = addPoint(s, 1);
    s = addPoint(s, 1);
    s = addPoint(s, 2);
    s = addPoint(s, 2);
    s = addPoint(s, 2);
    s = addPoint(s, 2);
    s = addPoint(s, 2);
    s = addPoint(s, 2);
    s = addPoint(s, 2);

    // Player 1 retires
    const result = retirementResult(s, 1);
    expect(result.winner).toBe(2);
    expect(result.sets).toEqual([
      { player1Points: 11, player2Points: 5 },
      { player1Points: 4, player2Points: 7 },
    ]);
  });
});

describe('Exact undo back to 0-0 of the match (RUL-003, #750)', () => {
  type Who = 1 | 2;
  const view = (s: ReturnType<typeof createMatchScoreState>) => ({
    sets: s.sets,
    a: s.player1CurrentPoints,
    b: s.player2CurrentPoints,
    setIndex: s.setIndex,
    server: currentServer(s),
  });

  /** Plays the sets (each a list of scorers), confirming each but the last; returns every state on the way. */
  function play(sets: Who[][], bestOf: 3 | 5 | 7 = 7) {
    let s = createMatchScoreState(bestOf, 1);
    const seen = [view(s)];
    sets.forEach((set, i) => {
      for (const who of set) {
        s = addPoint(s, who);
        seen.push(view(s));
      }
      if (i < sets.length - 1) {
        s = confirmSet(s);
        seen.push(view(s));
      }
    });
    return { final: s, seen };
  }
  const run = (who: Who, n: number): Who[] => Array<Who>(n).fill(who);
  // 9:11 for player 2: the players trade points up to 9:9, then player 2 scores the last two.
  const set911: Who[] = [...Array.from({ length: 9 }, () => [1, 2] as Who[]).flat(), 2, 2];
  const flip = (set: Who[]): Who[] => set.map((x) => (x === 1 ? 2 : 1));
  const deuce: Who[] = [...Array.from({ length: 10 }, () => [1, 2] as Who[]).flat(), 2, 1, 1, 2, 1, 1];
  const set11_0: Who[] = run(1, 11);

  it('RUL-003 AC1 and AC2: undo goes back to 0-0 of the match through a reopened set, every score exact (9:11 gives 9:10)', () => {
    expect(set911.filter((x) => x === 1)).toHaveLength(9);
    expect(set911.filter((x) => x === 2)).toHaveLength(11);
    // Seven sets, the deciding one won 11:9 by player 1: 9:11, 11:0, 14:12, 0:11, 9:11 flipped, 12:14, 11:9.
    const sets = [set911, set11_0, deuce, run(2, 11), flip(set911), flip(deuce), flip(set911)];
    const { final, seen } = play(sets);
    expect(matchWinner({ ...final, sets: [...final.sets, { player1Points: 11, player2Points: 9 }] })).toBe(1);
    let s = final;
    // The deciding set is open at 11:9 and the match is 3:3 in sets; walk every state back one by one.
    let i = seen.length - 1;
    expect(view(s)).toEqual(seen[i]);
    while (i > 0) {
      s = undo(s);
      i--;
      expect(view(s)).toEqual(seen[i]);
    }
    expect(view(s)).toEqual(view(createMatchScoreState(7, 1)));
    expect(() => undo(s)).toThrowError(/cannot undo at 0-0 of the first set/i);
  });

  it('RUL-003 AC2: the deciding set of a best of 5 and sets after 10:10 undo exactly, with a confirm and an undo in between', () => {
    const sets = [run(1, 11), run(2, 11), deuce, run(2, 11), flip(deuce)];
    const { final, seen } = play(sets, 5);
    let s = final;
    let i = seen.length - 1;
    while (i > 0) {
      s = undo(s);
      i--;
      expect(view(s)).toEqual(seen[i]);
      // Confirming again after a reopen and undoing again changes nothing.
      if (s.setIndex > 0 && s.player1CurrentPoints + s.player2CurrentPoints > 0 && isSetFinished(s.player1CurrentPoints, s.player2CurrentPoints) && !matchWinner(s)) {
        const again = undo(confirmSet(s));
        expect(view(again)).toEqual(view(s));
      }
    }
    expect(view(s)).toEqual(view(createMatchScoreState(5, 1)));
  });

  it('RUL-003 AC2: the reopened 9:11 set is undone to 9:10, not 8:11', () => {
    let s = createMatchScoreState(5, 1);
    for (const who of set911) s = addPoint(s, who);
    s = confirmSet(s);
    s = undo(s);
    expect([s.player1CurrentPoints, s.player2CurrentPoints]).toEqual([9, 11]);
    s = undo(s);
    expect([s.player1CurrentPoints, s.player2CurrentPoints]).toEqual([9, 10]);
  });

  it('RUL-003 AC1: without a history the last point of a finished set is its winner\'s; anything beyond is refused', () => {
    // A state from a caller that never kept the order of points: 9:11 is reopened with nothing known.
    const bare = {
      ...createMatchScoreState(5, 1),
      sets: [{ player1Points: 9, player2Points: 11 }],
      setIndex: 1,
    };
    const reopened = undo(bare);
    expect([reopened.player1CurrentPoints, reopened.player2CurrentPoints]).toEqual([9, 11]);
    const one = undo(reopened);
    expect([one.player1CurrentPoints, one.player2CurrentPoints]).toEqual([9, 10]);
    expect(() => undo(one)).toThrowError(/order of the points is not known/i);
    // One player has no points: the other scored them all, so that is not a guess.
    const forced = { ...createMatchScoreState(5, 1), player1CurrentPoints: 3 };
    expect(undo(forced).player1CurrentPoints).toBe(2);
  });

  it('RUL-003 AC4: the order of points of the confirmed sets is one compact field, setPointHistory, and callers may omit it', () => {
    const { final } = play([set911, deuce, run(1, 11)], 7);
    expect(final.setPointHistory).toEqual([set911, deuce]);
    const total = (final.setPointHistory ?? []).flat().length + (final.pointHistory ?? []).length;
    expect(total).toBe(set911.length + deuce.length + 11);
    expect(createMatchScoreState(5, 1).setPointHistory).toBeUndefined();
    // A history that does not match the score is not trusted.
    const bad = { ...final, sets: final.sets, setPointHistory: [run(1, 3), deuce] };
    const back = undo({ ...bad, player1CurrentPoints: 0, player2CurrentPoints: 0, pointHistory: [] });
    expect(back.pointHistory).toEqual(deuce);
    const reopenFirst = undo(
      confirmSet({ ...createMatchScoreState(5, 1), player1CurrentPoints: 11, player2CurrentPoints: 9, pointHistory: run(1, 11) }),
    );
    expect(reopenFirst.pointHistory).toEqual([]);
  });

  it('RUL-003 AC3: refusals carry a reason code: match_won, at_start, order_unknown (tryUndo returns it, undo throws it)', () => {
    const start = createMatchScoreState(5, 1);
    expect(tryUndo(start)).toEqual({ ok: false, reason: 'at_start' });
    let thrown: unknown;
    try {
      undo(start);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(UndoRefusedError);
    expect((thrown as UndoRefusedError).reason).toBe('at_start');
    expect((thrown as UndoRefusedError).message).toMatch(/cannot undo at 0-0 of the first set/i);

    // A won match with points on the table is refused; a won match at 0-0 reopens its deciding set (SCO-008 item 1).
    const won = { ...start, sets: [{ player1Points: 11, player2Points: 0 }, { player1Points: 11, player2Points: 0 }, { player1Points: 11, player2Points: 0 }], setIndex: 3 };
    expect(tryUndo({ ...won, player1CurrentPoints: 1 })).toEqual({ ok: false, reason: 'match_won' });

    const unknown = { ...start, player1CurrentPoints: 5, player2CurrentPoints: 4 };
    expect(tryUndo(unknown)).toEqual({ ok: false, reason: 'order_unknown' });
    expect(() => undo(unknown)).toThrowError(/order of the points is not known/i);

    const ok = tryUndo({ ...start, player1CurrentPoints: 2 });
    expect(ok.ok && ok.state.player1CurrentPoints).toBe(1);
  });

  it('RUL-003 AC1: the open set\'s history is checked against its score; one that does not agree is refused', () => {
    const open = { ...createMatchScoreState(5, 1), player1CurrentPoints: 3, player2CurrentPoints: 2 };
    expect(tryUndo({ ...open, pointHistory: [1, 2, 1, 2, 1] }).ok).toBe(true);
    // More points than the score, or more for a player than that player has.
    expect(tryUndo({ ...open, pointHistory: [1, 2, 1, 2, 1, 1] })).toEqual({ ok: false, reason: 'order_unknown' });
    expect(tryUndo({ ...open, pointHistory: [2, 2, 2] })).toEqual({ ok: false, reason: 'order_unknown' });
    // A finished set whose stored order does not end with the winner's point counts as missing: the winner scored last.
    const finished = { ...createMatchScoreState(5, 1), player1CurrentPoints: 11, player2CurrentPoints: 5, pointHistory: [...Array<1 | 2>(11).fill(1), ...Array<1 | 2>(5).fill(2)] };
    const fin = tryUndo(finished);
    expect(fin.ok && [fin.state.player1CurrentPoints, fin.state.player2CurrentPoints, fin.state.pointHistory]).toEqual([10, 5, []]);
    // A stored order that does not agree with the score (wrong length) is missing too: the score forces the winner.
    const short = tryUndo({ ...finished, pointHistory: [2] });
    expect(short.ok && [short.state.player1CurrentPoints, short.state.player2CurrentPoints]).toEqual([10, 5]);
  });

  it('RUL-003 AC1: at 11:10 without a history the leader scored last, because the set could only come from 10:10', () => {
    const at = { ...createMatchScoreState(5, 1), player1CurrentPoints: 11, player2CurrentPoints: 10 };
    const r = tryUndo(at);
    expect(r.ok && [r.state.player1CurrentPoints, r.state.player2CurrentPoints]).toEqual([10, 10]);
    const behind = tryUndo({ ...at, player1CurrentPoints: 10, player2CurrentPoints: 11 });
    expect(behind.ok && [behind.state.player1CurrentPoints, behind.state.player2CurrentPoints]).toEqual([10, 10]);
    // 12:11 too; but 10:10 itself and 9:8 are not forced.
    expect(tryUndo({ ...at, player1CurrentPoints: 12, player2CurrentPoints: 11 }).ok).toBe(true);
    expect(tryUndo({ ...at, player1CurrentPoints: 10, player2CurrentPoints: 10 })).toEqual({ ok: false, reason: 'order_unknown' });
    // A stored order of 21 points that ends with the trailing player disagrees with the score: the leader scored last.
    const trailing = { ...at, pointHistory: [...Array<1 | 2>(11).fill(1), ...Array<1 | 2>(10).fill(2)] };
    const t = tryUndo(trailing);
    expect(t.ok && [t.state.player1CurrentPoints, t.state.player2CurrentPoints, t.state.pointHistory]).toEqual([10, 10, []]);
    expect(tryUndo({ ...at, player1CurrentPoints: 9, player2CurrentPoints: 8 })).toEqual({ ok: false, reason: 'order_unknown' });
  });

  it('RUL-003 AC4: nothing of the history is in a finished match\'s result: it keeps sets and winner only', () => {
    const { final } = play([set911, set11_0, deuce, run(2, 11), flip(set911), flip(deuce), flip(set911)]);
    expect(final.setPointHistory).toHaveLength(6);
    const retired = retirementResult(final, 2);
    expect(Object.keys(retired).sort()).toEqual(['sets', 'winner']);
    expect(retired.sets.every((x) => Object.keys(x).sort().join() === 'player1Points,player2Points')).toBe(true);
    expect(JSON.stringify(retired)).not.toContain('History');
    expect(Object.keys(walkoverResult(1, 5)[0]).sort()).toEqual(['player1Points', 'player2Points']);
  });
});

describe('Undo after the deciding set and guards (RUL-003 AC1 to AC3, SCO-008 item 1)', () => {
  it('RUL-003 AC2 & SCO-008 item 1: a won match at 0-0 reopens its deciding set at its final score', () => {
    const won = { ...createMatchScoreState(3, 1), sets: [{ player1Points: 11, player2Points: 5 }, { player1Points: 5, player2Points: 11 }, { player1Points: 11, player2Points: 9 }], setIndex: 3 };
    const r = tryUndo(won);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.sets).toHaveLength(2);
    expect(matchWinner(r.state)).toBeNull();
    expect([r.state.player1CurrentPoints, r.state.player2CurrentPoints, r.state.setIndex]).toEqual([11, 9, 2]);
    // The reopened set is a normal open set: the next undo takes its last point (the winner's, 11:9 -> 10:9).
    const next = undo(r.state);
    expect([next.player1CurrentPoints, next.player2CurrentPoints]).toEqual([10, 9]);
  });

  it('SCO-008 item 1: the deciding set confirmed while the match is not finished reopens at its final score, no point taken off', () => {
    let s = createMatchScoreState(3, 1);
    for (const who of Array<1 | 2>(11).fill(1)) s = addPoint(s, who);
    s = confirmSet(s);
    for (const who of Array<1 | 2>(11).fill(2)) s = addPoint(s, who);
    s = confirmSet(s);
    // The deciding set: 5:5, then 6 points for player 1, so 11:5 is reached only at the end.
    const order: (1 | 2)[] = [];
    for (let i = 0; i < 5; i++) order.push(1, 2);
    order.push(1, 1, 1, 1, 1, 1);
    for (const who of order) s = addPoint(s, who);
    // The server form after the deciding set was confirmed: the set is also the last of sets; the live score is its score.
    const live = {
      ...s,
      sets: [...s.sets, { player1Points: s.player1CurrentPoints, player2Points: s.player2CurrentPoints }],
      setPointHistory: [...(s.setPointHistory ?? []), s.pointHistory ?? []],
      pointHistory: [],
    };
    expect(matchWinner(live)).toBe(1);
    const r = tryReopenDecidingSet(live);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.sets).toHaveLength(2);
    expect(matchWinner(r.state)).toBeNull();
    expect([r.state.player1CurrentPoints, r.state.player2CurrentPoints, r.state.setIndex]).toEqual([11, 5, 2]);
    // The point order of the deciding set comes back with it, so the next undo takes its last point (11:5 -> 10:5).
    const next = undo(r.state);
    expect(next.sets).toHaveLength(2);
    expect([next.player1CurrentPoints, next.player2CurrentPoints]).toEqual([10, 5]);
    // Six more undos take 11:5 to 5:5 (the order's A points), the seventh gives 5:4: the order came back, a forced score would not.
    let cur = r.state;
    for (let i = 0; i < 6; i++) cur = undo(cur);
    expect([cur.player1CurrentPoints, cur.player2CurrentPoints]).toEqual([5, 5]);
    expect([undo(cur).player1CurrentPoints, undo(cur).player2CurrentPoints]).toEqual([5, 4]);
  });

  it('RUL-003 AC3: tryReopenDecidingSet refuses as at_start when the match is not won, or the live score is not the last set', () => {
    const open = { ...createMatchScoreState(3, 1), player1CurrentPoints: 11, player2CurrentPoints: 9 };
    expect(tryReopenDecidingSet(open)).toEqual({ ok: false, reason: 'at_start' });
    const off = { ...createMatchScoreState(3, 1), sets: [{ player1Points: 11, player2Points: 0 }, { player1Points: 11, player2Points: 0 }], setIndex: 1, player1CurrentPoints: 11, player2CurrentPoints: 3 };
    expect(tryReopenDecidingSet(off)).toEqual({ ok: false, reason: 'at_start' });
  });

  it('RUL-003 AC3: setIndex above 0 with no sets is refused as at_start, not a crash', () => {
    const broken = { ...createMatchScoreState(5, 1), setIndex: 2 };
    expect(tryUndo(broken)).toEqual({ ok: false, reason: 'at_start' });
  });

  it('RUL-003 AC1: a stored last scorer is ignored where the score forces the scorer', () => {
    const forced = { ...createMatchScoreState(5, 1), player1CurrentPoints: 11, player2CurrentPoints: 5, lastScorer: 2 as const };
    const r = tryUndo(forced);
    expect(r.ok && [r.state.player1CurrentPoints, r.state.player2CurrentPoints]).toEqual([10, 5]);
  });
});

describe('Partial stored orders (RUL-003 AC1, AC3)', () => {
  it('RUL-003 AC1: a partial order that agrees with the score is used: [2] at 10:6 (a mistaken tap) undoes to 10:5', () => {
    const open = { ...createMatchScoreState(5, 1), player1CurrentPoints: 10, player2CurrentPoints: 6, pointHistory: [2 as const] };
    const r = tryUndo(open);
    expect(r.ok && [r.state.player1CurrentPoints, r.state.player2CurrentPoints, r.state.pointHistory]).toEqual([10, 5, []]);
  });

  it('RUL-003 AC3: a partial order that runs out is refused as order_unknown, never guessed', () => {
    const open = { ...createMatchScoreState(5, 1), player1CurrentPoints: 3, player2CurrentPoints: 2, pointHistory: [1 as const] };
    const once = tryUndo(open);
    expect(once.ok && [once.state.player1CurrentPoints, once.state.player2CurrentPoints]).toEqual([2, 2]);
    expect(tryUndo(once.ok ? once.state : open)).toEqual({ ok: false, reason: 'order_unknown' });
  });

  it('RUL-003 AC1: a stored order with more entries for a player than the score gives is missing; the score decides', () => {
    const open = { ...createMatchScoreState(5, 1), player1CurrentPoints: 10, player2CurrentPoints: 5, pointHistory: [2 as const, 2 as const, 2 as const, 2 as const, 2 as const, 2 as const, 1 as const] };
    expect(tryUndo(open)).toEqual({ ok: false, reason: 'order_unknown' });
  });
});
