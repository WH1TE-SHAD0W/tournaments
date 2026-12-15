import { describe, expect, it } from 'vitest';
import { createMatchScoreState, addPoint, confirmSet, isSetFinished, matchWinner } from './index';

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
    // Set 1: 11-0 for player 1
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    s = confirmSet(s);
    expect(matchWinner(s)).toBeNull();

    // Set 2: 11-0 for player 1
    for (let i = 0; i < 11; i++) s = addPoint(s, 1);
    s = confirmSet(s);
    expect(matchWinner(s)).toBe(1);
  });

  it('RUL-001 AC2: best of 5 match is won by first player to win 3 sets', () => {
    let s = createMatchScoreState(5, 1);
    // Player 2 wins 3 sets (11-0 each)
    for (let set = 0; set < 3; set++) {
      for (let i = 0; i < 11; i++) s = addPoint(s, 2);
      s = confirmSet(s);
    }
    expect(matchWinner(s)).toBe(2);
  });

  it('RUL-001 AC2: best of 7 match is won by first player to win 4 sets', () => {
    let s = createMatchScoreState(7, 1);
    // Player 1 wins 4 sets (11-0 each)
    for (let set = 0; set < 4; set++) {
      for (let i = 0; i < 11; i++) s = addPoint(s, 1);
      s = confirmSet(s);
    }
    expect(matchWinner(s)).toBe(1);
  });
});
