import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// These tests run compose/cluster/init-prod-env.sh with its answers on standard input, in temporary
// folders outside any git work tree, as deploy-scripts.test.ts does for compose/init-env.sh. Every
// answer is made up; no real host, key, bucket or tailnet appears here.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const SCRIPT = resolve(REPO_ROOT, 'compose/cluster/init-prod-env.sh');
const CLUSTER = resolve(REPO_ROOT, 'compose/cluster/cluster.yml');
const NODE_ENV_EXAMPLE = resolve(REPO_ROOT, 'compose/cluster/node.env.example');
const PROD_ENV_EXAMPLE = resolve(REPO_ROOT, 'compose/cluster/prod.env.example');

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'init-prod-env-'));
  dirs.push(dir);
  return dir;
}

// In the order the script asks. Passwords are asked twice; the SMTP block only when SMTP_HOST is set.
const ANSWERS: [string, string][] = [
  ['APP_ORIGIN', 'https://prod.example.test'],
  ['CLOUDFLARE_TUNNEL_TOKEN', 'made-up-tunnel-token-0123'],
  ['TS_AUTHKEY', 'tskey-auth-made-up-0123'],
  ['TS_TAILNET_SUFFIX', 'made-up-tailnet.ts.net'],
  ['TURNSTILE_SITE_KEY', 'made-up-site-key'],
  ['TURNSTILE_SECRET_KEY', 'made-up-turnstile-secret'],
  ['SENTRY_DSN', 'https://abc123@o0.ingest.example.test/42'],
  ['SMTP_HOST', 'smtp.example.test'],
  ['SMTP_PORT', ''],
  ['SMTP_USER', 'made-up-smtp-user'],
  ['SMTP_PASS', 'p#a$s$w=made-up'],
  ['SMTP_FROM', 'noreply@example.test'],
  ['ADMIN_1_EMAIL', 'admin.jedna@example.test'],
  ['ADMIN_1_PASSWORD', 'made-up-admin-1-password'],
  ['ADMIN_1_NAME', 'Jana Kováčová'],
  ['ADMIN_2_EMAIL', 'admin.dva@example.test'],
  ['ADMIN_2_PASSWORD', 'made-up-admin-2-password'],
  ['ADMIN_2_NAME', ''],
  ['BACKUP_ENDPOINT', 'https://made-up-account.eu.r2.example.test'],
  ['BACKUP_BUCKET_NAME', 'made-up-bucket'],
  ['BACKUP_KEY_ID', 'made-up-key-id'],
  ['BACKUP_KEY_SECRET', 'made-up-key-secret'],
  ['BACKUP_AGE_RECIPIENT', 'age1madeup0123'],
];

function stdinFor(answers: [string, string][]): string {
  return (
    answers
      .flatMap(([name, value]) => (name.endsWith('_PASSWORD') ? [value, value] : [value]))
      .join('\n') + '\n'
  );
}

function without(names: string[]): [string, string][] {
  return ANSWERS.filter(([name]) => !names.includes(name));
}

function withAnswer(name: string, ...values: string[]): string {
  const lines: string[] = [];
  for (const [n, v] of ANSWERS) {
    if (n === name) lines.push(...values);
    else lines.push(...(n.endsWith('_PASSWORD') ? [v, v] : [v]));
  }
  return lines.join('\n') + '\n';
}

function run(target: string, input = stdinFor(ANSWERS), path = process.env.PATH ?? '') {
  const r = spawnSync('/bin/sh', [SCRIPT, target], {
    input,
    encoding: 'utf8',
    timeout: 30_000,
    env: { PATH: path, HOME: dirname(target) },
  });
  return {
    status: r.status,
    stdout: r.stdout,
    stderr: r.stderr,
    output: `${r.stdout}\n${r.stderr}`,
  };
}

