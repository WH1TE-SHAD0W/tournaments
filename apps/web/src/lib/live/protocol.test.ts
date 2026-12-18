import { describe, expect, it } from 'vitest';
import { parseServerMessage } from './protocol';

const event = (what: unknown) => ({
  type: 'event',
  event: { kind: 'refresh', tournament: 'trn1', table: 't1', seq: 3, what },
});

describe('LIV-002: frames from the hub', () => {
  it('LIV-002 AC2: a refresh of a kind this client does not know counts as stage (the widest reload)', () => {
    const msg = parseServerMessage(JSON.stringify(event('something-new')));
    expect(msg).toEqual({
      type: 'event',
      event: { kind: 'refresh', tournament: 'trn1', table: 't1', seq: 3, what: 'stage' },
    });
  });

  it('LIV-004 AC2: an error with a code this client does not know keeps its table, so that table is refused', () => {
    const msg = parseServerMessage(JSON.stringify({ type: 'error', code: 'NEW_CODE', table: 't1' }));
    expect(msg).toEqual({ type: 'error', code: 'NEW_CODE', table: 't1' });
  });

  it('LIV-004 AC2: an error without a code is not a frame of the protocol', () => {
    expect(parseServerMessage(JSON.stringify({ type: 'error' }))).toBeNull();
  });
});
