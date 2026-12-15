import { describe, it, expect } from 'vitest';
import { ensureNotProduction } from './prod-guard.js';

describe('Production Guard (PLT-011)', () => {
  it('PLT-011 AC3: allows non-production by default', () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      expect(() => ensureNotProduction('seed', 'postgres://localhost/test')).not.toThrow();
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  it('PLT-011 AC3: refuses production NODE_ENV or production URL without allowProd flag', () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(() => ensureNotProduction('seed', 'postgres://localhost/test')).toThrow(
        /Refusing to run seed against production/
      );
    } finally {
      process.env.NODE_ENV = originalEnv;
    }

    expect(() => ensureNotProduction('rehearsal', 'postgres://user:pass@production-db.internal/tournaments')).toThrow(
      /Refusing to run rehearsal against production/
    );
  });

  it('PLT-011 AC3: permits execution when allowProd flag is provided', () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(() => ensureNotProduction('seed', 'postgres://production-db', { allowProd: true })).not.toThrow();
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });
});
