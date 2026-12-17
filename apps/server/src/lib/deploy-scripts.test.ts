import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { envSchema, parseEnv } from './env.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const INIT_SCRIPT = resolve(REPO_ROOT, 'compose/init-env.sh').replace(/\\/g, '/');
const DEPLOY_SCRIPT = resolve(REPO_ROOT, 'compose/deploy.sh');
const COMPOSE_FILES = ['compose.yml', 'staging.yml', 'production.yml'];

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'init-env-'));
  dirs.push(dir);
  return dir;
}

// Made-up answers. None of them may appear in the script's output.
const ANSWERS = {
  APP_ORIGIN: 'https://stack.example.test',
  CLOUDFLARE_TUNNEL_TOKEN: 'made-up-tunnel-token-0123',
  TURNSTILE_SITE_KEY: 'made-up-site-key',
  TURNSTILE_SECRET_KEY: 'made-up-turnstile-secret',
  SENTRY_DSN: 'https://abc123@o0.ingest.example.test/42',
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'made-up-smtp-user',
  SMTP_PASS: 'p#a$s$w=made-up',
  SMTP_FROM: 'noreply@example.test',
  ADMIN_1_EMAIL: 'admin.jedna@example.test',
  ADMIN_1_PASSWORD: 'made-up-admin-1-password',
  ADMIN_1_NAME: 'Jana Kováčová',
  ADMIN_2_EMAIL: 'admin.dva@example.test',
  ADMIN_2_PASSWORD: 'made-up-admin-2-password',
  ADMIN_2_NAME: 'Peter Horváth',
};

function stdinFor(answers: Record<string, string>): string {
  return Object.values(answers).join('\n') + '\n';
}

function runInit(target: string, answers: Record<string, string> = ANSWERS) {
  return spawnSync('sh', [INIT_SCRIPT, target.replace(/\\/g, '/')], {
    input: stdinFor(answers),
    encoding: 'utf8',
  });
}

function parseEnvFile(path: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const match = /^([A-Z0-9_]+)='(.*)'$/.exec(line);
    if (match) {
      values[match[1]] = match[2];
    }
  }
  return values;
}

describe('compose/init-env.sh (PLT-008 AC4, #700)', { timeout: 60_000 }, () => {
  it('PLT-008 AC4: writes a .env that the server accepts, with every setting the Compose files require', () => {
    const dir = tempDir();
    const target = join(dir, '.env');
    const result = runInit(target);
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);

    const values = parseEnvFile(target);
    const required = new Set<string>();
    for (const file of COMPOSE_FILES) {
      const text = readFileSync(resolve(REPO_ROOT, 'compose', file), 'utf8');
      for (const match of text.matchAll(/\$\{([A-Z0-9_]+):\?/g)) {
        required.add(match[1]);
      }
    }
    required.delete('IMAGE_TAG'); // set by deploy.sh on every deploy
    for (const name of required) {
      expect(values[name], `${name} is missing or empty`).toBeTruthy();
    }

    // The server's own check, over every name it knows.
    expect(() => parseEnv({ ...values })).not.toThrow();
    const env = parseEnv({ ...values });
    expect(env.NODE_ENV).toBe('production');
    expect(env.BETTER_AUTH_SECRET?.length).toBeGreaterThanOrEqual(32);
    expect(env.REFEREE_COOKIE_SECRET?.length).toBeGreaterThanOrEqual(32);
    for (const name of Object.keys(envSchema.shape)) {
      if (name === 'NODE_ENV' || name === 'PORT') continue;
      expect(name in values, `${name} is not in the file`).toBe(true);
    }
    expect(values.DATABASE_URL).toContain(`:${values.POSTGRES_PASSWORD}@`);
    expect(values.SMTP_PASS).toBe(ANSWERS.SMTP_PASS);
  });

  it('PLT-008 AC4: the file has mode 600', () => {
    const target = join(tempDir(), '.env');
    expect(runInit(target).status).toBe(0);
    if (process.platform === 'win32') {
      // NTFS has no Unix modes; the script checks the mode on the VM, and was tried in a Linux container.
      expect(existsSync(target)).toBe(true);
      return;
    }
    expect(statSync(target).mode & 0o777).toBe(0o600);
  });

  it('PLT-008 AC4: never prints a typed or a generated value', () => {
    const target = join(tempDir(), '.env');
    const result = runInit(target);
    const output = `${result.stdout}\n${result.stderr}`;
    const values = parseEnvFile(target);
    const secrets = [
      ...Object.entries(ANSWERS)
        .filter(([name]) => !['APP_ORIGIN', 'SMTP_PORT'].includes(name))
        .map(([, value]) => value),
      values.POSTGRES_PASSWORD,
      values.BETTER_AUTH_SECRET,
      values.REFEREE_COOKIE_SECRET,
    ];
    for (const secret of secrets) {
      expect(output).not.toContain(secret);
    }
  });

  it('PLT-008 AC4: never overwrites an existing file', () => {
    const dir = tempDir();
    const target = join(dir, '.env');
    expect(runInit(target).status).toBe(0);
    const before = readFileSync(target, 'utf8');
    const second = runInit(target);
    expect(second.status).not.toBe(0);
    expect(second.stderr).toContain('already exists');
    expect(readFileSync(target, 'utf8')).toBe(before);
  });

  it('PLT-008 AC4: generates different secrets each time', () => {
    const a = join(tempDir(), '.env');
    const b = join(tempDir(), '.env');
    runInit(a);
    runInit(b);
    const first = parseEnvFile(a);
    const second = parseEnvFile(b);
    for (const name of ['POSTGRES_PASSWORD', 'BETTER_AUTH_SECRET', 'REFEREE_COOKIE_SECRET']) {
      expect(first[name]).not.toBe(second[name]);
    }
  });

  it('PLT-008 AC4: refuses an address that is not an https origin and writes no file', () => {
    const target = join(tempDir(), '.env');
    const bad = { ...ANSWERS, APP_ORIGIN: 'http://stack.example.test/path' };
    const result = runInit(target, {
      APP_ORIGIN: bad.APP_ORIGIN,
      a: bad.APP_ORIGIN,
      b: bad.APP_ORIGIN,
    });
    expect(result.status).not.toBe(0);
    expect(existsSync(target)).toBe(false);
  });

  it('PLT-008 AC4: leaves optional settings empty when skipped, and still passes the server check', () => {
    const target = join(tempDir(), '.env');
    const minimal = {
      APP_ORIGIN: ANSWERS.APP_ORIGIN,
      CLOUDFLARE_TUNNEL_TOKEN: ANSWERS.CLOUDFLARE_TUNNEL_TOKEN,
      TURNSTILE_SITE_KEY: '',
      TURNSTILE_SECRET_KEY: '',
      SENTRY_DSN: '',
      SMTP_HOST: '',
      ADMIN_1_EMAIL: ANSWERS.ADMIN_1_EMAIL,
      ADMIN_1_PASSWORD: ANSWERS.ADMIN_1_PASSWORD,
      ADMIN_1_NAME: '',
      ADMIN_2_EMAIL: ANSWERS.ADMIN_2_EMAIL,
      ADMIN_2_PASSWORD: ANSWERS.ADMIN_2_PASSWORD,
      ADMIN_2_NAME: '',
    };
    const result = runInit(target, minimal);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain('Turnstile is not complete');
    const values = parseEnvFile(target);
    expect(values.SMTP_HOST).toBe('');
    expect(() => parseEnv({ ...values })).not.toThrow();
  });

  it('PLT-008 AC4: both scripts use Unix line ends', () => {
    for (const name of ['init-env.sh', 'deploy.sh']) {
      expect(readFileSync(resolve(REPO_ROOT, 'compose', name), 'utf8')).not.toContain('\r');
    }
    expect(readFileSync(resolve(REPO_ROOT, '.gitattributes'), 'utf8')).toContain(
      'compose/*.sh text eol=lf',
    );
  });
});

