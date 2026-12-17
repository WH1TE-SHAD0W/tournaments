import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// These tests run compose/deploy.sh against a fake `docker` on PATH, so the failure paths
// (a broken dump, a deploy that never gets healthy, a stack that does not start, two deploys
// at once, a docker that does not answer) are really run, not only read. They need real Unix
// file modes (the script insists on mode 600), so they run on Linux and macOS, not on Windows.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const DEPLOY = resolve(REPO_ROOT, 'compose/deploy.sh').replace(/\\/g, '/');
const RESTORE = resolve(REPO_ROOT, 'compose/restore.sh').replace(/\\/g, '/');
const COMPOSE_FILE = resolve(REPO_ROOT, 'compose/staging.yml').replace(/\\/g, '/');

const FAKE_DOCKER = `#!/bin/sh
# Fake docker for tests. Behaviour comes from files in $FAKE_DIR; every call is logged with IMAGE_TAG.
echo "[\${IMAGE_TAG:-}] $*" >> "$FAKE_DIR/calls.log"
case "$*" in "compose -p"*) echo "env:\${DATABASE_URL:-}|\${APP_ORIGIN:-}|\${COMPOSE_PROJECT_NAME:-}" >> "$FAKE_DIR/env.log" ;; esac
flag() { [ -e "$FAKE_DIR/$1" ]; }
case "$1" in
  info) if flag no-daemon; then echo "Cannot connect to the Docker daemon" >&2; exit 1; fi; exit 0 ;;
  volume) if flag has-volume; then echo tournaments-staging_staging_pgdata; fi; exit 0 ;;
  inspect) if flag unhealthy; then echo unhealthy; else echo healthy; fi; exit 0 ;;
  compose) shift ;;
  *) exit 0 ;;
esac
while [ $# -gt 0 ]; do
  case "$1" in
    -p | --env-file | -f) shift 2 ;;
    *) break ;;
  esac
done
sub=$1
shift
case "$sub" in
  version) echo "Docker Compose version v2"; exit 0 ;;
  config)
    case "$*" in
      *--quiet*) exit 0 ;;
      *--images*) echo "registry.example.test/app:fake"; exit 0 ;;
      *--volumes*) echo staging_pgdata; exit 0 ;;
    esac
    if flag published; then echo "    published: 80"; fi
    echo "services: {}"; exit 0 ;;
  ps)
    case "$*" in
      *--services*) if flag pg-running; then echo postgres; fi; exit 0 ;;
      *-q*) echo fakeid; exit 0 ;;
    esac
    echo "NAME STATUS"; exit 0 ;;
  pull) if flag slow-pull; then sleep 5; fi; if flag pull-fails; then exit 1; fi; exit 0 ;;
  up)
    case "$*" in *postgres*) touch "$FAKE_DIR/pg-running"; exit 0 ;; esac
    if flag up-fails; then echo "dependency failed to start: container app is unhealthy" >&2; exit 1; fi
    exit 0 ;;
  run) if flag migrate-fails; then exit 1; fi; exit 0 ;;
  exec)
    case "$*" in
      *pg_dump*)
        if flag dump-fails; then echo "pg_dump: error: connection failed" >&2; exit 1; fi
        printf 'PGDMP-made-up-dump'; exit 0 ;;
      *pg_restore*)
        cat >/dev/null
        if flag bad-dump; then exit 1; fi
        exit 0 ;;
    esac
    exit 0 ;;
  logs) echo "fake log line from the service"; exit 0 ;;
esac
exit 0
`;

const SECRET_A = 'a'.repeat(64);
const SECRET_B = 'b'.repeat(64);

interface Lab {
  root: string;
  fakeDir: string;
  envFile: string;
  backups: string;
  state: string;
  calls: () => string;
}

