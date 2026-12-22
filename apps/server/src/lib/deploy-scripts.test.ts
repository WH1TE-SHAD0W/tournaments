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
  STACK: 'staging',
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
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  R2_ACCESS_KEY_ID: 'made-up-r2-key-id',
  R2_SECRET_ACCESS_KEY: 'made-up-r2-secret',
  R2_BUCKET: 'made-up-uploads',
  R2_JURISDICTION: 'eu',
  GEMINI_API_KEY: 'made-up-gemini-key',
  GEMINI_MODEL: 'gemini-made-up-9.9',
  BACKUP_ENDPOINT: 'https://made-up-account.eu.r2.example.test',
  BACKUP_BUCKET_NAME: 'made-up-backups',
  BACKUP_KEY_ID: 'made-up-backup-key-id',
  BACKUP_KEY_SECRET: 'made-up-backup-secret',
  BACKUP_AGE_RECIPIENT: 'age1madeuprecipient0123',
};

// The optional R2, Gemini and backup sets, skipped (#1466): one empty answer each.
const SKIP_OPTIONAL = { R2_ACCOUNT_ID: '', GEMINI_API_KEY: '', BACKUP_ENDPOINT: '' };

// Passwords are asked twice.
function stdinFor(answers: Record<string, string>): string {
  const lines = Object.entries(answers).flatMap(([name, value]) =>
    name.endsWith('_PASSWORD') ? [value, value] : [value],
  );
  return lines.join('\n') + '\n';
}

function runInit(target: string, answers: Record<string, string> = ANSWERS) {
  return runInitWithInput(target, stdinFor(answers));
}