describe('compose/.env.example (PLT-008 AC4, #700)', () => {
  it('PLT-008 AC4: every example value passes the server check, and no tag is "latest"', () => {
    const values: Record<string, string> = {};
    for (const line of readFileSync(resolve(REPO_ROOT, 'compose/.env.example'), 'utf8').split(
      /\r?\n/,
    )) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (match) values[match[1]] = match[2];
    }
    expect(() => parseEnv({ ...values })).not.toThrow();
    expect(values.IMAGE_TAG).not.toBe('latest');
    expect(values.BETTER_AUTH_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(values.REFEREE_COOKIE_SECRET.length).toBeGreaterThanOrEqual(32);
  });
});

describe('compose/deploy.sh (PLT-008 AC3, AC5, #700)', { timeout: 60_000 }, () => {
  it('PLT-008 AC3: refuses a missing .env and a bad tag before touching Docker', () => {
    const dir = tempDir();
    const missing = spawnSync(
      'sh',
      [
        DEPLOY_SCRIPT.replace(/\\/g, '/'),
        'staging',
        'abc',
        '--env-file',
        join(dir, '.env').replace(/\\/g, '/'),
      ],
      {
        encoding: 'utf8',
      },
    );
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain('.env was not found');

    const badStack = spawnSync('sh', [DEPLOY_SCRIPT.replace(/\\/g, '/'), 'prodution', 'abc'], {
      encoding: 'utf8',
    });
    expect(badStack.status).not.toBe(0);
    expect(badStack.stderr).toContain('staging or production');
  });

  it('PLT-008 AC5: no Compose file publishes a port, and the script refuses one that does', () => {
    const script = readFileSync(DEPLOY_SCRIPT, 'utf8');
    expect(script).toContain("grep -q 'published:'");
    for (const file of ['staging.yml', 'production.yml']) {
      expect(readFileSync(resolve(REPO_ROOT, 'compose', file), 'utf8')).not.toMatch(/^\s+ports:/m);
    }
  });

  it('PLT-008 AC3: backs up before it pulls, migrates before it starts, and prints the way back', () => {
    const script = readFileSync(DEPLOY_SCRIPT, 'utf8');
    const at = (text: string) => script.indexOf(text);
    expect(at('pg_dump')).toBeGreaterThan(-1);
    expect(at('pg_dump')).toBeLessThan(at('dc pull'));
    expect(at('dc pull')).toBeLessThan(at('dc run --rm migrate'));
    expect(at('dc run --rm migrate')).toBeLessThan(at('dc up -d ||'));
    expect(at('dc up -d ||')).toBeLessThan(at('State.Health.Status'));
    expect(script).toContain('deploy.sh $STACK previous');
  });
});