const labs: string[] = [];
function makeLab(envOverrides: Record<string, string> = {}): Lab {
  const root = mkdtempSync(join(tmpdir(), 'deploy-lab-'));
  labs.push(root);
  const fakeDir = join(root, 'fake');
  mkdirSync(fakeDir);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'docker'), FAKE_DOCKER);
  chmodSync(join(bin, 'docker'), 0o755);
  const values: Record<string, string> = {
    STACK: 'staging',
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://stack.example.test',
    POSTGRES_PASSWORD: 'c'.repeat(48),
    DATABASE_URL: 'postgresql://tournaments:' + 'c'.repeat(48) + '@postgres:5432/tournaments',
    BETTER_AUTH_SECRET: SECRET_A,
    REFEREE_COOKIE_SECRET: SECRET_B,
    CLOUDFLARE_TUNNEL_TOKEN: 'made-up-tunnel-token',
    ...envOverrides,
  };
  const envFile = join(root, '.env');
  writeFileSync(
    envFile,
    Object.entries(values)
      .map(([k, v]) => `${k}='${v}'`)
      .join('\n') + '\n',
    { mode: 0o600 },
  );
  chmodSync(envFile, 0o600);
  return {
    root,
    fakeDir,
    envFile,
    backups: join(root, 'backups'),
    state: join(root, '.deploy-staging.tags'),
    calls: () =>
      existsSync(join(fakeDir, 'calls.log'))
        ? readFileSync(join(fakeDir, 'calls.log'), 'utf8')
        : '',
  };
}

function flag(lab: Lab, name: string) {
  writeFileSync(join(lab.fakeDir, name), '');
}

function runEnv(lab: Lab) {
  return {
    ...process.env,
    PATH: `${join(lab.root, 'bin')}${delimiter}${process.env.PATH ?? ''}`,
    FAKE_DIR: lab.fakeDir,
  };
}

function deploy(lab: Lab, tag: string, extra: string[] = []) {
  return spawnSync(
    'sh',
    [
      DEPLOY,
      'staging',
      tag,
      '--env-file',
      lab.envFile,
      '--file',
      COMPOSE_FILE,
      '--health-wait',
      '2',
      ...extra,
    ],
    {
      encoding: 'utf8',
      env: runEnv(lab),
    },
  );
}

function readState(lab: Lab): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(lab.state, 'utf8').split('\n')) {
    const [k, ...rest] = line.split('=');
    if (k) out[k] = rest.join('=');
  }
  return out;
}

const T1 = '1'.repeat(40);
const T2 = '2'.repeat(40);
const T3 = '3'.repeat(40);