function runInitWithInput(target: string, input: string) {
  return spawnSync('sh', [INIT_SCRIPT, target.replace(/\\/g, '/')], { input, encoding: 'utf8' });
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

  it('PLT-008 AC4: writes the stack it was made for', () => {
    const target = join(tempDir(), '.env');
    expect(runInit(target).status).toBe(0);
    expect(parseEnvFile(target).STACK).toBe('staging');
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
        .filter(([name]) => !['STACK', 'APP_ORIGIN', 'SMTP_PORT', 'R2_JURISDICTION'].includes(name))
        .map(([, value]) => value),
      values.POSTGRES_PASSWORD,
      values.BETTER_AUTH_SECRET,
      values.REFEREE_COOKIE_SECRET,
    ];
    for (const secret of secrets) {
      expect(output).not.toContain(secret);
    }
  });

  it('PLT-008 AC4: never overwrites an existing file, and says a new file does not fit an old database', () => {
    const dir = tempDir();
    const target = join(dir, '.env');
    expect(runInit(target).status).toBe(0);
    const before = readFileSync(target, 'utf8');
    const second = runInit(target);
    expect(second.status).not.toBe(0);
    expect(second.stderr).toContain('already exists');
    expect(second.stderr).toContain('does not work with an existing database');
    expect(readFileSync(target, 'utf8')).toBe(before);
  });

  it('PLT-008 AC4: generates different secrets each time', () => {
    const a = join(tempDir(), '.env');
    const b = join(tempDir(), '.env');
    runInit(a);
    runInit(b);
    const first = parseEnvFile(a);
    const second = parseEnvFile(b);
    for (const name of [
      'POSTGRES_PASSWORD',
      'BETTER_AUTH_SECRET',
      'REFEREE_COOKIE_SECRET',
      'PIN_ENCRYPTION_KEY',
    ]) {
      expect(first[name]).not.toBe(second[name]);
    }
  });

  it('PLT-008 AC4: explains a wrong answer, asks the same question again and keeps the earlier answers', () => {
    const target = join(tempDir(), '.env');
    const input =
      [
        'stagin', // not a stack
        'staging',
        'https://stack.example.test/', // a / at the end
        'https://stack.example.test',
        ANSWERS.CLOUDFLARE_TUNNEL_TOKEN,
        '', // Turnstile site key
        '', // Turnstile secret
        '', // Sentry
        '', // SMTP host
        ANSWERS.ADMIN_1_EMAIL,
        'made-up-admin-1-password',
        'made-up-admin-1-different', // the two differ
        'made-up-admin-1-password',
        'made-up-admin-1-password',
        '',
        ANSWERS.ADMIN_2_EMAIL,
        'short',
        'short', // under 12
        'made-up-admin-2-password',
        'made-up-admin-2-password',
        '',
        '', // R2
        '', // Gemini
        '', // backups
      ].join('\n') + '\n';
    const result = runInitWithInput(target, input);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain('Type exactly staging or production');
    expect(result.stderr).toContain('no / at the end');
    expect(result.stderr).toContain('The two entries are different');
    expect(result.stderr).toContain('12 to 128 characters');
    const values = parseEnvFile(target);
    expect(values.APP_ORIGIN).toBe('https://stack.example.test');
    expect(values.ADMIN_1_PASSWORD).toBe('made-up-admin-1-password');
    expect(values.ADMIN_2_PASSWORD).toBe('made-up-admin-2-password');
  });

  it('PLT-008 AC4: refuses a value that ends with a backslash and writes no file', () => {
    const target = join(tempDir(), '.env');
    const result = runInitWithInput(
      target,
      ['staging', 'https://stack.example.test', 'token-ends-with-backslash\\'].join('\n') + '\n',
    );
    expect(result.status).not.toBe(0); // the input ended while the token was still open
    expect(result.stderr).toContain('must not end with a backslash');
    expect(existsSync(target)).toBe(false);
  });

  it('PLT-008 AC4: stops when the folder does not exist, before asking anything', () => {
    const result = runInitWithInput('/nonexistent-folder-for-test/.env', '');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('does not exist');
  });

  it('PLT-008 AC4: leaves optional settings empty when skipped, and still passes the server check', () => {
    const target = join(tempDir(), '.env');
    const minimal = {
      STACK: 'production',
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
      ...SKIP_OPTIONAL,
    };
    const result = runInit(target, minimal);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain('Turnstile is not complete');
    const values = parseEnvFile(target);
    expect(values.SMTP_HOST).toBe('');
    expect(values.STACK).toBe('production');
    expect(() => parseEnv({ ...values })).not.toThrow();
    // #1466 AC1: skipped optional sets are written empty, and no rclone file is made.
    for (const name of [
      'R2_ACCOUNT_ID',
      'R2_BUCKET',
      'GEMINI_API_KEY',
      'GEMINI_MODEL',
      'BACKUP_BUCKET',
      'SIGNUP_RATE_LIMIT',
    ]) {
      expect(values[name], name).toBe('');
    }
    expect(result.stderr).toContain('uploads are off');
    expect(existsSync(join(dirname(target), 'backup_rclone.conf'))).toBe(false);
  });

  it('#1466 AC1: writes the R2, Gemini and backup settings it was given', () => {
    const target = join(tempDir(), '.env');
    expect(runInit(target).status).toBe(0);
    const values = parseEnvFile(target);
    for (const name of [
      'R2_ACCOUNT_ID',
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_BUCKET',
      'R2_JURISDICTION',
      'GEMINI_API_KEY',
      'GEMINI_MODEL',
      'BACKUP_AGE_RECIPIENT',
    ] as const) {
      expect(values[name], name).toBe(ANSWERS[name]);
    }
    expect(values.BACKUP_BUCKET).toBe(`r2:${ANSWERS.BACKUP_BUCKET_NAME}`);
    expect('SIGNUP_RATE_LIMIT' in values).toBe(true);
    // The backup token is only in the rclone file, never in the .env.
    expect(readFileSync(target, 'utf8')).not.toContain(ANSWERS.BACKUP_KEY_SECRET);
    expect(() => parseEnv({ ...values })).not.toThrow();
  });

  it('#1466 AC2: asks again for a Gemini model the server would refuse', () => {
    const target = join(tempDir(), '.env');
    const answers = Object.entries(ANSWERS).flatMap(([name, value]) => {
      if (name === 'GEMINI_MODEL') return ['Gemini 3.5 Flash', value];
      return name.endsWith('_PASSWORD') ? [value, value] : [value];
    });
    const result = runInitWithInput(target, answers.join('\n') + '\n');
    expect(result.status).toBe(0);
    expect(result.stderr).toContain('A model name has only lower-case letters');
    expect(parseEnvFile(target).GEMINI_MODEL).toBe(ANSWERS.GEMINI_MODEL);
  });

  it('#1466 AC3: writes backup_rclone.conf next to the .env with mode 600, and never overwrites it', () => {
    const dir = tempDir();
    const target = join(dir, '.env');
    expect(runInit(target).status).toBe(0);
    const rclone = join(dir, 'backup_rclone.conf');
    const text = readFileSync(rclone, 'utf8');
    expect(text).toContain('[r2]');
    expect(text).toContain(`access_key_id = ${ANSWERS.BACKUP_KEY_ID}`);
    expect(text).toContain(`secret_access_key = ${ANSWERS.BACKUP_KEY_SECRET}`);
    expect(text).toContain(`endpoint = ${ANSWERS.BACKUP_ENDPOINT}`);
    if (process.platform !== 'win32') expect(statSync(rclone).mode & 0o777).toBe(0o600);

    // A second .env in the same folder: the existing rclone file stops it before any question.
    rmSync(target);
    const second = runInit(target);
    expect(second.status).not.toBe(0);
    expect(second.stderr).toContain('backup_rclone.conf already exists');
    expect(existsSync(target)).toBe(false);
    expect(readFileSync(rclone, 'utf8')).toBe(text);
  });

  it('PLT-008 AC4: the scripts use Unix line ends', () => {
    for (const name of ['init-env.sh', 'deploy.sh']) {
      expect(readFileSync(resolve(REPO_ROOT, 'compose', name), 'utf8')).not.toContain('\r');
    }
    expect(readFileSync(resolve(REPO_ROOT, '.gitattributes'), 'utf8')).toContain(
      'compose/*.sh text eol=lf',
    );
  });
});

describe('compose/.env.example (PLT-008 AC4, #700)', () => {
  it('PLT-008 AC4: no tag is "latest", and the secrets are long enough for the server', () => {
    const values: Record<string, string> = {};
    for (const line of readFileSync(resolve(REPO_ROOT, 'compose/.env.example'), 'utf8').split(
      /\r?\n/,
    )) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (match) values[match[1]] = match[2];
    }
    expect(values.IMAGE_TAG).not.toBe('latest');
    expect(values.BETTER_AUTH_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(values.REFEREE_COOKIE_SECRET.length).toBeGreaterThanOrEqual(32);
    // Placeholders: deploy.sh refuses a .env that still holds them.
    expect(values.BETTER_AUTH_SECRET).toContain('replace-with');
  });
});

describe('compose/deploy.sh, static checks (PLT-008 AC3, AC5, #700)', { timeout: 60_000 }, () => {
  it('PLT-008 AC3: refuses a missing .env and a bad stack before touching Docker', () => {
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
      { encoding: 'utf8' },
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
});
