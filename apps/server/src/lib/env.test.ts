import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { EnvValidationError, getPinEncryptionKey, getRefereeCookieSecret, loadEnv, parseEnv } from './env.js';

const VALID_DATABASE_URL = 'postgres://tournaments:tournaments@localhost:5432/tournaments';

describe('server environment configuration', () => {
  it('PLT-008 AC4: parses minimal valid configuration with defaults', () => {
    const env = parseEnv({
      DATABASE_URL: VALID_DATABASE_URL,
    });

    assert.equal(env.NODE_ENV, 'development');
    assert.equal(env.PORT, 3000);
    assert.equal(env.DATABASE_URL, VALID_DATABASE_URL);
    assert.equal(env.APP_ORIGIN, undefined);
    assert.equal(env.BETTER_AUTH_SECRET, undefined);
    assert.equal(env.REFEREE_COOKIE_SECRET, undefined);
    assert.equal(env.TURNSTILE_SITE_KEY, undefined);
    assert.equal(env.TURNSTILE_SECRET_KEY, undefined);
    assert.equal(env.SENTRY_DSN, undefined);
  });

  it('PLT-008 AC4: accepts full valid configuration and coerces PORT', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      PORT: '4100',
      DATABASE_URL: 'postgresql://app:localpass@postgres:5432/tournaments',
      APP_ORIGIN: 'https://rally.example.invalid',
      BETTER_AUTH_SECRET: 'local-dev-better-auth-secret-32-chars',
      REFEREE_COOKIE_SECRET: 'local-dev-referee-cookie-secret-32ch',
      PIN_ENCRYPTION_KEY: 'e'.repeat(64),
      TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      SENTRY_DSN: 'https://examplePublicKey@o0.ingest.sentry.io/0',
    });

    assert.equal(env.NODE_ENV, 'production');
    assert.equal(env.PORT, 4100);
    assert.equal(env.APP_ORIGIN, 'https://rally.example.invalid');
    assert.equal(env.SENTRY_DSN, 'https://examplePublicKey@o0.ingest.sentry.io/0');
  });

  it('PLT-008 AC4: fails when DATABASE_URL is missing and names only the variable', () => {
    assert.throws(
      () => parseEnv({}),
      (err: unknown) => {
        assert.ok(err instanceof EnvValidationError);
        assert.match(err.message, /\bDATABASE_URL\b/);
        assert.ok(err.issues.some((i) => i.variable === 'DATABASE_URL'));
        return true;
      },
    );
  });

  it('PLT-008 AC4: rejects invalid DATABASE_URL without leaking its value', () => {
    const secretLikeValue = 'mysql://user:doNotLeakThisSecretValue@localhost:3306/db';
    assert.throws(
      () => parseEnv({ DATABASE_URL: secretLikeValue }),
      (err: unknown) => {
        assert.ok(err instanceof EnvValidationError);
        assert.match(err.message, /\bDATABASE_URL\b/);
        assert.equal(err.message.includes('doNotLeakThisSecretValue'), false);
        assert.equal(err.message.includes(secretLikeValue), false);
        return true;
      },
    );
  });

  it('PLT-008 AC4: rejects invalid PORT and NODE_ENV without leaking raw values', () => {
    const badPort = 'notAPortSecret99';
    const badNodeEnv = 'customSecretStage';

    for (const badPortCase of [badPort, '', '0', '65536', '3.14']) {
      assert.throws(
        () =>
          parseEnv({
            DATABASE_URL: VALID_DATABASE_URL,
            PORT: badPortCase,
            NODE_ENV: badNodeEnv,
          }),
        (err: unknown) => {
          assert.ok(err instanceof EnvValidationError);
          assert.match(err.message, /\bPORT\b/);
          assert.match(err.message, /\bNODE_ENV\b/);
          assert.equal(err.message.includes(badPort), false);
          assert.equal(err.message.includes(badNodeEnv), false);
          return true;
        },
      );
    }
  });

  it('PLT-008 AC4: validates optional fields when provided and never leaks their values', () => {
    const secretShort = 'short-secret-never-leak';
    const badOrigin = 'ftp://invalid-origin-never-leak/path';
    const badDsn = 'not-a-sentry-dsn-never-leak';

    assert.throws(
      () =>
        parseEnv({
          DATABASE_URL: VALID_DATABASE_URL,
          APP_ORIGIN: badOrigin,
          BETTER_AUTH_SECRET: secretShort,
          REFEREE_COOKIE_SECRET: secretShort,
          SENTRY_DSN: badDsn,
        }),
      (err: unknown) => {
        assert.ok(err instanceof EnvValidationError);
        for (const name of [
          'APP_ORIGIN',
          'BETTER_AUTH_SECRET',
          'REFEREE_COOKIE_SECRET',
          'SENTRY_DSN',
        ]) {
          assert.match(err.message, new RegExp(`\\b${name}\\b`));
        }
        assert.equal(err.message.includes('never-leak'), false);
        assert.equal(err.message.includes(secretShort), false);
        assert.equal(err.message.includes(badOrigin), false);
        assert.equal(err.message.includes(badDsn), false);
        return true;
      },
    );
  });

  it('PLT-008 AC4: loadEnv reads process.env and ignores unrelated OS env variables', () => {
    const prevDatabaseUrl = process.env.DATABASE_URL;
    const prevUnrelated = process.env.UNRELATED_TEST_VAR;
    try {
      process.env.DATABASE_URL = VALID_DATABASE_URL;
      process.env.UNRELATED_TEST_VAR = 'unrelated-value';
      const env = loadEnv();
      assert.equal(env.DATABASE_URL, VALID_DATABASE_URL);
    } finally {
      if (prevDatabaseUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = prevDatabaseUrl;
      }
      if (prevUnrelated === undefined) {
        delete process.env.UNRELATED_TEST_VAR;
      } else {
        process.env.UNRELATED_TEST_VAR = prevUnrelated;
      }
    }
  });

  it('PLT-008 AC4: server entrypoint exits non-zero cleanly when env is invalid without leaking values', () => {
    const isBuiltJs = import.meta.url.endsWith('.js');
    const targetPath = fileURLToPath(
      new URL(isBuiltJs ? '../index.js' : '../index.ts', import.meta.url),
    );

    const leakedToken = 'invalid-db-secret-token-xyz';
    const args = isBuiltJs ? [targetPath] : ['--import', 'tsx', targetPath];
    const result = spawnSync(process.execPath, args, {
      env: {
        ...process.env,
        DATABASE_URL: leakedToken,
      },
      encoding: 'utf8',
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /\bDATABASE_URL\b/);
    assert.equal(result.stderr.includes(leakedToken), false);
    assert.equal(result.stdout.includes(leakedToken), false);
  });

  // The environment Compose passes to the server (${NAME:-} for unset optional
  // settings) when compose/.env.example is used with its optional values empty.
  // Secrets are replaced by fake 32+ character values, as the example asks.
  const composeEnv = {
    NODE_ENV: 'production',
    PORT: '3000',
    APP_ORIGIN: 'https://tournaments.sk',
    DATABASE_URL: 'postgresql://tournaments:changeme@postgres:5432/tournaments',
    BETTER_AUTH_SECRET: 'test-secret-not-real-0123456789abcdef',
    REFEREE_COOKIE_SECRET: 'test-secret-not-real-fedcba9876543210',
    PIN_ENCRYPTION_KEY: 'f'.repeat(64),
    TURNSTILE_SITE_KEY: '',
    TURNSTILE_SECRET_KEY: '',
    SENTRY_DSN: '',
  };

  it('PLT-008 AC2: empty optional settings, as Compose passes them from .env.example, count as absent', () => {
    const env = parseEnv(composeEnv);
    assert.equal(env.TURNSTILE_SITE_KEY, undefined);
    assert.equal(env.TURNSTILE_SECRET_KEY, undefined);
    assert.equal(env.SENTRY_DSN, undefined);
  });

  // Exception on purpose: BETTER_AUTH_SECRET and REFEREE_COOKIE_SECRET are not covered here.
  // An empty signing secret must stop the server, because the code would otherwise sign
  // with a built-in (public) text. See the next test.
  it('PLT-008 AC2: every other optional setting without a default, left empty or blank, counts as absent', () => {
    const env = parseEnv({
      DATABASE_URL: composeEnv.DATABASE_URL,
      APP_ORIGIN: '',
      TURNSTILE_SITE_KEY: '',
      TURNSTILE_SECRET_KEY: ' ',
      SMTP_HOST: '',
      SMTP_PORT: '',
      SMTP_USER: '',
      SMTP_PASS: '',
      SMTP_FROM: '',
      SENTRY_DSN: '',
    });
    for (const key of [
      'APP_ORIGIN',
      'TURNSTILE_SITE_KEY',
      'TURNSTILE_SECRET_KEY',
      'SMTP_HOST',
      'SMTP_PORT',
      'SMTP_USER',
      'SMTP_PASS',
      'SMTP_FROM',
      'SENTRY_DSN',
    ] as const) {
      assert.equal(env[key], undefined, key);
    }
  });

  it('PLT-008 AC4: a required setting that is empty still stops the server and the error names it, never a value', () => {
    for (const empty of ['', '   ']) {
      assert.throws(
        () => parseEnv({ ...composeEnv, DATABASE_URL: empty }),
        (err: unknown) => {
          assert.ok(err instanceof EnvValidationError);
          assert.match(err.message, /\bDATABASE_URL\b/);
          return true;
        },
      );
    }
    assert.throws(() => parseEnv({ ...composeEnv, DATABASE_URL: undefined }), EnvValidationError);
  });

  it('PLT-008 AC4: a filled optional setting that is invalid is still refused without leaking its value', () => {
    assert.throws(
      () => parseEnv({ ...composeEnv, SENTRY_DSN: 'not-a-dsn-never-leak' }),
      (err: unknown) => {
        assert.ok(err instanceof EnvValidationError);
        assert.match(err.message, /\bSENTRY_DSN\b/);
        assert.equal(err.message.includes('never-leak'), false);
        return true;
      },
    );
  });

  it('PLT-008 AC4: an empty or too short BETTER_AUTH_SECRET or REFEREE_COOKIE_SECRET still stops the server and names the variable', () => {
    for (const name of ['BETTER_AUTH_SECRET', 'REFEREE_COOKIE_SECRET'] as const) {
      for (const bad of ['', '   ', 'too-short-test-value']) {
        assert.throws(
          () => parseEnv({ ...composeEnv, [name]: bad }),
          (err: unknown) => {
            assert.ok(err instanceof EnvValidationError);
            assert.match(err.message, new RegExp(`\\b${name}\\b`));
            assert.equal(err.message.includes('too-short-test-value'), false);
            return true;
          },
        );
      }
    }
  });

  it('PLT-008 AC2: without TURNSTILE_SECRET_KEY in production the captcha check refuses, it never skips', async () => {
    const saved = { ...process.env };
    try {
      Object.assign(process.env, composeEnv, { NODE_ENV: 'production' });
      const { verifyTurnstileToken } = await import('../modules/registration/turnstile.js');
      assert.equal(await verifyTurnstileToken('test-token-not-real'), false);
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  });

  it('PLT-008 AC4: in production the server refuses to start without REFEREE_COOKIE_SECRET or BETTER_AUTH_SECRET and names the variable', () => {
    for (const name of ['REFEREE_COOKIE_SECRET', 'BETTER_AUTH_SECRET'] as const) {
      const env: Record<string, string | undefined> = { ...composeEnv, NODE_ENV: 'production' };
      delete env[name];
      assert.throws(
        () => parseEnv(env),
        (err: unknown) => {
          assert.ok(err instanceof EnvValidationError);
          assert.match(err.message, new RegExp(`\\b${name}\\b`));
          return true;
        },
      );
    }
    // outside production they stay optional
    assert.doesNotThrow(() =>
      parseEnv({ DATABASE_URL: composeEnv.DATABASE_URL, NODE_ENV: 'development' }),
    );
  });

  it('PLT-008 AC4: the same value for both secrets is refused without leaking it', () => {
    const same = 'test-secret-not-real-same-0123456789ab';
    assert.throws(
      () => parseEnv({ ...composeEnv, BETTER_AUTH_SECRET: same, REFEREE_COOKIE_SECRET: same }),
      (err: unknown) => {
        assert.ok(err instanceof EnvValidationError);
        assert.match(err.message, /\bREFEREE_COOKIE_SECRET\b/);
        assert.equal(err.message.includes(same), false);
        return true;
      },
    );
  });

  it('SCO-001: getRefereeCookieSecret has no built-in value: production throws and names it, development makes a random one', () => {
    assert.throws(
      () => getRefereeCookieSecret({ NODE_ENV: 'production' }),
      (err: unknown) => err instanceof EnvValidationError && /\bREFEREE_COOKIE_SECRET\b/.test(err.message),
    );
    assert.throws(() => getRefereeCookieSecret({ NODE_ENV: 'production', REFEREE_COOKIE_SECRET: 'short' }), EnvValidationError);
    const dev = getRefereeCookieSecret({ NODE_ENV: 'development' });
    assert.ok(dev.length >= 32);
    assert.equal(getRefereeCookieSecret({ NODE_ENV: 'test' }), dev);
    assert.notEqual(dev, 'tournaments-referee-secret-key');
    assert.equal(getRefereeCookieSecret({ REFEREE_COOKIE_SECRET: composeEnv.REFEREE_COOKIE_SECRET }), composeEnv.REFEREE_COOKIE_SECRET);
  });

  it('PLT-013 AC2: in production the server refuses to start without a 32-byte PIN_ENCRYPTION_KEY and never prints it', () => {
    const missing: Record<string, string | undefined> = { ...composeEnv };
    delete missing.PIN_ENCRYPTION_KEY;
    for (const bad of [undefined, '', 'a'.repeat(62), 'a'.repeat(66), 'g'.repeat(64), 'c2hvcnQ=']) {
      const env = { ...missing, ...(bad === undefined ? {} : { PIN_ENCRYPTION_KEY: bad }) };
      assert.throws(
        () => parseEnv(env),
        (err: unknown) =>
          err instanceof EnvValidationError &&
          /\bPIN_ENCRYPTION_KEY\b/.test(err.message) &&
          (bad === undefined || bad === '' || !err.message.includes(bad)),
      );
      assert.throws(() => getPinEncryptionKey(env), EnvValidationError);
    }
    // 64 hex characters or base64 of exactly 32 bytes are accepted.
    assert.equal(getPinEncryptionKey({ NODE_ENV: 'production', PIN_ENCRYPTION_KEY: 'ab'.repeat(32) }).length, 32);
    const base64 = Buffer.alloc(32, 7).toString('base64');
    assert.equal(parseEnv({ ...composeEnv, PIN_ENCRYPTION_KEY: base64 }).PIN_ENCRYPTION_KEY, base64);
    assert.deepEqual(getPinEncryptionKey({ NODE_ENV: 'production', PIN_ENCRYPTION_KEY: base64 }), Buffer.alloc(32, 7));
  });

  it('PLT-013 AC2: in development and tests a fixed non-production key is used when none is set', () => {
    const dev = getPinEncryptionKey({ NODE_ENV: 'development' });
    assert.equal(dev.length, 32);
    assert.deepEqual(getPinEncryptionKey({ NODE_ENV: 'test' }), dev);
    assert.notDeepEqual(getPinEncryptionKey({ NODE_ENV: 'test', PIN_ENCRYPTION_KEY: 'ab'.repeat(32) }), dev);
  });

  it('PLT-013 AC1: the key is documented in .env.example without a value and passed by every Compose stack', async () => {
    const { readFileSync } = await import('node:fs');
    const root = fileURLToPath(new URL('../../../../', import.meta.url));
    const example = readFileSync(`${root}.env.example`, 'utf8');
    assert.match(example, /^# PIN_ENCRYPTION_KEY=$/m);
    for (const stack of ['compose.yml', 'staging.yml', 'production.yml']) {
      assert.match(readFileSync(`${root}compose/${stack}`, 'utf8'), /PIN_ENCRYPTION_KEY: \$\{PIN_ENCRYPTION_KEY:\?/);
    }
  });
});
