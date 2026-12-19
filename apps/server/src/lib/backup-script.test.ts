import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from './test-db.js';

// These tests run compose/backup.sh with a fake `docker` and a fake `ssh` on PATH. The fake docker
// runs the real pg_dump and pg_restore of the machine against a real test database (in CI the
// runner's PostgreSQL 16 client, as in deletion-dump.test.ts), and the fake ssh runs the far side
// of rsync on this machine, so the dump, its check, the rotation and the copy are really run.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const BACKUP = resolve(REPO_ROOT, 'compose/backup.sh');
const COMPOSE_FILE = resolve(REPO_ROOT, 'compose/staging.yml');

const FAKE_DOCKER = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/calls.log"
flag() { [ -e "$FAKE_DIR/$1" ]; }
case "$1" in
  info) exit 0 ;;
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
  ps) case "$*" in *--services*) if flag pg-running; then echo app; echo postgres; fi ;; esac; exit 0 ;;
  exec)
    case "$*" in
      *pg_dump*)
        if flag dump-fails; then echo "pg_dump: error: connection failed" >&2; exit 1; fi
        if flag dump-garbage; then printf 'not a dump'; exit 0; fi
        exec pg_dump --format=custom --no-password -d "$FAKE_PG_URL" ;;
      *pg_restore*) exec pg_restore --list ;;
    esac
    exit 0 ;;
  up | run | pull) echo "the backup must never start or change the stack" >&2; exit 1 ;;
esac
exit 0
`;

// Stands in for ssh: drops the options, notes the host and runs the far side of rsync here.
const FAKE_SSH = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/ssh.log"
if [ -e "$FAKE_DIR/ssh-fails" ]; then echo "ssh: connect to host: Connection refused" >&2; exit 255; fi
while [ $# -gt 0 ]; do
  case "$1" in
    -i | -o | -p | -l) shift 2 ;;
    -*) shift ;;
    *) break ;;
  esac
done
shift
exec sh -c "$*"
`;

const PG_PASSWORD = 'c'.repeat(48);
const HOST = 'backup.example.test';
const DUMP_NAME = /^staging-\d{8}T\d{6}Z\.dump$/;

interface Lab {
  root: string;
  fakeDir: string;
  envFile: string;
  local: string;
  remote: string;
}

let database: TestDatabase & { connectionString: string };
const labs: string[] = [];

