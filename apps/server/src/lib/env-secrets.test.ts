import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv } from './env.js';

const ROOT = resolve(import.meta.dirname, '../../../..');
const DATABASE_URL = 'postgresql://tournaments:synthetic@postgres:5432/tournaments';
const GOOD_A = 'test-secret-not-real-0123456789abcdef';
const GOOD_B = 'test-secret-not-real-fedcba9876543210';

function readExample(path: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of readFileSync(resolve(ROOT, path), 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) {
      values[match[1]] = match[2];
    }
  }
  return values;
}

function message(env: NodeJS.ProcessEnv): string {
  try {
    parseEnv(env);
  } catch (err) {
    expect(err).toBeInstanceOf(EnvValidationError);
    return (err as Error).message;
  }
  throw new Error('parseEnv did not throw');
}

const production = (extra: Record<string, string | undefined>): NodeJS.ProcessEnv => ({
  NODE_ENV: 'production',
  DATABASE_URL,
  APP_ORIGIN: 'https://rally.example.test',
  BETTER_AUTH_SECRET: GOOD_A,
  REFEREE_COOKIE_SECRET: GOOD_B,
  ...extra,
});

describe('Signing secrets at start (SCO-001, PLT-008 AC4)', () => {
  it('PLT-008 AC4: in production a secret copied from an example file is refused, naming the variable and not the value', () => {
    for (const placeholder of ['replace-with-random-secret-at-least-32-chars-auth', 'changeme-changeme-changeme-changeme-x']) {
      const text = message(production({ BETTER_AUTH_SECRET: placeholder }));
      expect(text).toContain('BETTER_AUTH_SECRET (placeholder)');
      expect(text).not.toContain(placeholder);
    }
    expect(message(production({ REFEREE_COOKIE_SECRET: 'CHANGEME-changeme-changeme-changeme-x' }))).toContain('REFEREE_COOKIE_SECRET (placeholder)');
  });

  it('PLT-008 AC4: the values in the example files do not start a production server', () => {
    for (const file of ['.env.example', 'compose/.env.example']) {
      const values = readExample(file);
      expect(() => parseEnv({ ...values, NODE_ENV: 'production' }), file).toThrow(EnvValidationError);
    }
  });

  it('PLT-008 AC4: the start error says whether a secret is missing, too short or equal to the other, never a value', () => {
    expect(message(production({ BETTER_AUTH_SECRET: undefined }))).toContain('BETTER_AUTH_SECRET (missing)');
    expect(message(production({ REFEREE_COOKIE_SECRET: 'too-short-value-never-leak' }))).toMatch(/REFEREE_COOKIE_SECRET \(too_small\)/);
    const equal = message(production({ REFEREE_COOKIE_SECRET: GOOD_A }));
    expect(equal).toContain('REFEREE_COOKIE_SECRET (equal_to_other_secret)');
    for (const text of [equal, message(production({ REFEREE_COOKIE_SECRET: 'too-short-value-never-leak' }))]) {
      expect(text).not.toContain(GOOD_A);
      expect(text).not.toContain('never-leak');
    }
  });

  it('PLT-008 AC4: outside production a placeholder is allowed, so a local .env copy still starts', () => {
    expect(() => parseEnv({ ...readExample('.env.example'), NODE_ENV: 'development' })).not.toThrow();
  });
});
