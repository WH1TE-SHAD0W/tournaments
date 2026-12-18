import { describe, it, expect } from 'vitest';
import { ensureNotProduction, isLocalTarget } from './prod-guard.js';

// Placeholder addresses only (example.test is reserved); no real host is named anywhere.
const REFUSED = /PLT-011 AC3: Refusing to run seed against production/;

describe('Production guard (PLT-011 AC3, #1007): an allow-list', () => {
  it('PLT-011 AC3: a localhost database or address passes without the variable', () => {
    const env = { NODE_ENV: 'development' };
    for (const target of [
      'postgres://user:pass@localhost:5432/tournaments',
      'postgresql://postgres@127.0.0.1:5432/tournaments_test',
      'postgres://user:pass@[::1]:5432/tournaments',
      'postgres://user:pass@LOCALHOST/tournaments',
      'postgres://user@localhost/tournaments?host=/var/run/postgresql',
      'http://localhost:3000',
    ]) {
      expect(() => ensureNotProduction('seed', target, { env })).not.toThrow();
    }
  });

  it('PLT-011 AC3: a remote target without the variable is refused, whatever its host name', () => {
    const env = { NODE_ENV: 'development' };
    for (const target of [
      'postgres://user:pass@db-prod.example.test:5432/tournaments',
      'postgres://user:pass@production-db.internal/tournaments',
      'postgres://user:pass@db.example.test:5432/tournaments',
      'postgres://user:pass@203.0.113.10:5432/tournaments',
      'postgres://user:pass@localhost.example.test/tournaments',
      'postgres://user:pass@localhost/tournaments?host=db.example.test',
      'postgres://user@/tournaments',
      'postgres://user@/tournaments?host=/var/run/postgresql',
      'https://staging.example.test',
      'not a url',
      '',
    ]) {
      expect(() => ensureNotProduction('seed', target, { env }), target).toThrow(REFUSED);
    }
  });

  it('PLT-011 AC3: a remote target passes with ALLOW_SEED=1, and only with the value 1', () => {
    const target = 'postgres://user:pass@db.example.test:5432/tournaments';
    expect(() => ensureNotProduction('seed', target, { env: { NODE_ENV: 'development', ALLOW_SEED: '1' } })).not.toThrow();
    expect(() => ensureNotProduction('seed', 'https://db-prod.example.test', { env: { ALLOW_SEED: '1' } })).not.toThrow();
    expect(() => ensureNotProduction('seed', target, { env: { ALLOW_SEED: '0' } })).toThrow(REFUSED);
    expect(() => ensureNotProduction('seed', target, { env: { ALLOW_SEED: '' } })).toThrow(REFUSED);
  });

  it('PLT-011 AC3: NODE_ENV=production is refused even with ALLOW_SEED=1 and a localhost target', () => {
    const env = { NODE_ENV: 'production', ALLOW_SEED: '1' };
    expect(() => ensureNotProduction('seed', 'postgres://user:pass@localhost/tournaments', { env })).toThrow(
      /Refusing to run seed against production: NODE_ENV is production/,
    );
    expect(() => ensureNotProduction('seed', 'postgres://user:pass@db.example.test/tournaments', { env })).toThrow(REFUSED);
  });

  it('PLT-011 AC3: --allow-prod passes any target, even with NODE_ENV=production', () => {
    const env = { NODE_ENV: 'production' };
    expect(() =>
      ensureNotProduction('seed', 'postgres://user:pass@db-prod.example.test/tournaments', { allowProd: true, env }),
    ).not.toThrow();
    expect(() => ensureNotProduction('seed', 'https://db.example.test', { allowProd: true, env: {} })).not.toThrow();
  });

  it('PLT-011 AC3: the refusal names --allow-prod only for scripts that accept it, and never the address', () => {
    const target = 'postgres://user:secret-pass@db.example.test/tournaments';
    const message = (fn: () => void) => {
      try {
        fn();
      } catch (err) {
        return (err as Error).message;
      }
      return '';
    };
    const seed = message(() => ensureNotProduction('seed', target, { env: {} }));
    expect(seed).toMatch(/ALLOW_SEED=1/);
    expect(seed).toMatch(/--allow-prod/);
    expect(seed).not.toMatch(/example\.test|secret-pass/);
    const load = message(() => ensureNotProduction('load test', target, { allowProdFlag: false, env: {} }));
    expect(load).toMatch(/^PLT-011 AC3: Refusing to run load test/);
    expect(load).not.toMatch(/--allow-prod/);
  });

  it('PLT-011 AC3: without a target it falls back to DATABASE_URL', () => {
    expect(() => ensureNotProduction('seed', undefined, { env: { DATABASE_URL: 'postgres://u@localhost/t' } })).not.toThrow();
    expect(() => ensureNotProduction('seed', undefined, { env: { DATABASE_URL: 'postgres://u@db.example.test/t' } })).toThrow(REFUSED);
  });

  it('PLT-011 AC3: isLocalTarget reads the host exactly', () => {
    expect(isLocalTarget('http://127.0.0.1:4000')).toBe(true);
    expect(isLocalTarget('http://127.0.0.2:4000')).toBe(false);
    expect(isLocalTarget('http://my-localhost:4000')).toBe(false);
  });
});
