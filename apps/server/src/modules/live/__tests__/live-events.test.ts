import { describe, it, expect } from 'vitest';
import type { LiveEvent } from '../types.js';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

describe('LIV-002: LiveEvent types shared with SPA', () => {
  it('LIV-002 AC1 & AC2: LiveEvent types cover score and refresh events matching architecture spec', () => {
    const scoreEvent: LiveEvent = {
      kind: 'score',
      tournament: 'trn1',
      table: 'table-1',
      seq: 1,
      match: 'match-1',
      sets: [0, 0],
      points: [0, 0],
      server: 'A',
      setIndex: 0,
      timeoutEndsAt: null,
    };

    const refreshEvent: LiveEvent = {
      kind: 'refresh',
      tournament: 'trn1',
      table: 'table-1',
      seq: 2,
      what: 'match',
    };

    expect(scoreEvent.kind).toBe('score');
    expect(refreshEvent.kind).toBe('refresh');
  });

  it('LIV-002 AC4: docs/architecture.md contains the LiveEvent type definition', () => {
    let architecturePath = fileURLToPath(new URL('../../../../../docs/architecture.md', import.meta.url));
    if (!existsSync(architecturePath)) {
      architecturePath = fileURLToPath(new URL('../../../../../../docs/architecture.md', import.meta.url));
    }
    if (!existsSync(architecturePath)) {
      architecturePath = fileURLToPath(new URL('../../../../docs/architecture.md', import.meta.url));
    }
    const architectureContent = readFileSync(architecturePath, 'utf8');
    expect(architectureContent).toContain('type LiveEvent =');
    expect(architectureContent).toContain('kind: "score"');
    expect(architectureContent).toContain('kind: "refresh"');
  });
});