function makeLab(env: Record<string, string> = {}): Lab {
  const root = mkdtempSync(join(tmpdir(), 'backup-lab-'));
  labs.push(root);
  const fakeDir = join(root, 'fake');
  const bin = join(root, 'bin');
  const remote = join(root, 'remote');
  mkdirSync(fakeDir);
  mkdirSync(bin);
  mkdirSync(remote);
  writeFileSync(join(bin, 'docker'), FAKE_DOCKER, { mode: 0o755 });
  writeFileSync(join(bin, 'ssh'), FAKE_SSH, { mode: 0o755 });
  writeFileSync(join(root, 'backup_ed25519'), 'made-up key\n', { mode: 0o600 });
  writeFileSync(join(root, 'backup_known_hosts'), `${HOST} ssh-ed25519 AAAAmadeup\n`);
  const values: Record<string, string> = {
    STACK: 'staging',
    POSTGRES_PASSWORD: PG_PASSWORD,
    DATABASE_URL: `postgresql://tournaments:${PG_PASSWORD}@postgres:5432/tournaments`,
    BACKUP_REMOTE: `backup@${HOST}:${remote}`,
    ...env,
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
  writeFileSync(join(fakeDir, 'pg-running'), '');
  return { root, fakeDir, envFile, local: join(root, 'backups', 'periodic'), remote };
}

function flag(lab: Lab, name: string) {
  writeFileSync(join(lab.fakeDir, name), '');
}

function backup(lab: Lab, stack = 'staging') {
  return spawnSync('sh', [BACKUP, stack, '--env-file', lab.envFile, '--file', COMPOSE_FILE], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${join(lab.root, 'bin')}${delimiter}${process.env.PATH ?? ''}`,
      FAKE_DIR: lab.fakeDir,
      FAKE_PG_URL: database.connectionString,
    },
  });
}

function dumps(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((name) => DUMP_NAME.test(name)).sort() : [];
}

function listDump(path: string): string {
  const result = spawnSync('pg_restore', ['--list', path], { encoding: 'utf8' });
  expect(result.status).toBe(0);
  return result.stdout;
}

beforeAll(async () => {
  database = await createTestDatabase();
  await database.pool.query("CREATE TABLE backup_probe (id int PRIMARY KEY, label text)");
  await database.pool.query("INSERT INTO backup_probe VALUES (1, 'Jana Kováčová')");
});

afterAll(async () => {
  await database?.cleanup();
});

afterEach(() => {
  for (const dir of labs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')(
  'compose/backup.sh (PLT-007 AC1, #205)',
  { timeout: 120_000 },
  () => {
    let lab: Lab;
    beforeEach(() => {
      lab = makeLab();
    });

    it('PLT-007 AC1: writes a checked custom-format dump, mode 600, and copies the same file to the backup host', () => {
      const result = backup(lab);
      expect(result.stderr).toMatch(/ok: staging-\d{8}T\d{6}Z\.dump \(\d+ bytes\), 1 kept, copied to the backup host/);
      expect(result.status).toBe(0);

      const [name] = dumps(lab.local);
      expect(name).toMatch(DUMP_NAME);
      const local = join(lab.local, name);
      expect(statSync(local).mode & 0o777).toBe(0o600);
      expect(statSync(lab.local).mode & 0o777).toBe(0o700);
      const listing = listDump(local);
      expect(listing).toContain('TABLE public backup_probe');
      expect(listing).toContain('TABLE public players');

      expect(dumps(lab.remote)).toEqual([name]);
      const remote = join(lab.remote, name);
      expect(readFileSync(remote).equals(readFileSync(local))).toBe(true);
      expect(statSync(remote).mode & 0o777).toBe(0o600);

      // the copy goes over ssh with the key next to the .env and the pinned host key only
      const ssh = readFileSync(join(lab.fakeDir, 'ssh.log'), 'utf8');
      expect(ssh).toContain(`-i ${join(lab.root, 'backup_ed25519')}`);
      expect(ssh).toContain('StrictHostKeyChecking=yes');
      expect(ssh).toContain(`UserKnownHostsFile=${join(lab.root, 'backup_known_hosts')}`);
      expect(ssh).toContain('BatchMode=yes');
      // no partial file is left behind
      expect(readdirSync(lab.local).filter((n) => n.startsWith('.partial'))).toEqual([]);
    });

    it('PLT-007 AC1: keeps the newest BACKUP_KEEP dumps and the backup host holds exactly the same ones, leaving other files there alone', () => {
      lab = makeLab({ BACKUP_KEEP: '3' });
      mkdirSync(lab.local, { recursive: true });
      const old = [
        'staging-20261201T080000Z.dump',
        'staging-20261201T081500Z.dump',
        'staging-20261201T083000Z.dump',
        'staging-20261201T084500Z.dump',
      ];
      for (const name of old) writeFileSync(join(lab.local, name), 'older dump', { mode: 0o600 });
      writeFileSync(join(lab.remote, 'staging-20261130T120000Z.dump'), 'gone here');
      writeFileSync(join(lab.remote, 'production-20261228T080000Z.dump'), 'other stack');
      writeFileSync(join(lab.remote, 'notes.txt'), 'not a dump');

      const result = backup(lab);
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('3 kept');
      const kept = dumps(lab.local);
      expect(kept).toHaveLength(3);
      expect(kept.slice(0, 2)).toEqual(['staging-20261201T083000Z.dump', 'staging-20261201T084500Z.dump']);
      expect(dumps(lab.remote)).toEqual(kept);
      expect(existsSync(join(lab.remote, 'production-20261228T080000Z.dump'))).toBe(true);
      expect(existsSync(join(lab.remote, 'notes.txt'))).toBe(true);
    });

    it('PLT-007 AC1: a VM that lost its dumps never empties the backup host', () => {
      lab = makeLab({ BACKUP_KEEP: '3' });
      const older = ['staging-20261201T080000Z.dump', 'staging-20261201T081500Z.dump', 'staging-20261201T083000Z.dump'];
      for (const name of older) writeFileSync(join(lab.remote, name), 'older dump');

      const result = backup(lab);
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('1 kept');
      const [made] = dumps(lab.local);
      expect(dumps(lab.remote)).toEqual([...older, made].sort());
    });

    it('PLT-007 AC1: a failed pg_dump keeps nothing, copies nothing and leaves the older dumps on both hosts', () => {
      mkdirSync(lab.local, { recursive: true });
      writeFileSync(join(lab.local, 'staging-20261201T080000Z.dump'), 'older dump', { mode: 0o600 });
      writeFileSync(join(lab.remote, 'staging-20261201T080000Z.dump'), 'older dump');
      flag(lab, 'dump-fails');

      const result = backup(lab);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('FAILED: pg_dump gave an error. Nothing was dumped');
      expect(readdirSync(lab.local)).toEqual(['staging-20261201T080000Z.dump']);
      expect(readdirSync(lab.remote)).toEqual(['staging-20261201T080000Z.dump']);
      expect(existsSync(join(lab.fakeDir, 'ssh.log'))).toBe(false);
    });

    it('PLT-007 AC1: a dump that pg_restore cannot read is not kept and not copied', () => {
      flag(lab, 'dump-garbage');
      const result = backup(lab);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('the dump cannot be read back');
      expect(readdirSync(lab.local)).toEqual([]);
      expect(readdirSync(lab.remote)).toEqual([]);
    });

    it('PLT-007 AC1: when the copy fails the dump stays here, and the run says so with exit code 2', () => {
      flag(lab, 'ssh-fails');
      const result = backup(lab);
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/NOT COPIED: staging-\d{8}T\d{6}Z\.dump \(\d+ bytes\) was made here, but rsync to the backup host failed \(exit code \d+\)/);
      expect(dumps(lab.local)).toHaveLength(1);
      expect(readdirSync(lab.remote)).toEqual([]);
    });

    it('PLT-007 AC1: never starts the database; a stopped database is an error and nothing is dumped', () => {
      rmSync(join(lab.fakeDir, 'pg-running'));
      const result = backup(lab);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('the database of staging is not running');
      expect(readFileSync(join(lab.fakeDir, 'calls.log'), 'utf8')).not.toMatch(/ (up|run|pull) /);
      expect(existsSync(lab.local) ? readdirSync(lab.local) : []).toEqual([]);
    });

    it('PLT-007 AC1: skips the run while a deploy holds its lock, and refuses a second backup at once', () => {
      // a live process number: this test's own
      writeFileSync(join(lab.root, '.deploy-staging.lock'), `${process.pid}\n`);
      const skipped = backup(lab);
      expect(skipped.status).toBe(0);
      expect(skipped.stderr).toContain('skipped: a deploy of staging is running');
      expect(dumps(lab.local)).toEqual([]);

      rmSync(join(lab.root, '.deploy-staging.lock'));
      writeFileSync(join(lab.root, '.backup-staging.lock'), `${process.pid}\n`);
      const refused = backup(lab);
      expect(refused.status).toBe(1);
      expect(refused.stderr).toContain(`another backup of staging is running (process ${process.pid})`);
      expect(existsSync(join(lab.root, '.backup-staging.lock'))).toBe(true);

      // an old lock of a process that is gone does not block
      writeFileSync(join(lab.root, '.backup-staging.lock'), '999999999\n');
      expect(backup(lab).status).toBe(0);
      expect(existsSync(join(lab.root, '.backup-staging.lock'))).toBe(false);
    });

    it('PLT-007 AC1: refuses a .env that is readable by others, made for the other stack, or has no backup host', () => {
      chmodSync(lab.envFile, 0o644);
      expect(backup(lab).stderr).toContain('.env must have mode 600 (it has 644)');
      chmodSync(lab.envFile, 0o600);

      const wrongStack = backup(lab, 'production');
      expect(wrongStack.status).toBe(1);
      expect(wrongStack.stderr).toContain("this .env was made for another stack, not 'production'");
      const badStack = backup(lab, 'test');
      expect(badStack.status).toBe(1);
      expect(badStack.stderr).toContain('the stack must be staging or production');

      for (const env of <Record<string, string>[]>[
        { BACKUP_REMOTE: '' },
        { BACKUP_REMOTE: `-oProxyCommand=evil@${HOST}:/srv` },
        { BACKUP_REMOTE: `backup@${HOST}:relative` },
        { BACKUP_REMOTE: `backup@${HOST}:/srv/a b` },
        { BACKUP_REMOTE: `-x@${HOST}:/srv` },
        { BACKUP_REMOTE: `backup@${HOST}:/` },
        { BACKUP_REMOTE: `backup@${HOST}:/srv/../etc` },
        { BACKUP_KEEP: '0' },
        { BACKUP_KEEP: '2001' },
        { BACKUP_KEEP: 'many' },
        { BACKUP_SSH_KEY: 'backup_ed25519' },
        { BACKUP_SSH_KEY: '/srv/key;touch /tmp/x' },
        { BACKUP_KNOWN_HOSTS: '/srv/known hosts' },
      ]) {
        const other = makeLab(env);
        const result = backup(other);
        expect(result.status).toBe(1);
        expect(result.stderr).toMatch(/FAILED: BACKUP_(REMOTE|KEEP|SSH_KEY)/);
        expect(existsSync(other.local)).toBe(false);
      }

      const loose = makeLab();
      chmodSync(join(loose.root, 'backup_ed25519'), 0o644);
      expect(backup(loose).stderr).toContain('the SSH key must have mode 600');
      const unpinned = makeLab();
      writeFileSync(join(unpinned.root, 'backup_known_hosts'), '');
      expect(backup(unpinned).stderr).toContain("the backup host's pinned key was not found or is empty");
      const swappable = makeLab();
      chmodSync(join(swappable.root, 'backup_known_hosts'), 0o666);
      const result = backup(swappable);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("the backup host's pinned key may be writable only by you");
    });

    it('PLT-007 AC1: prints no password, no host name and no row value', () => {
      const ok = backup(lab);
      flag(lab, 'ssh-fails');
      const failed = backup(lab);
      for (const out of [ok.stdout + ok.stderr, failed.stdout + failed.stderr]) {
        expect(out).not.toContain(PG_PASSWORD);
        expect(out).not.toContain(HOST);
        expect(out).not.toContain('Jana');
      }
    });

    it('PLT-007 AC1: the cron line runs the backup every 15 minutes for production', () => {
      const lines = readFileSync(resolve(REPO_ROOT, 'compose/backup.crontab'), 'utf8')
        .split('\n')
        .filter((line) => line.trim() && !line.startsWith('#'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^\*\/15 \* \* \* \* \/bin\/sh \/srv\/tournaments\/repo\/compose\/backup\.sh production --env-file \/srv\/tournaments\/\.env /);
    });
  },
);