function parseEnvFile(path: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const match = /^([A-Z0-9_]+)='(.*)'$/.exec(line);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

const GENERATED = [
  'POSTGRES_SUPERUSER_PASSWORD',
  'POSTGRES_REPLICATION_PASSWORD',
  'POSTGRES_REWIND_PASSWORD',
  'POSTGRES_APP_PASSWORD',
  'PATRONI_RESTAPI_PASSWORD',
  'BETTER_AUTH_SECRET',
  'REFEREE_COOKIE_SECRET',
  'PIN_ENCRYPTION_KEY',
];

describe(
  'compose/cluster/init-prod-env.sh (PLT-015, PLT-008 AC4, PLT-007)',
  { timeout: 60_000 },
  () => {
    it('PLT-008 AC4: writes prod.env with STACK=production, every typed value and generated hex secrets', () => {
      const dir = tempDir();
      const target = join(dir, 'prod.env');
      const r = run(target);
      expect(r.status, r.stderr).toBe(0);
      const values = parseEnvFile(target);
      expect(values.STACK).toBe('production');
      expect(values.NODE_ENV).toBe('production');
      expect(values.TS_TAGS).toBe('tag:tournaments-prod');
      expect(values.APP_ORIGIN).toBe('https://prod.example.test');
      expect(values.SMTP_PASS).toBe('p#a$s$w=made-up');
      expect(values.SMTP_PORT).toBe('587'); // the default when Enter is pressed
      expect(values.ADMIN_1_NAME).toBe('Jana Kováčová');
      expect(values.ADMIN_2_NAME).toBe('Admin Two'); // the default
      expect(values.BACKUP_BUCKET).toBe('r2:made-up-bucket');
      expect(values.BACKUP_AGE_RECIPIENT).toBe('age1madeup0123');
      for (const name of GENERATED.slice(0, 5))
        expect(values[name], name).toMatch(/^[0-9a-f]{48}$/);
      for (const name of GENERATED.slice(5)) expect(values[name], name).toMatch(/^[0-9a-f]{64}$/);
      expect(new Set(GENERATED.map((name) => values[name])).size).toBe(GENERATED.length);
      // IMAGE_TAG is the deploy's, the per-node lines are Ansible's (node.env.example).
      expect('IMAGE_TAG' in values).toBe(false);
      expect('NODE_NAME' in values).toBe(false);
      // The bucket's token is never in prod.env.
      expect(readFileSync(target, 'utf8')).not.toContain('made-up-key-secret');
    });

    it('PLT-015: prod.env and node.env.example together set every variable cluster.yml requires', () => {
      const target = join(tempDir(), 'prod.env');
      expect(run(target).status).toBe(0);
      const values = parseEnvFile(target);
      for (const line of readFileSync(NODE_ENV_EXAMPLE, 'utf8').split('\n')) {
        const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
        if (match) values[match[1]] = match[2];
      }
      const required = new Set<string>();
      for (const match of readFileSync(CLUSTER, 'utf8').matchAll(/\$\{([A-Z0-9_]+):\?/g)) {
        required.add(match[1]);
      }
      expect(required.size).toBeGreaterThan(0);
      for (const name of required) expect(values[name], `${name} is missing or empty`).toBeTruthy();
    });

    it('PLT-015: every name it writes is documented in prod.env.example', () => {
      const target = join(tempDir(), 'prod.env');
      expect(run(target).status).toBe(0);
      const names = (text: string) => [...text.matchAll(/^([A-Z0-9_]+)=/gm)].map((m) => m[1]);
      const documented = new Set(names(readFileSync(PROD_ENV_EXAMPLE, 'utf8')));
      for (const name of names(readFileSync(target, 'utf8'))) {
        expect(documented.has(name), `${name} is not in prod.env.example`).toBe(true);
      }
    });

    it('PLT-007: writes backup_rclone.conf next to prod.env with only the r2 remote', () => {
      const dir = tempDir();
      expect(run(join(dir, 'prod.env')).status).toBe(0);
      const rclone = readFileSync(join(dir, 'backup_rclone.conf'), 'utf8');
      expect(rclone).toContain('[r2]\ntype = s3\nprovider = Cloudflare\n');
      expect(rclone).toContain('access_key_id = made-up-key-id\n');
      expect(rclone).toContain('secret_access_key = made-up-key-secret\n');
      expect(rclone).toContain('endpoint = https://made-up-account.eu.r2.example.test\n');
      expect(rclone).toContain('acl = private\n');
      expect(rclone.match(/^\[/gm)).toHaveLength(1);
    });

    it('PLT-008 AC4: both files have mode 600', () => {
      const dir = tempDir();
      expect(run(join(dir, 'prod.env')).status).toBe(0);
      expect(statSync(join(dir, 'prod.env')).mode & 0o777).toBe(0o600);
      expect(statSync(join(dir, 'backup_rclone.conf')).mode & 0o777).toBe(0o600);
    });

    it('PLT-008 AC4: never prints a typed or a generated value', () => {
      const target = join(tempDir(), 'prod.env');
      const r = run(target);
      expect(r.status).toBe(0);
      const values = parseEnvFile(target);
      const secrets = [
        ...ANSWERS.filter(
          ([name, v]) => v && !['APP_ORIGIN', 'SMTP_HOST', 'SMTP_PORT'].includes(name),
        ).map(([, v]) => v),
        ...GENERATED.map((name) => values[name]),
      ];
      for (const secret of secrets) expect(r.output, 'a value was printed').not.toContain(secret);
      expect(r.stdout).toBe('');
    });

    it('PLT-008 AC4: without SMTP_HOST the SMTP questions are skipped and the lines are empty', () => {
      const target = join(tempDir(), 'prod.env');
      const answers = without(['SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM']).map(
        ([n, v]): [string, string] => [n, n === 'SMTP_HOST' ? '' : v],
      );
      expect(run(target, stdinFor(answers)).status).toBe(0);
      const values = parseEnvFile(target);
      for (const name of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM']) {
        expect(values[name], name).toBe('');
      }
    });

    it('PLT-008 AC4: without both Turnstile keys it warns that registration is refused', () => {
      const target = join(tempDir(), 'prod.env');
      const input = withAnswer('TURNSTILE_SECRET_KEY', '');
      const r = run(target, input);
      expect(r.status).toBe(0);
      expect(r.stderr).toContain('Warning: Turnstile is not complete.');
      expect(run(join(tempDir(), 'prod.env')).stderr).not.toContain('Turnstile is not complete');
    });

    it.each([
      ['APP_ORIGIN', 'http://prod.example.test', 'The address must start with https://'],
      [
        'APP_ORIGIN',
        'https://prod.example.test/',
        'Remove the / and everything after the host name.',
      ],
      ['TS_AUTHKEY', 'made-up-key', 'A Tailscale auth key starts with tskey-auth-.'],
      [
        'TS_TAILNET_SUFFIX',
        'made-up-tailnet.example.test',
        'Write the tailnet name as <name>.ts.net',
      ],
      ['TS_TAILNET_SUFFIX', 'Made-Up.ts.net', 'Only lower-case letters, digits, dots and hyphens.'],
      [
        'SENTRY_DSN',
        'https://example.test',
        'Write the Sentry address as https://<key>@<host>/<project>.',
      ],
      ['SMTP_PORT', '70000', 'A port is a number from 1 to 65535.'],
      ['SMTP_FROM', 'noreply', 'This is not an email address'],
      ['ADMIN_1_EMAIL', '', 'A value is required.'],
      [
        'BACKUP_ENDPOINT',
        'https://made-up.example.test/bucket',
        'Write only https://<host>, with no / and no spaces.',
      ],
      [
        'BACKUP_BUCKET_NAME',
        'Made_Up',
        'A bucket name has only lower-case letters, digits and dashes',
      ],
      ['BACKUP_BUCKET_NAME', 'ab', 'A bucket name has 3 to 63 characters.'],
      [
        'BACKUP_AGE_RECIPIENT',
        'AGE-SECRET-KEY-1MADEUP',
        'An age public key has only lower-case letters and digits.',
      ],
      ['BACKUP_AGE_RECIPIENT', 'made1up', 'An age public key starts with age1.'],
      [
        'CLOUDFLARE_TUNNEL_TOKEN',
        "made'up",
        'The value must not contain a single quote or a line break.',
      ],
      ['CLOUDFLARE_TUNNEL_TOKEN', 'made-up\\', 'The value must not end with a backslash'],
    ])('PLT-008 AC4: a wrong %s (%j) is explained and asked again', (name, wrong, message) => {
      const target = join(tempDir(), 'prod.env');
      const right = ANSWERS.find(([n]) => n === name)![1] || '587';
      const r = run(target, withAnswer(name, wrong, right));
      expect(r.status, r.stderr).toBe(0);
      expect(r.stderr).toContain(message);
      if (name === 'BACKUP_ENDPOINT') {
        expect(readFileSync(join(dirname(target), 'backup_rclone.conf'), 'utf8')).toContain(
          `endpoint = ${right}\n`,
        );
      } else if (name === 'BACKUP_BUCKET_NAME') {
        expect(parseEnvFile(target).BACKUP_BUCKET).toBe(`r2:${right}`);
      } else {
        expect(parseEnvFile(target)[name]).toBe(right);
      }
    });

    it.each([
      [
        'two different entries',
        ['made-up-password-one', 'made-up-password-two'],
        'The two entries are different.',
      ],
      ['too short', ['short', 'short'], 'The password must have 12 to 128 characters.'],
      [
        'too long',
        ['x'.repeat(129), 'x'.repeat(129)],
        'The password must have 12 to 128 characters.',
      ],
      [
        'a single quote',
        ["made-up-pass'word", "made-up-pass'word"],
        'must not contain a single quote',
      ],
    ])('PLT-008 AC4: an admin password with %s is asked again', (_label, wrong, message) => {
      const target = join(tempDir(), 'prod.env');
      const pw = 'made-up-admin-1-password';
      const r = run(target, withAnswer('ADMIN_1_PASSWORD', ...wrong, pw, pw));
      expect(r.status, r.stderr).toBe(0);
      expect(r.stderr).toContain(message);
      expect(parseEnvFile(target).ADMIN_1_PASSWORD).toBe(pw);
    });

    it('PLT-008 AC4: a 12-character password is accepted (the lower bound)', () => {
      const target = join(tempDir(), 'prod.env');
      const pw = 'made-up-1234';
      expect(pw).toHaveLength(12);
      expect(run(target, withAnswer('ADMIN_1_PASSWORD', pw, pw)).status).toBe(0);
      expect(parseEnvFile(target).ADMIN_1_PASSWORD).toBe(pw);
    });

    it('PLT-008 AC4: input that ends early stops with exit 1 and writes nothing', () => {
      const dir = tempDir();
      const target = join(dir, 'prod.env');
      const lines = stdinFor(ANSWERS).split('\n').slice(0, 5).join('\n') + '\n';
      const r = run(target, lines);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('the input ended before');
      expect(r.stderr).toContain('Nothing was written.');
      expect(existsSync(target)).toBe(false);
      expect(existsSync(join(dir, 'backup_rclone.conf'))).toBe(false);
    });

    it('PLT-008 AC4: never overwrites an existing prod.env', () => {
      const dir = tempDir();
      const target = join(dir, 'prod.env');
      writeFileSync(target, 'KEEP=me\n');
      const r = run(target);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('already exists. Nothing was changed.');
      expect(readFileSync(target, 'utf8')).toBe('KEEP=me\n');
      expect(existsSync(join(dir, 'backup_rclone.conf'))).toBe(false);
    });

    it('PLT-008 AC4: a symlink at the target counts as existing', () => {
      const dir = tempDir();
      const target = join(dir, 'prod.env');
      symlinkSync(join(dir, 'nowhere'), target);
      const r = run(target);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('already exists. Nothing was changed.');
      expect(existsSync(join(dir, 'nowhere'))).toBe(false);
    });

    it('PLT-007: never overwrites an existing backup_rclone.conf, and then writes no prod.env either', () => {
      const dir = tempDir();
      const rclone = join(dir, 'backup_rclone.conf');
      writeFileSync(rclone, 'keep\n');
      const r = run(join(dir, 'prod.env'));
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('backup_rclone.conf already exists. Nothing was changed.');
      expect(readFileSync(rclone, 'utf8')).toBe('keep\n');
      expect(existsSync(join(dir, 'prod.env'))).toBe(false);
    });

    it('PLT-008 AC4: refuses a folder inside a git work tree', () => {
      const dir = tempDir();
      const git = spawnSync('git', ['init', '-q', dir], { encoding: 'utf8' });
      expect(git.status).toBe(0);
      const r = run(join(dir, 'prod.env'));
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(
        'is inside a git work tree. prod.env must stay outside the repository.',
      );
      expect(existsSync(join(dir, 'prod.env'))).toBe(false);
    });

    it('PLT-008 AC4: refuses a folder that does not exist', () => {
      const missing = join(tempDir(), 'missing');
      const r = run(join(missing, 'prod.env'));
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`the folder for the file does not exist: ${missing}`);
    });

    it('PLT-008 AC4: stops when openssl is not installed', () => {
      const dir = tempDir();
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      // Only what runs before the openssl check, so the PATH has no openssl.
      for (const tool of ['dirname', 'basename']) {
        const found = spawnSync('sh', ['-c', `command -v ${tool}`], {
          encoding: 'utf8',
        }).stdout.trim();
        symlinkSync(found, join(bin, tool));
      }
      const r = run(join(dir, 'prod.env'), stdinFor(ANSWERS), bin);
      expect(r.status).toBe(1);
      expect(r.stderr).toBe('init-prod-env: openssl is not installed\n');
    });

    it('PLT-008 AC4: stops and writes nothing when openssl gives short values', () => {
      const dir = tempDir();
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      writeFileSync(join(bin, 'openssl'), '#!/bin/sh\necho abc\n', { mode: 0o755 });
      const r = run(
        join(dir, 'prod.env'),
        stdinFor(ANSWERS),
        `${bin}${delimiter}${process.env.PATH ?? ''}`,
      );
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('init-prod-env: openssl did not give random values');
      expect(existsSync(join(dir, 'prod.env'))).toBe(false);
      expect(existsSync(join(dir, 'backup_rclone.conf'))).toBe(false);
    });
  },
);
