import { describe, expect, it } from 'vitest';
import { parseRunArgs } from './cli.js';
import { loadAddresses } from './run.js';

describe('pnpm load run --tournament (#1328)', () => {
  it('#1328 AC1: reads --tournament <id> and --tournament=<id>', () => {
    expect(parseRunArgs(['--tournament', 'k7m2q9xw4r']).options.tournamentId).toBe('k7m2q9xw4r');
    expect(parseRunArgs(['--tournament=jarny-turnaj_2']).options.tournamentId).toBe(
      'jarny-turnaj_2',
    );
    expect(parseRunArgs(['--smoke', '--tournament', 'abc']).options).toMatchObject({
      tournamentId: 'abc',
      viewers: 20,
    });
  });

  it('#1328 AC1: refuses a missing or malformed id before any request', () => {
    expect(() => parseRunArgs(['--tournament'])).toThrow(/--tournament needs a tournament id/);
    expect(() => parseRunArgs(['--tournament='])).toThrow(/--tournament needs a tournament id/);
    expect(() => parseRunArgs(['--tournament', 'bad id;'])).toThrow(
      /--tournament needs a tournament id/,
    );
    expect(() => parseRunArgs(['--tournament', '../admin'])).toThrow(
      /--tournament needs a tournament id/,
    );
    expect(() => parseRunArgs(['--tournament', 'x'.repeat(65)])).toThrow(
      /--tournament needs a tournament id/,
    );
  });

  it('#1328 AC2: with a tournament, public, referee and WebSocket addresses are scoped to it', () => {
    expect(loadAddresses('https://staging.example.test/', 'k7m2q9xw4r')).toEqual({
      base: 'https://staging.example.test',
      publicPrefix: '/public/t/k7m2q9xw4r',
      refereePrefix: '/referee/t/k7m2q9xw4r',
      wsUrl: 'wss://staging.example.test/ws?tournament=k7m2q9xw4r',
    });
  });

  it('#1328 AC3: without a tournament, the addresses stay unscoped', () => {
    expect(parseRunArgs([]).options.tournamentId).toBeUndefined();
    expect(loadAddresses('http://localhost:3000')).toEqual({
      base: 'http://localhost:3000',
      publicPrefix: '/public',
      refereePrefix: '/referee',
      wsUrl: 'ws://localhost:3000/ws',
    });
  });
});
