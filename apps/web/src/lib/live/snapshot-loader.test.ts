import { describe, expect, it } from 'vitest';
import type { api } from '../api';
import { entryOf, snapshotLoader, type SnapshotAnswer } from './snapshot-loader';

const playing: SnapshotAnswer = {
  seq: 7,
  current: {
    matchId: 'match-1',
    sets: [1, 0],
    points: [5, 4],
    server: 'B',
    setIndex: 2,
    timeoutEndsAt: null,
  },
};

describe('LIV-005 AC1: the snapshot becomes the table entry', () => {
  it('LIV-005 AC1: the entry keeps the sequence number the snapshot reflects and the live score under the match id', () => {
    expect(entryOf(playing)).toEqual({
      seq: 7,
      score: { match: 'match-1', sets: [1, 0], points: [5, 4], server: 'B', setIndex: 2, timeoutEndsAt: null },
    });
  });

  it('LIV-005 AC1: a table with no match in play has a null score and its sequence number', () => {
    expect(entryOf({ seq: 3, current: null })).toEqual({ seq: 3, score: null });
  });
});

describe('LIV-005 AC1: the loader asks the snapshot route', () => {
  it('LIV-005 AC1: asks /api/public/tables/:id with the table id and the abort signal of the load', async () => {
    const seen: Array<{ param: unknown; init: unknown }> = [];
    const rpc = {
      api: {
        public: {
          tables: {
            ':id': {
              $get: async (args: { param: unknown }, options: { init: unknown }) => {
                seen.push({ param: args.param, init: options.init });
                return { json: async () => playing };
              },
            },
          },
        },
      },
    } as unknown as typeof api;
    const controller = new AbortController();
    const entry = await snapshotLoader(rpc)('table-1', controller.signal)!;
    expect(entry).toMatchObject({ seq: 7, score: { match: 'match-1' } });
    expect(seen).toEqual([{ param: { id: 'table-1' }, init: { signal: controller.signal } }]);
  });
});
