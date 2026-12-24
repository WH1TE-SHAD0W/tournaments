import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../lib/logger.js';
import { createPublicConfigRoutes } from './routes.js';
import { announcePublicConfigProblems, getPublicConfig, publicConfigProblems } from './service.js';

// Made-up values only. Every secret here must never appear in an answer.
const SECRETS = {
  DATABASE_URL: 'postgresql://tournaments:made-up-db-password@postgres:5432/tournaments',
  POSTGRES_PASSWORD: 'made-up-db-password',
  BETTER_AUTH_SECRET: 'made-up-auth-secret-0123456789abcdef0123456789',
  REFEREE_COOKIE_SECRET: 'made-up-cookie-secret-0123456789abcdef012345',
  TURNSTILE_SECRET_KEY: 'made-up-turnstile-secret',
  SMTP_PASS: 'made-up-smtp-password',
  SMTP_USER: 'made-up-smtp-user',
  CLOUDFLARE_TUNNEL_TOKEN: 'made-up-tunnel-token',
  ADMIN_1_PASSWORD: 'made-up-admin-password',
};
const SITE_KEY = '0x4AAAAAAA-made-up-site-key';
const DSN = 'https://abc123@o0.ingest.example.test/42';
/** A made-up commit SHA with ten digits in a row. */
const RELEASE = 'abcdef1234567890abcdefabcdefabcdefabcdef';

function appWith(env: Record<string, string | undefined>) {
  return new Hono().route(
    '/api/config',
    createPublicConfigRoutes(() => env),
  );
}

describe('REG-002 AC3 / PLT-006: public config for the web app (#699)', () => {
  it('REG-002 AC3: answers the site key and the web Sentry address', async () => {
    const res = await appWith({
      ...SECRETS,
      TURNSTILE_SITE_KEY: SITE_KEY,
      SENTRY_DSN: DSN,
    }).request('/api/config');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ turnstileSiteKey: SITE_KEY, sentryDsn: DSN, release: null });
  });

  it('PLT-002 AC3, PLT-006 AC3: answers the running version, exactly as the stack passes it', async () => {
    const res = await appWith({ APP_RELEASE: RELEASE }).request('/api/config');
    expect(await res.json()).toEqual({ turnstileSiteKey: null, sentryDsn: null, release: RELEASE });
  });

  it('PLT-006 AC3: a version that is not a full commit SHA is null and never echoed', () => {
    const wrong = [undefined, '', '   ', 'latest', RELEASE.slice(1), RELEASE.toUpperCase(), `${RELEASE}0`];
    for (const value of wrong) {
      expect(getPublicConfig({ APP_RELEASE: value }).release).toBeNull();
    }
  });

  it('REG-002 AC3: answers null for settings that are not set or empty', async () => {
    const res = await appWith({ TURNSTILE_SITE_KEY: '', SENTRY_DSN: '   ' }).request('/api/config');
    expect(await res.json()).toEqual({ turnstileSiteKey: null, sentryDsn: null, release: null });
  });

  it('PRV-001: no secret in the environment appears in the answer, and only the three fixed names are returned', async () => {
    const res = await appWith({
      ...SECRETS,
      TURNSTILE_SITE_KEY: SITE_KEY,
      SENTRY_DSN: DSN,
      APP_RELEASE: RELEASE,
      SOME_NEW_SETTING: 'made-up-extra-value',
    }).request('/api/config');
    const text = await res.text();
    for (const value of [...Object.values(SECRETS), 'made-up-extra-value']) {
      expect(text).not.toContain(value);
    }
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['release', 'sentryDsn', 'turnstileSiteKey']);
  });

  it('PRV-001: the secret part of an old-style Sentry address is dropped', () => {
    const config = getPublicConfig({
      SENTRY_DSN: 'https://abc123:made-up-dsn-secret@o0.ingest.example.test/42',
    });
    expect(config.sentryDsn).toBe('https://abc123@o0.ingest.example.test/42');
    expect(JSON.stringify(config)).not.toContain('made-up-dsn-secret');
  });

  it('PLT-006: a Sentry address that is not https, or has no project, is not handed to the browser', () => {
    expect(
      getPublicConfig({ SENTRY_DSN: 'http://abc@o0.ingest.example.test/42' }).sentryDsn,
    ).toBeNull();
    expect(
      getPublicConfig({ SENTRY_DSN: 'https://abc@o0.ingest.example.test' }).sentryDsn,
    ).toBeNull();
    expect(getPublicConfig({ SENTRY_DSN: 'not a url' }).sentryDsn).toBeNull();
  });

  it('PLT-006: the address is rebuilt from key, host and path, so a query, a fragment or a secret part never leaves', () => {
    const dirty = 'https://abc123:made-up-dsn-secret@o0.ingest.example.test:8443/7/42?x=1#frag';
    expect(getPublicConfig({ SENTRY_DSN: dirty }).sentryDsn).toBe(
      'https://abc123@o0.ingest.example.test:8443/7/42',
    );
  });

  it('PLT-006: an address without the public key is not handed to the browser', () => {
    expect(
      getPublicConfig({ SENTRY_DSN: 'https://o0.ingest.example.test/42' }).sentryDsn,
    ).toBeNull();
  });

  it('PLT-006: an address the page security policy would not allow is not handed to the browser', () => {
    expect(
      getPublicConfig({ SENTRY_DSN: 'https://abc123@*.example.test/42' }).sentryDsn,
    ).toBeNull();
    expect(
      getPublicConfig({ SENTRY_DSN: 'https://abc123@o0.ingest.example.test;x/42' }).sentryDsn,
    ).toBeNull();
  });

  it('REG-002 AC3: sends a short cache time, not "no-store" and not a long one', async () => {
    const res = await appWith({}).request('/api/config');
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
  });

  it('REG-002 AC3: only GET is answered', async () => {
    const res = await appWith({}).request('/api/config', { method: 'POST' });
    expect(res.status).toBe(404);
  });
});