afterEach(() => {
  for (const dir of labs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')(
  'compose/deploy.sh against a fake docker (PLT-008 AC2, AC3, AC5, #700)',
  { timeout: 120_000 },
  () => {
    let lab: Lab;
    beforeEach(() => {
      lab = makeLab();
    });

    it('PLT-008 AC3: a first deploy skips the backup, migrates before it starts, and records the tag as healthy', () => {
      const result = deploy(lab, T1);
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('first deploy');
      const calls = lab.calls();
      expect(calls).toContain(`[${T1}] compose -p tournaments-staging --env-file`);
      expect(calls.indexOf('pull migrate app')).toBeLessThan(calls.indexOf('run --rm migrate'));
      expect(calls.indexOf('run --rm migrate')).toBeLessThan(calls.lastIndexOf(' up -d\n'));
      expect(calls).not.toContain('pg_dump');
      expect(readState(lab)).toEqual({ healthy: T1, previous_healthy: '', started: '' });
    });

    it('PLT-008 AC3: backs up before it pulls, checks the dump with pg_restore --list, and keeps a readable file', () => {
      flag(lab, 'pg-running');
      writeFileSync(lab.state, `healthy=${T1}\nprevious_healthy=\nstarted=\n`);
      const result = deploy(lab, T2);
      expect(result.status).toBe(0);
      const calls = lab.calls();
      expect(calls.indexOf('pg_dump')).toBeLessThan(calls.indexOf('pg_restore --list'));
      expect(calls.indexOf('pg_restore --list')).toBeLessThan(calls.indexOf('pull migrate app'));
      const dumps = readdirSync(lab.backups);
      expect(dumps).toHaveLength(1);
      expect(dumps[0]).toMatch(/^staging-\d{8}T\d{6}Z\.dump$/);
      expect(readFileSync(join(lab.backups, dumps[0]), 'utf8')).toBe('PGDMP-made-up-dump');
      expect(readState(lab)).toEqual({ healthy: T2, previous_healthy: T1, started: '' });
    });

    it('PLT-008 AC3: a failing pg_dump stops the deploy before anything changes and leaves no file', () => {
      flag(lab, 'pg-running');
      flag(lab, 'dump-fails');
      writeFileSync(lab.state, `healthy=${T1}\nprevious_healthy=\nstarted=\n`);
      const result = deploy(lab, T2);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('the backup failed');
      expect(lab.calls()).not.toContain('pull');
      expect(lab.calls()).not.toContain('migrate');
      expect(existsSync(lab.backups) ? readdirSync(lab.backups) : []).toEqual([]);
      expect(readState(lab).healthy).toBe(T1);
    });

    it('PLT-008 AC3: a dump that pg_restore cannot list stops the deploy and leaves no file', () => {
      flag(lab, 'pg-running');
      flag(lab, 'bad-dump');
      writeFileSync(lab.state, `healthy=${T1}\nprevious_healthy=\nstarted=\n`);
      const result = deploy(lab, T2);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('cannot be read back');
      expect(lab.calls()).not.toContain('pull');
      expect(existsSync(lab.backups) ? readdirSync(lab.backups) : []).toEqual([]);
    });

    it('PLT-008 AC3: a stopped database with existing data is started and backed up, never skipped', () => {
      writeFileSync(lab.state, `healthy=${T1}\nprevious_healthy=\nstarted=\n`);
      const result = deploy(lab, T2);
      expect(result.status).toBe(0);
      const calls = lab.calls();
      expect(calls).toContain('up -d postgres');
      expect(calls.indexOf('up -d postgres')).toBeLessThan(calls.indexOf('pg_dump'));
      expect(readdirSync(lab.backups)).toHaveLength(1);
    });

    it('PLT-008 AC3: an existing data volume without a tag file also counts as data', () => {
      flag(lab, 'has-volume');
      const result = deploy(lab, T1);
      expect(result.status).toBe(0);
      expect(lab.calls()).toContain('pg_dump');
    });

    it('PLT-008 AC3: a deploy that never gets healthy prints status, logs, the way back and the schema warning, and "previous" is then the last healthy tag', () => {
      flag(lab, 'pg-running');
      writeFileSync(lab.state, `healthy=${T2}\nprevious_healthy=${T1}\nstarted=\n`);
      flag(lab, 'unhealthy');
      const failed = deploy(lab, T3);
      expect(failed.status).not.toBe(0);
      expect(failed.stderr).toContain('DEPLOY FAILED');
      expect(failed.stderr).toContain('Status:');
      expect(failed.stderr).toContain('fake log line from the service');
      expect(failed.stderr).toContain(`staging ${T2} --env-file`);
      expect(failed.stderr).toContain('Old code must cope with the new database schema');
      expect(readState(lab)).toEqual({ healthy: T2, previous_healthy: T1, started: T3 });

      rmSync(join(lab.fakeDir, 'unhealthy'));
      const back = deploy(lab, 'previous', ['--skip-backup']);
      expect(back.status).toBe(0);
      expect(lab.calls()).toContain(`[${T2}] compose -p tournaments-staging`);
      expect(readState(lab)).toEqual({ healthy: T2, previous_healthy: T1, started: '' });
    });

    it('PLT-008 AC3: after a good deploy, "previous" is the tag before it', () => {
      expect(deploy(lab, T1).status).toBe(0);
      expect(deploy(lab, T2).status).toBe(0);
      expect(readState(lab)).toEqual({ healthy: T2, previous_healthy: T1, started: '' });
      const back = deploy(lab, 'previous');
      expect(back.status).toBe(0);
      expect(
        lab
          .calls()
          .split('\n')
          .filter((l) => l.startsWith(`[${T1}]`)).length,
      ).toBeGreaterThan(0);
      expect(readState(lab).healthy).toBe(T1);
    });

    it('PLT-008 AC3: a stack that does not start (up -d fails) goes through the same failure report', () => {
      flag(lab, 'up-fails');
      writeFileSync(lab.state, `healthy=${T1}\nprevious_healthy=\nstarted=\n`);
      flag(lab, 'pg-running');
      const result = deploy(lab, T2);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('DEPLOY FAILED');
      expect(result.stderr).toContain('cloudflared waits for a healthy app');
      expect(result.stderr).toContain('fake log line from the service');
      expect(result.stderr).toContain(`staging ${T1} --env-file`);
      expect(readState(lab).started).toBe(T2);
    });

    it('PLT-008 AC3: a failing migration goes through the failure report and the app is not started', () => {
      flag(lab, 'migrate-fails');
      const result = deploy(lab, T1);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('the migrations failed');
      expect(result.stderr).toContain('first deploy');
      expect(lab.calls()).not.toMatch(/ up -d\n/);
    });

    it('PLT-008 AC3: a failing pull changes nothing in the tag file', () => {
      flag(lab, 'pull-fails');
      writeFileSync(lab.state, `healthy=${T1}\nprevious_healthy=\nstarted=\n`);
      flag(lab, 'pg-running');
      const result = deploy(lab, T2);
      expect(result.status).not.toBe(0);
      expect(readState(lab)).toEqual({ healthy: T1, previous_healthy: '', started: '' });
    });

    it('PLT-008 AC3: two deploys of one stack at once: the second is refused and the lock goes away at the end', async () => {
      flag(lab, 'slow-pull');
      const first = spawn(
        'sh',
        [
          DEPLOY,
          'staging',
          T1,
          '--env-file',
          lab.envFile,
          '--file',
          COMPOSE_FILE,
          '--health-wait',
          '2',
        ],
        {
          env: runEnv(lab),
          stdio: 'ignore',
        },
      );
      const done = new Promise<number | null>((res) => first.on('close', res));
      const lock = join(lab.root, '.deploy-staging.lock');
      for (let i = 0; i < 100 && !existsSync(lock); i++)
        await new Promise((r) => setTimeout(r, 50));
      expect(existsSync(lock)).toBe(true);
      const second = deploy(lab, T2);
      expect(second.status).not.toBe(0);
      expect(second.stderr).toContain('another deploy of staging is running');
      expect(await done).toBe(0);
      expect(existsSync(lock)).toBe(false);
    });

    it('PLT-008 AC3: a lock left by a dead process is cleared', () => {
      const lock = join(lab.root, '.deploy-staging.lock');
      mkdirSync(lock);
      writeFileSync(join(lock, 'pid'), '999999\n');
      expect(deploy(lab, T1).status).toBe(0);
      expect(existsSync(lock)).toBe(false);
    });

    it('PLT-008 AC3: a Docker that does not answer stops everything with a clear message', () => {
      flag(lab, 'no-daemon');
      const result = deploy(lab, T1);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('Docker does not answer');
      expect(lab.calls().trim().split('\n')).toEqual(['[] info']);
    });

    it('PLT-008 AC5: a Compose file that publishes a port is refused', () => {
      flag(lab, 'published');
      const result = deploy(lab, T1);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('publishes a port');
      expect(lab.calls()).not.toContain('pull');
    });

    it('PLT-008 AC4: refuses a .env that holds placeholders, and names only the variables', () => {
      const bad = makeLab({
        BETTER_AUTH_SECRET: 'replace-with-64-random-hex-characters-' + '0'.repeat(30),
      });
      const result = deploy(bad, T1);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('placeholder');
      expect(result.stderr).toContain('BETTER_AUTH_SECRET');
      expect(result.stderr).not.toContain('replace-with-64');
    });

    it('PLT-008 AC4: refuses a .env made for the other stack', () => {
      const other = makeLab({ STACK: 'production' });
      const result = deploy(other, T1);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("made for the stack 'production'");
    });

    it('PLT-008 AC4: refuses a .env that is not mode 600 and one with a short secret', () => {
      chmodSync(lab.envFile, 0o644);
      expect(deploy(lab, T1).stderr).toContain('mode 600');
      const short = makeLab({ REFEREE_COOKIE_SECRET: 'too-short' });
      expect(deploy(short, T1).stderr).toContain('shorter than 32');
    });

    it('PLT-008 AC3: --skip-backup is only for going back to a tag the script recorded as healthy', () => {
      flag(lab, 'pg-running');
      writeFileSync(lab.state, `healthy=${T2}\nprevious_healthy=${T1}\nstarted=\n`);
      const refused = deploy(lab, T3, ['--skip-backup']);
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain('--skip-backup is only for going back');
      const allowed = deploy(lab, T1, ['--skip-backup']);
      expect(allowed.status).toBe(0);
      expect(allowed.stderr).toContain('the backup is skipped because you asked');
      expect(lab.calls()).not.toContain('pg_dump');
    });

    it('PLT-008 AC3: keeps the newest 10 backups of the stack and leaves other files alone', () => {
      flag(lab, 'pg-running');
      writeFileSync(lab.state, `healthy=${T1}\nprevious_healthy=\nstarted=\n`);
      mkdirSync(lab.backups, { recursive: true });
      for (let i = 1; i <= 12; i++) {
        writeFileSync(
          join(lab.backups, `staging-2020${String(i).padStart(2, '0')}01T000000Z.dump`),
          'old',
        );
      }
      writeFileSync(join(lab.backups, 'production-20261201T000000Z.dump'), 'other stack');
      writeFileSync(join(lab.backups, 'notes.txt'), 'mine');
      expect(deploy(lab, T2).status).toBe(0);
      const names = readdirSync(lab.backups);
      expect(names.filter((n) => n.startsWith('staging-'))).toHaveLength(10);
      expect(names).toContain('production-20261201T000000Z.dump');
      expect(names).toContain('notes.txt');
      expect(names).not.toContain('staging-20200101T000000Z.dump');
    });

    it('PLT-008 AC3: values in the shell cannot override the .env (Compose is started with them removed)', () => {
      const result = spawnSync(
        'sh',
        [
          DEPLOY,
          'staging',
          T1,
          '--env-file',
          lab.envFile,
          '--file',
          COMPOSE_FILE,
          '--health-wait',
          '2',
        ],
        {
          encoding: 'utf8',
          env: {
            ...runEnv(lab),
            DATABASE_URL: 'postgresql://wrong@elsewhere/x',
            APP_ORIGIN: 'https://wrong.example.test',
            COMPOSE_PROJECT_NAME: 'wrong',
          },
        },
      );
      expect(result.status).toBe(0);
      const calls = lab.calls();
      expect(calls).toContain('compose -p tournaments-staging');
      const envLog = readFileSync(join(lab.fakeDir, 'env.log'), 'utf8');
      expect(envLog).not.toContain('wrong');
      expect(envLog).toContain('env:||');
    });
  },
);

describe.skipIf(process.platform === 'win32')(
  'compose/restore.sh against a fake docker (#700)',
  { timeout: 60_000 },
  () => {
    it('PLT-008 AC3: refuses without the explicit flag, and with a file pg_restore cannot read', () => {
      const lab = makeLab();
      writeFileSync(lab.state, `healthy=${T1}\nprevious_healthy=\nstarted=\n`);
      const dump = join(lab.root, 'x.dump');
      writeFileSync(dump, 'PGDMP');
      const env = runEnv(lab);
      const noFlag = spawnSync('sh', [RESTORE, 'staging', dump, '--env-file', lab.envFile], {
        encoding: 'utf8',
        env,
      });
      expect(noFlag.status).not.toBe(0);
      expect(noFlag.stderr).toContain('--yes-replace-all-data');
      expect(lab.calls()).toBe('');

      flag(lab, 'bad-dump');
      const bad = spawnSync(
        'sh',
        [RESTORE, 'staging', dump, '--yes-replace-all-data', '--env-file', lab.envFile],
        { encoding: 'utf8', env },
      );
      expect(bad.status).not.toBe(0);
      expect(bad.stderr).toContain('not a readable backup');
      expect(lab.calls()).not.toContain(' stop');
    });

    it('PLT-008 AC3: stops the app, restores, and starts the stack with the healthy tag', () => {
      const lab = makeLab();
      writeFileSync(lab.state, `healthy=${T1}\nprevious_healthy=\nstarted=\n`);
      const dump = join(lab.root, 'x.dump');
      writeFileSync(dump, 'PGDMP');
      const result = spawnSync(
        'sh',
        [RESTORE, 'staging', dump, '--yes-replace-all-data', '--env-file', lab.envFile],
        {
          encoding: 'utf8',
          env: runEnv(lab),
        },
      );
      expect(result.status).toBe(0);
      const calls = lab.calls();
      expect(calls.indexOf(' stop app')).toBeLessThan(calls.indexOf('pg_restore --clean'));
      expect(calls.indexOf('pg_restore --clean')).toBeLessThan(calls.lastIndexOf(' up -d'));
      expect(calls).toContain(`[${T1}]`);
    });
  },
);
