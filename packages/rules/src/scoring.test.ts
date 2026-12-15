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
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    for (let i = 0; i < 5; i++) s = addPoint(s, 2);
    s = confirmSet(s);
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