describe('PLT-008 AC4: start-up check of the public settings (#699)', () => {
  it('REG-002 AC3: a secret without a site key is named', () => {
    expect(publicConfigProblems({ TURNSTILE_SECRET_KEY: SECRETS.TURNSTILE_SECRET_KEY })).toEqual([
      'TURNSTILE_SITE_KEY is missing while TURNSTILE_SECRET_KEY is set',
    ]);
  });

  it('REG-002 AC3: a site key without a secret is named', () => {
    expect(publicConfigProblems({ TURNSTILE_SITE_KEY: SITE_KEY })).toEqual([
      'TURNSTILE_SECRET_KEY is missing while TURNSTILE_SITE_KEY is set',
    ]);
  });

  it('REG-002 AC3: both set, or both absent, is fine', () => {
    expect(
      publicConfigProblems({ TURNSTILE_SITE_KEY: SITE_KEY, TURNSTILE_SECRET_KEY: 'x' }),
    ).toEqual([]);
    expect(publicConfigProblems({ TURNSTILE_SITE_KEY: '', TURNSTILE_SECRET_KEY: '' })).toEqual([]);
  });

  it('REG-002 AC3: in production, no Turnstile secret and no site key is named, because every registration is refused', () => {
    const problems = publicConfigProblems({ NODE_ENV: 'production', TURNSTILE_SECRET_KEY: '' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('TURNSTILE_SECRET_KEY');
    expect(problems[0]).toContain('production');
  });

  it('REG-002 AC3: outside production, no Turnstile settings are not a problem', () => {
    expect(publicConfigProblems({ NODE_ENV: 'development' })).toEqual([]);
    expect(publicConfigProblems({})).toEqual([]);
  });

  it("REG-002 AC3: in production, Cloudflare's published test keys are named", () => {
    const problems = publicConfigProblems({
      NODE_ENV: 'production',
      TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    });
    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).toContain('TURNSTILE_SITE_KEY');
    expect(problems.join('\n')).toContain('TURNSTILE_SECRET_KEY');
    expect(problems.join('\n')).not.toContain('1x0000');
  });

  it('REG-002 AC3: the test keys are fine outside production', () => {
    expect(
      publicConfigProblems({
        NODE_ENV: 'development',
        TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
        TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      }),
    ).toEqual([]);
  });

  it('PLT-006: a Sentry address the web app cannot use is named', () => {
    expect(
      publicConfigProblems({ SENTRY_DSN: 'http://abc@o0.ingest.example.test/42' }),
    ).toHaveLength(1);
  });

  it('PLT-008 AC4: the log names the variable and never prints a value', () => {
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line));
    announcePublicConfigProblems(logger, {
      TURNSTILE_SECRET_KEY: SECRETS.TURNSTILE_SECRET_KEY,
      SENTRY_DSN: 'http://abc123:made-up-dsn-secret@o0.ingest.example.test/42',
    });
    expect(lines).toHaveLength(2);
    const log = lines.join('\n');
    expect(log).toContain('TURNSTILE_SITE_KEY');
    expect(log).toContain('SENTRY_DSN');
    for (const value of [SECRETS.TURNSTILE_SECRET_KEY, 'made-up-dsn-secret', 'abc123']) {
      expect(log).not.toContain(value);
    }
  });
});
