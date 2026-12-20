import { describe, it, expect } from 'vitest';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { confirmLines, moveFailureOf, nextStageMove, STAGES, bracketHref, goesStraight } from '../stage-model';

// Synthetic data only: the errors are built from the server's codes (routes.ts and service.ts), no names or tokens.
const refused = (status: number, code: string, field?: string) => new RpcError(status, code as never, field);

describe('DIV-004 AC1: the five stages and the next move', () => {
  it('DIV-004 AC1: the stages are the five the spec names, in their order', () => {
    expect(STAGES).toEqual(['pool', 'started', 'group_stage', 'playoffs', 'completed']);
  });

  it('DIV-004 AC1: pool offers the start and started offers the lock (the stage route refuses group_stage without locked groups)', () => {
    expect(nextStageMove('pool')).toEqual({ kind: 'start' });
    expect(nextStageMove('started')).toEqual({ kind: 'lock' });
  });

  it('DIV-004 AC1: group_stage and playoffs show the bracket step and offer no working move (BRK-001 item 3)', () => {
    expect(nextStageMove('group_stage')).toEqual({ kind: 'bracket', next: 'playoffs' });
    expect(nextStageMove('playoffs')).toEqual({ kind: 'bracket', next: 'completed' });
  });

  it('DIV-004 AC1: a completed division has no next move', () => {
    expect(nextStageMove('completed')).toBeNull();
  });
});

describe('DIV-004 AC2: the confirmation lists what the server does', () => {
  it('DIV-004 AC2: the start lists the draw, the registration close, the start time, the open groups and that a stage never goes back', () => {
    expect(confirmLines('start')).toEqual(['start.draws', 'start.registration', 'start.time', 'start.stillEditable', 'start.noRename', 'start.format', 'noBack']);
  });

  it('DIV-004 AC2, DIV-008: starting the group matches leads with the matches and the table queues, then the groups freezing, the every-player rule and that a stage never goes back', () => {
    expect(confirmLines('lock')).toEqual(['lock.matches', 'lock.queues', 'lock.locks', 'lock.everyPlayer', 'noBack']);
  });
});

describe('DIV-004 AC2: every refusal has its own text, and only a lost answer keeps the dialog', () => {
  it('DIV-004 AC2: MATCH_LOCKED is "moved by another admin" and reloads the list', () => {
    expect(moveFailureOf('start', refused(409, 'MATCH_LOCKED'))).toEqual({ failure: 'moved', refresh: true, keepDialog: false });
    expect(moveFailureOf('lock', refused(409, 'MATCH_LOCKED'))).toEqual({ failure: 'moved', refresh: true, keepDialog: false });
  });

  it('DIV-004 AC2: an empty division refuses the start (400 on divisionId), and the same 400 without the field is the groups not drawn for a lock', () => {
    expect(moveFailureOf('start', refused(400, 'VALIDATION_ERROR', 'divisionId')).failure).toBe('empty');
    expect(moveFailureOf('lock', refused(400, 'VALIDATION_ERROR')).failure).toBe('notDrawn');
  });

  it('DIV-004 AC2: an unplaced or withdrawn player (409 INVALID_STATE on playerId) is its own refusal', () => {
    expect(moveFailureOf('lock', refused(409, 'INVALID_STATE', 'playerId')).failure).toBe('playerGroup');
  });

  it('DIV-008 Default (#821): a group of 0 or 1 players (409 INVALID_STATE on groupSize) is its own refusal and reloads the list', () => {
    expect(moveFailureOf('lock', refused(409, 'INVALID_STATE', 'groupSize'))).toEqual({ failure: 'smallGroup', refresh: true, keepDialog: false });
  });

  it('DIV-004 AC2: a session that ended and a missing division are their own refusals', () => {
    expect(moveFailureOf('start', refused(401, 'UNAUTHORIZED'))).toEqual({ failure: 'session', refresh: false, keepDialog: false });
    expect(moveFailureOf('lock', refused(404, 'NOT_FOUND')).failure).toBe('gone');
  });

  it('DIV-004 AC2: a conflict or a request still running asks for another try', () => {
    expect(moveFailureOf('lock', refused(409, 'CONFLICT')).failure).toBe('retry');
    expect(moveFailureOf('lock', refused(409, 'REQUEST_IN_PROGRESS')).failure).toBe('retry');
  });

  it('DIV-004 AC2: a hand-placed player who does not fit the new group count (409 CONFLICT on groupId) is permanent, not a retry', () => {
    expect(moveFailureOf('start', refused(409, 'CONFLICT', 'groupId'))).toEqual({ failure: 'placedNoRoom', refresh: true, keepDialog: false });
    expect(moveFailureOf('start', refused(409, 'CONFLICT')).failure).toBe('retry');
  });

  it('DIV-004 AC2: no answer keeps the dialog open and reloads the list', () => {
    expect(moveFailureOf('start', new RpcNetworkError(false)).keepDialog).toBe(true);
  });

  it('DIV-004 AC2: any other refusal shows its code and reloads the list', () => {
    expect(moveFailureOf('lock', refused(500, 'INTERNAL_ERROR'))).toEqual({ failure: 'other', code: 'INTERNAL_ERROR', refresh: true, keepDialog: false });
  });
});

describe('DIV-005 item 4 (#893): a division straight to its bracket', () => {
  it('DIV-005 item 4: a started division straight to the bracket offers the bracket preview, never the lock', () => {
    expect(nextStageMove('started', true)).toEqual({ kind: 'openBracket' });
    expect(nextStageMove('started', false)).toEqual({ kind: 'lock' });
    expect(nextStageMove('pool', true)).toEqual({ kind: 'start' });
  });

  it('DIV-005 AC3 (#1321): no division goes straight to its bracket any more; a stored straight_to_bracket is ignored', () => {
    expect(goesStraight({ smallDivisionChoice: 'straight_to_bracket' })).toBe(false);
    expect(goesStraight({ smallDivisionChoice: 'one_group' })).toBe(false);
    expect(goesStraight({})).toBe(false);
  });

  it('DIV-005 item 4: its start confirmation says no groups are made (and keeps the registration, time, rename and format lines)', () => {
    expect(confirmLines('start', true)).toEqual(['start.straight', 'start.registration', 'start.time', 'start.noRename', 'start.format', 'noBack']);
    expect(confirmLines('start', false)).toContain('start.draws');
  });

  it('DIV-005 item 4: the bracket link stays in the same tournament', () => {
    expect(bracketHref('/admin/t/abc-1/divisions')).toBe('/admin/t/abc-1/bracket');
    expect(bracketHref('/admin/t/abc-1/groups')).toBe('/admin/t/abc-1/bracket');
  });
});
