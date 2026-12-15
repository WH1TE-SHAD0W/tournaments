import { describe, expect, it } from 'vitest';
import { createMatchScoreState, addPoint, confirmSet, isSetFinished } from './index';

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
    // Best of 3, player 1 wins 2 sets (11-0, 11-0)
    let state = createMatchScoreState(3, 1);
    state = confirmSet(addPoint(addPoint(state, 1), 1)); // Wait, need 11 points for a set
    
    // Let's properly simulate a win for player 1 (2 sets of 11-0)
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
    
    // Set is finished (11-0), but not yet confirmed/opened next
    expect(isSetFinished(s.player1CurrentPoints, s.player2CurrentPoints)).toBe(true);
    expect(() => addPoint(s, 1)).toThrowError(/set is finished/i);
  });
});
