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

// These tests run compose/backup.sh (single node) and compose/cluster/backup/backup-cluster.sh (cluster) with a
// fake `docker` and a fake `rclone` on PATH. The fake docker runs the real pg_dump and pg_restore of the machine
// against a real test database (as in deletion-dump.test.ts) and answers `patronictl list -f json` from a file; the
// fake rclone writes the uploaded object into a local folder that stands in for the bucket (no network). age is the
// real one, so the uploaded object is really encrypted and is decrypted here with a test key.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const BACKUP = resolve(REPO_ROOT, 'compose/backup.sh');
const CLUSTER_BACKUP = resolve(REPO_ROOT, 'compose/cluster/backup/backup-cluster.sh');
const UNITS = resolve(REPO_ROOT, 'compose/cluster/backup');
// The fake docker ignores the Compose file; any file that exists will do.
const COMPOSE_FILE = resolve(REPO_ROOT, 'compose/staging.yml');

const HAS_AGE =
  spawnSync('age', ['--version'], { encoding: 'utf8' }).status === 0 &&
  spawnSync('age-keygen', ['--help'], { encoding: 'utf8' }).error === undefined;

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
  ps) case "$*" in *--services*) if flag pg-running; then echo app; cat "$FAKE_DIR/service"; fi ;; esac; exit 0 ;;
  exec)
    case "$*" in
      *patronictl*)
        if flag patronictl-fails; then echo "patronictl: error" >&2; exit 1; fi
        # The real patronictl cannot find the cluster without Patroni's config file (#1473).
        case "$*" in *"patronictl -c /etc/patroni/patroni.yml list -f json"*) ;; *) echo "patronictl: no config" >&2; exit 1 ;; esac
        cat "$FAKE_DIR/members.json"; exit 0 ;;
      *pg_dump*)
        if flag dump-fails; then echo "pg_dump: error: connection failed" >&2; exit 1; fi
        if flag dump-garbage; then printf 'not a dump'; exit 0; fi
        exec pg_dump --format=custom --no-password -d "$FAKE_PG_URL" ;;
      *pg_restore*) exec pg_restore --list ;;
    esac
    exit 0 ;;
  up | run | pull | start | restart) echo "the backup must never start or change the stack" >&2; exit 1 ;;
esac
exit 0
`;

// Stands in for rclone: notes the arguments, refuses anything but copyto, and copies the file to the bucket folder.
const FAKE_RCLONE = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/rclone.log"
[ "$1" = copyto ] || { echo "only copyto is allowed" >&2; exit 9; }
if [ -e "$FAKE_DIR/upload-fails" ]; then echo "Failed to copy: AccessDenied" >&2; exit 7; fi
src=''; dst=''
shift
while [ $# -gt 0 ]; do
  case "$1" in
    --config) cp "$2" "$FAKE_DIR/seen-config"; shift 2 ;;
    --*) case "$1" in --retries | --low-level-retries | --contimeout | --timeout | --log-level) shift 2 ;; *) shift ;; esac ;;
    *) if [ -z "$src" ]; then src=$1; else dst=$1; fi; shift ;;
  esac
done
path=\${dst#*:}; [ "\${path%%/*}" = example-backups ] || { echo "wrong bucket" >&2; exit 8; }; path=\${path#*/}
mkdir -p "$FAKE_BUCKET/$(dirname "$path")"
cp "$src" "$FAKE_BUCKET/$path"
`;

// Stands in for curl, the call to the monitor (no network): notes the arguments, and what comes on standard input.
const FAKE_CURL = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/curl-args.log"
cat >> "$FAKE_DIR/curl-stdin.log"
if [ -e "$FAKE_DIR/monitor-down" ]; then echo "curl: (22) error for made-up-monitor.example.test" >&2; printf 404; exit 22; fi
if [ -e "$FAKE_DIR/monitor-redirects" ]; then printf 302; exit 0; fi
printf 200
`;
const HEARTBEAT = 'https://made-up-monitor.example.test/ping/made-up-secret-path';

const PG_PASSWORD = 'c'.repeat(48);
const BUCKET = 'r2:example-backups';
const DUMP_NAME = (stack: string) => new RegExp(`^${stack}-\\d{8}T\\d{6}Z\\.dump$`);

interface Lab {
  root: string;
  fakeDir: string;
  envFile: string;
  local: string;
  bucket: string;
  identity: string;
}

let database: TestDatabase & { connectionString: string };
let identity = '';
let recipient = '';
const labs: string[] = [];

function members(list: { Member: string; Role: string; State: string }[]) {
  return JSON.stringify(
    list.map((m) => ({ Cluster: 'tournaments-production', Host: m.Member, TL: 1, ...m })),
  );
}

const HEALTHY = members([
  { Member: 'pg1', Role: 'Leader', State: 'running' },
  { Member: 'pg2', Role: 'Sync Standby', State: 'streaming' },
  { Member: 'pg3', Role: 'Replica', State: 'streaming' },
]);

function makeLab(
  stack: 'staging' | 'production' | 'cluster',
  env: Record<string, string> = {},
  opts: { node?: string; members?: string } = {},
): Lab {
  const root = mkdtempSync(join(tmpdir(), 'backup-lab-'));
  labs.push(root);
  const fakeDir = join(root, 'fake');
  const bin = join(root, 'bin');
  const bucket = join(root, 'bucket');
  mkdirSync(fakeDir);
  mkdirSync(bin);
  mkdirSync(bucket);
  writeFileSync(join(bin, 'docker'), FAKE_DOCKER, { mode: 0o755 });
  writeFileSync(join(bin, 'rclone'), FAKE_RCLONE, { mode: 0o755 });
  writeFileSync(join(bin, 'curl'), FAKE_CURL, { mode: 0o755 });
  writeFileSync(
    join(root, 'backup_rclone.conf'),
    '[r2]\ntype = s3\nprovider = Cloudflare\naccess_key_id = made-up\n',
    {
      mode: 0o600,
    },
  );
  const identityFile = join(root, 'owner-key.txt');
  writeFileSync(identityFile, identity, { mode: 0o600 });
  const values: Record<string, string> = {
    ...(stack === 'cluster' ? { NODE_NAME: opts.node ?? 'pg2' } : { STACK: stack }),
    POSTGRES_PASSWORD: PG_PASSWORD,
    DATABASE_URL: `postgresql://tournaments:${PG_PASSWORD}@postgres:5432/tournaments`,
    BACKUP_AGE_RECIPIENT: recipient,
    BACKUP_BUCKET: BUCKET,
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
  writeFileSync(join(fakeDir, 'service'), stack === 'cluster' ? 'patroni\n' : 'postgres\n');
  writeFileSync(join(fakeDir, 'members.json'), opts.members ?? HEALTHY);
  return {
    root,
    fakeDir,
    envFile,
    local: join(root, 'backups', 'periodic'),
    bucket,
    identity: identityFile,
  };
}

function flag(lab: Lab, name: string) {
  writeFileSync(join(lab.fakeDir, name), '');
}

function run(lab: Lab, script: string, mode: string) {
  return spawnSync('sh', [script, mode, '--env-file', lab.envFile, '--file', COMPOSE_FILE], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${join(lab.root, 'bin')}${delimiter}${process.env.PATH ?? ''}`,
      FAKE_DIR: lab.fakeDir,
      FAKE_BUCKET: lab.bucket,
      FAKE_PG_URL: database.connectionString,
    },
  });
}
const single = (lab: Lab, stack = 'staging') => run(lab, BACKUP, stack);
const cluster = (lab: Lab) => run(lab, CLUSTER_BACKUP, 'cluster');

function dumps(dir: string, stack: string): string[] {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => DUMP_NAME(stack).test(name))
        .sort()
    : [];
}

function objects(dir: string, prefix = ''): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? objects(join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`],
  );
}

function decryptAndList(lab: Lab, object: string): string {
  const plain = join(lab.root, 'decrypted.dump');
  const dec = spawnSync('age', ['-d', '-i', lab.identity, '-o', plain, join(lab.bucket, object)], {
    encoding: 'utf8',
  });
  expect(dec.status).toBe(0);
  const result = spawnSync('pg_restore', ['--list', plain], { encoding: 'utf8' });
  expect(result.status).toBe(0);
  return result.stdout;
}

beforeAll(async () => {
  database = await createTestDatabase();
  await database.pool.query('CREATE TABLE backup_probe (id int PRIMARY KEY, label text)');
  await database.pool.query("INSERT INTO backup_probe VALUES (1, 'Jana Kováčová')");
  if (HAS_AGE) {
    const key = spawnSync('age-keygen', [], { encoding: 'utf8' });
    identity = key.stdout;
    recipient = /# public key: (age1[0-9a-z]+)/.exec(key.stderr + key.stdout)?.[1] ?? '';
  }
});

afterAll(async () => {
  await database?.cleanup();
});

afterEach(() => {
  for (const dir of labs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// age is needed to check that what leaves the VM is encrypted; without it these tests cannot say anything.
describe.skipIf(process.platform === 'win32' || !HAS_AGE)(
  'compose/backup.sh, single node (PLT-007 AC1, PRV-006 AC2, #1352)',
  { timeout: 120_000 },
  () => {
    let lab: Lab;
    beforeEach(() => {
      lab = makeLab('staging');
    });

    it('PLT-007 AC1: keeps a checked custom-format dump here (mode 600) and uploads it encrypted as <stack>/<UTC date>/<UTC time>.dump.age', () => {
      const result = single(lab);
      expect(result.stderr).toMatch(
        /ok: staging-\d{8}T\d{6}Z\.dump \(\d+ bytes\), 1 kept, uploaded encrypted as staging\/\d{4}-\d{2}-\d{2}\/\d{6}Z\.dump\.age/,
      );
      expect(result.status).toBe(0);

      const [name] = dumps(lab.local, 'staging');
      const local = join(lab.local, name);
      expect(statSync(local).mode & 0o777).toBe(0o600);
      expect(statSync(lab.local).mode & 0o777).toBe(0o700);

      const stamp = /^staging-(\d{4})(\d{2})(\d{2})T(\d{6}Z)\.dump$/.exec(name)!;
      const object = `staging/${stamp[1]}-${stamp[2]}-${stamp[3]}/${stamp[4]}.dump.age`;
      expect(objects(lab.bucket)).toEqual([object]);
      const listing = decryptAndList(lab, object);
      expect(listing).toContain('TABLE public backup_probe');
      expect(listing).toContain('TABLE public players');
      // no temporary file is left behind
      expect(readdirSync(lab.local).filter((n) => n.startsWith('.'))).toEqual([]);
    });

    it('PRV-006 AC2: nothing unencrypted leaves the VM, and the upload only writes (no list, read, delete or bucket check)', () => {
      expect(single(lab).status).toBe(0);
      const [object] = objects(lab.bucket);
      const sent = readFileSync(join(lab.bucket, object));
      expect(sent.subarray(0, 21).toString()).toBe('age-encryption.org/v1');
      expect(sent.includes(Buffer.from('backup_probe'))).toBe(false);
      // The full stored name, not a few letters: ciphertext is random and holds any short text by chance (#1495).
      expect(sent.includes(Buffer.from('Kováčová'))).toBe(false);
      expect(sent.includes(Buffer.from('PGDMP'))).toBe(false);

      const calls = readFileSync(join(lab.fakeDir, 'rclone.log'), 'utf8').trim().split('\n');
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatch(/^copyto /);
      expect(calls[0]).toContain(`--config ${join(lab.root, 'backup_rclone.conf')}`);
      for (const needed of [
        '--s3-no-check-bucket',
        '--s3-no-head',
        '--s3-no-head-object',
        '--no-check-dest',
      ])
        expect(calls[0]).toContain(needed);
      expect(calls[0]).toMatch(/\.upload-staging-\d{8}T\d{6}Z\.age r2:example-backups\/staging\//);
    });

    it('PLT-007 AC1: keeps the newest 288 dumps here by default, and BACKUP_KEEP changes that', () => {
      mkdirSync(lab.local, { recursive: true });
      for (let i = 0; i < 290; i += 1) {
        const hh = String(Math.floor(i / 12)).padStart(2, '0');
        const mm = String((i % 12) * 5).padStart(2, '0');
        writeFileSync(join(lab.local, `staging-20261201T${hh}${mm}00Z.dump`), 'older dump', {
          mode: 0o600,
        });
      }
      writeFileSync(join(lab.local, 'notes.txt'), 'not a dump');
      const result = single(lab);
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('288 kept');
      const kept = dumps(lab.local, 'staging');
      expect(kept).toHaveLength(288);
      expect(kept[0]).toBe('staging-20261201T001500Z.dump');
      expect(existsSync(join(lab.local, 'notes.txt'))).toBe(true);

      const small = makeLab('staging', { BACKUP_KEEP: '2' });
      mkdirSync(small.local, { recursive: true });
      for (const n of ['staging-20261201T080000Z.dump', 'staging-20261201T080500Z.dump'])
        writeFileSync(join(small.local, n), 'older', { mode: 0o600 });
      expect(single(small).stderr).toContain('2 kept');
      expect(dumps(small.local, 'staging')[0]).toBe('staging-20261201T080500Z.dump');
    });

    it('PLT-007 AC1: a failed upload keeps the dump here, leaves no encrypted temporary file and ends with exit code 2', () => {
      flag(lab, 'upload-fails');
      const result = single(lab);
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(
        /NOT UPLOADED: staging-\d{8}T\d{6}Z\.dump \(\d+ bytes\) was made here, 1 kept, but the upload to the bucket failed \(rclone exit code 7\)/,
      );
      expect(dumps(lab.local, 'staging')).toHaveLength(1);
      expect(readdirSync(lab.local).filter((n) => n.startsWith('.'))).toEqual([]);
      expect(objects(lab.bucket)).toEqual([]);
    });

    it.skipIf(spawnSync('sh', ['-c', 'command -v rclone']).status === 0)(
      'PLT-007 AC1: a VM without rclone still keeps its dump here and ends with exit code 2',
      () => {
        rmSync(join(lab.root, 'bin', 'rclone'));
        const result = single(lab);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain('but rclone is not installed');
        expect(dumps(lab.local, 'staging')).toHaveLength(1);
        expect(objects(lab.bucket)).toEqual([]);
      },
    );

    it('PLT-007 AC1: with the bucket not set up yet the dump is still kept here, nothing is uploaded, exit code 2', () => {
      for (const [env, message] of <[Record<string, string>, string][]>[
        [{ BACKUP_AGE_RECIPIENT: '' }, 'BACKUP_AGE_RECIPIENT is not set in the .env'],
        [
          { BACKUP_AGE_RECIPIENT: 'ssh-ed25519 AAAAmadeup' },
          'BACKUP_AGE_RECIPIENT must be one age public key',
        ],
        [{ BACKUP_BUCKET: '' }, 'BACKUP_BUCKET is not set in the .env'],
        [{ BACKUP_BUCKET: '-x:bucket' }, 'BACKUP_BUCKET must look like remote:bucket'],
        [{ BACKUP_BUCKET: 'r2:bucket/../other' }, 'BACKUP_BUCKET must look like remote:bucket'],
        [
          { BACKUP_RCLONE_CONFIG: 'relative.conf' },
          'BACKUP_RCLONE_CONFIG must be an absolute path',
        ],
        [{ BACKUP_RCLONE_CONFIG: '/srv/a b.conf' }, 'BACKUP_RCLONE_CONFIG may hold only'],
        [
          { BACKUP_RCLONE_CONFIG: '/nonexistent/backup_rclone.conf' },
          'the rclone config was not found or is empty',
        ],
      ]) {
        const other = makeLab('staging', env);
        const result = single(other);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain(`but ${message}`);
        expect(dumps(other.local, 'staging')).toHaveLength(1);
        expect(objects(other.bucket)).toEqual([]);
        expect(existsSync(join(other.fakeDir, 'rclone.log'))).toBe(false);
      }
      const loose = makeLab('staging');
      chmodSync(join(loose.root, 'backup_rclone.conf'), 0o644);
      const result = single(loose);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('the rclone config must have mode 600');
    });

    it('PLT-007 AC1: a failed pg_dump or an unreadable dump keeps nothing and uploads nothing', () => {
      mkdirSync(lab.local, { recursive: true });
      writeFileSync(join(lab.local, 'staging-20261201T080000Z.dump'), 'older dump', {
        mode: 0o600,
      });
      flag(lab, 'dump-fails');
      const failed = single(lab);
      expect(failed.status).toBe(1);
      expect(failed.stderr).toContain('FAILED: pg_dump gave an error. Nothing was dumped');
      expect(readdirSync(lab.local)).toEqual(['staging-20261201T080000Z.dump']);

      const garbage = makeLab('staging');
      flag(garbage, 'dump-garbage');
      const unreadable = single(garbage);
      expect(unreadable.status).toBe(1);
      expect(unreadable.stderr).toContain('the dump cannot be read back');
      expect(readdirSync(garbage.local)).toEqual([]);
      for (const l of [lab, garbage]) {
        expect(objects(l.bucket)).toEqual([]);
        expect(existsSync(join(l.fakeDir, 'rclone.log'))).toBe(false);
      }
    });

    it('PLT-007 AC1: never starts the database; a stopped database is an error and nothing is dumped', () => {
      rmSync(join(lab.fakeDir, 'pg-running'));
      const result = single(lab);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('the database of staging is not running');
      expect(readFileSync(join(lab.fakeDir, 'calls.log'), 'utf8')).not.toMatch(
        / (up|run|pull|start|restart) /,
      );
    });

    it('PLT-007 AC1: skips the run while a deploy holds its lock, and refuses a second backup at once', () => {
      writeFileSync(join(lab.root, '.deploy-staging.lock'), `${process.pid}\n`);
      const skipped = single(lab);
      expect(skipped.status).toBe(0);
      expect(skipped.stderr).toContain('skipped: a deploy of staging is running');
      expect(dumps(lab.local, 'staging')).toEqual([]);

      rmSync(join(lab.root, '.deploy-staging.lock'));
      writeFileSync(join(lab.root, '.backup-staging.lock'), `${process.pid}\n`);
      const refused = single(lab);
      expect(refused.status).toBe(1);
      expect(refused.stderr).toContain(
        `another backup of staging is running (process ${process.pid})`,
      );

      writeFileSync(join(lab.root, '.backup-staging.lock'), '999999999\n');
      expect(single(lab).status).toBe(0);
      expect(existsSync(join(lab.root, '.backup-staging.lock'))).toBe(false);
    });

    it('PLT-007 AC1: refuses a .env that is readable by others or made for the other stack, a bad stack and a bad BACKUP_KEEP', () => {
      chmodSync(lab.envFile, 0o644);
      expect(single(lab).stderr).toContain('.env must have mode 600 (it has 644)');
      chmodSync(lab.envFile, 0o600);
      const wrong = single(lab, 'production');
      expect(wrong.status).toBe(1);
      expect(wrong.stderr).toContain("this .env was made for another stack, not 'production'");
      for (const stack of ['test', 'cluster']) {
        const bad = single(lab, stack);
        expect(bad.status).toBe(1);
        expect(bad.stderr).toContain('the stack must be staging or production');
      }
      for (const keep of ['0', '2001', 'many', '07']) {
        const other = makeLab('staging', { BACKUP_KEEP: keep });
        const result = single(other);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('BACKUP_KEEP must be a whole number from 1 to 2000');
        expect(existsSync(other.local)).toBe(false);
      }
    });

    it('PRV-006 AC2: prints no password, no key, no bucket and no row value', () => {
      const ok = single(lab);
      flag(lab, 'upload-fails');
      const failed = single(lab);
      for (const out of [ok.stdout + ok.stderr, failed.stdout + failed.stderr]) {
        expect(out).not.toContain(PG_PASSWORD);
        expect(out).not.toContain(recipient);
        expect(out).not.toContain('example-backups');
        expect(out).not.toContain('made-up');
        expect(out).not.toContain('Jana');
        expect(out).not.toContain('Kováčová');
      }
    });

    it('PLT-007 AC1: the cron line runs the single-node backup every 5 minutes for production', () => {
      const lines = readFileSync(resolve(REPO_ROOT, 'compose/backup.crontab'), 'utf8')
        .split('\n')
        .filter((line) => line.trim() && !line.startsWith('#'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(
        /^\*\/5 \* \* \* \* \/bin\/sh \/srv\/tournaments\/repo\/compose\/backup\.sh production --env-file \/srv\/tournaments\/\.env /,
      );
    });
  },
);

describe.skipIf(process.platform === 'win32' || !HAS_AGE)(
  'compose/cluster/backup/backup-cluster.sh (PLT-007 AC1 and Default, PRV-006 AC2, #1352)',
  { timeout: 120_000 },
  () => {
    it('PLT-007 Default: the first streaming standby backs up; it dumps over the local socket as postgres and uploads production/<date>/<time>.dump.age', () => {
      const lab = makeLab('cluster', {}, { node: 'pg2' });
      const result = cluster(lab);
      expect(result.status).toBe(0);
      expect(result.stderr).toMatch(
        /ok: production-\d{8}T\d{6}Z\.dump \(\d+ bytes\), 1 kept, uploaded encrypted as production\/\d{4}-\d{2}-\d{2}\/\d{6}Z\.dump\.age/,
      );
      const [object] = objects(lab.bucket);
      expect(object).toMatch(/^production\/\d{4}-\d{2}-\d{2}\/\d{6}Z\.dump\.age$/);
      expect(decryptAndList(lab, object)).toContain('TABLE public backup_probe');
      expect(dumps(lab.local, 'production')).toHaveLength(1);
      const calls = readFileSync(join(lab.fakeDir, 'calls.log'), 'utf8');
      expect(calls).toContain(
        'exec -T patroni patronictl -c /etc/patroni/patroni.yml list -f json',
      );
      expect(calls).toMatch(
        /exec -T -u postgres patroni pg_dump --format=custom --no-password -d tournaments/,
      );
    });

    it('PLT-007 Default: every other node stops silently with exit code 3 and dumps nothing', () => {
      for (const node of ['pg1', 'pg3']) {
        const lab = makeLab('cluster', {}, { node });
        const result = cluster(lab);
        expect(result.status).toBe(3);
        expect(result.stdout + result.stderr).toBe('');
        expect(existsSync(lab.local)).toBe(false);
        expect(readFileSync(join(lab.fakeDir, 'calls.log'), 'utf8')).not.toContain('pg_dump');
      }
    });

    it('PLT-007 Default: the inventory order (BACKUP_NODE_ORDER) decides among streaming standbys; one that is not streaming is passed over', () => {
      const ordered = makeLab('cluster', { BACKUP_NODE_ORDER: 'pg3 pg1 pg2' }, { node: 'pg3' });
      expect(cluster(ordered).status).toBe(0);
      const notFirst = makeLab('cluster', { BACKUP_NODE_ORDER: 'pg3 pg1 pg2' }, { node: 'pg2' });
      expect(cluster(notFirst).status).toBe(3);

      const lagging = members([
        { Member: 'pg1', Role: 'Leader', State: 'running' },
        { Member: 'pg2', Role: 'Replica', State: 'starting' },
        { Member: 'pg3', Role: 'Replica', State: 'streaming' },
      ]);
      expect(cluster(makeLab('cluster', {}, { node: 'pg3', members: lagging })).status).toBe(0);
      expect(cluster(makeLab('cluster', {}, { node: 'pg2', members: lagging })).status).toBe(3);
    });

    it('PLT-007 AC1: with no standby left the leader backs up', () => {
      const alone = members([
        { Member: 'pg1', Role: 'Replica', State: 'stopped' },
        { Member: 'pg2', Role: 'Leader', State: 'running' },
      ]);
      const leader = makeLab('cluster', {}, { node: 'pg2', members: alone });
      expect(cluster(leader).status).toBe(0);
      expect(objects(leader.bucket)).toHaveLength(1);
      expect(cluster(makeLab('cluster', {}, { node: 'pg1', members: alone })).status).toBe(3);
    });

    it('PLT-007 AC1: no leader and no standby, a failing or garbled patronictl, or a stopped patroni is an error and nothing is dumped', () => {
      const none = makeLab(
        'cluster',
        {},
        { members: members([{ Member: 'pg2', Role: 'Replica', State: 'stopped' }]) },
      );
      const noneResult = cluster(none);
      expect(noneResult.status).toBe(1);
      expect(noneResult.stderr).toContain(
        'the cluster has no streaming standby and no running leader',
      );

      const failing = makeLab('cluster');
      flag(failing, 'patronictl-fails');
      expect(cluster(failing).stderr).toContain('patronictl list gave an error');

      const garbled = makeLab('cluster', {}, { members: 'not json' });
      expect(cluster(garbled).stderr).toContain('patronictl list gave no member list');

      const stopped = makeLab('cluster');
      rmSync(join(stopped.fakeDir, 'pg-running'));
      expect(cluster(stopped).stderr).toContain('the database of production is not running here');
      for (const l of [none, failing, garbled, stopped]) {
        expect(existsSync(l.local) ? readdirSync(l.local) : []).toEqual([]);
        expect(objects(l.bucket)).toEqual([]);
      }
    });

    it('PLT-007 AC1: refuses a cluster .env without NODE_NAME or made for staging', () => {
      const unnamed = makeLab('cluster', { NODE_NAME: '' });
      expect(cluster(unnamed).stderr).toContain('NODE_NAME must be set in the .env');
      const staging = makeLab('cluster', { STACK: 'staging' });
      expect(cluster(staging).stderr).toContain(
        "this .env was made for another stack, not 'production'",
      );
      const odd = makeLab('cluster', { BACKUP_NODE_ORDER: 'pg1;rm' });
      expect(cluster(odd).stderr).toContain('BACKUP_NODE_ORDER must be member names');
    });

    it('PLT-007 AC1: the cluster upload failing keeps the dump on the node and ends with exit code 2', () => {
      const lab = makeLab('cluster');
      flag(lab, 'upload-fails');
      const result = cluster(lab);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('NOT UPLOADED: production-');
      expect(dumps(lab.local, 'production')).toHaveLength(1);
    });

    it('PLT-007 AC1: the systemd timer starts the service every 5 minutes; exit code 3 counts as success, 2 fails the unit', () => {
      const timer = readFileSync(join(UNITS, 'tournaments-backup.timer'), 'utf8');
      expect(timer).toMatch(/^OnCalendar=\*:0\/5$/m);
      expect(timer).toMatch(/^Unit=tournaments-backup\.service$/m);
      const service = readFileSync(join(UNITS, 'tournaments-backup.service'), 'utf8');
      expect(service).toMatch(/^Type=oneshot$/m);
      expect(service).toMatch(/^SuccessExitStatus=3$/m);
      expect(service).toMatch(
        /^ExecStart=\/bin\/sh \/srv\/tournaments\/repo\/compose\/cluster\/backup\/backup-cluster\.sh cluster --env-file \/srv\/tournaments\/\.env$/m,
      );
      expect(service).not.toMatch(/^User=root$/m);
    });
  },
);

describe.skipIf(process.platform === 'win32' || !HAS_AGE)(
  'the call to the backup monitor (PLT-007 AC3, #1545)',
  { timeout: 120_000 },
  () => {
    const withMonitor = { BACKUP_HEARTBEAT_URL: HEARTBEAT };
    const read = (lab: Lab, name: string) =>
      existsSync(join(lab.fakeDir, name)) ? readFileSync(join(lab.fakeDir, name), 'utf8') : '';
    const called = (lab: Lab) => read(lab, 'curl-args.log') !== '';

    it('PLT-007 AC3: an uploaded backup calls the address once, with no data, a 10-second limit and https only', () => {
      for (const [lab, start] of [
        [makeLab('staging', withMonitor), single],
        [makeLab('cluster', withMonitor), cluster],
      ] as const) {
        const result = start(lab);
        expect(result.status).toBe(0);
        expect(objects(lab.bucket)).toHaveLength(1);
        expect(read(lab, 'curl-stdin.log')).toBe(`url = "${HEARTBEAT}"\n`);
        // The exact arguments: no body, no header, no name of the stack, the dump or the host.
        expect(read(lab, 'curl-args.log')).toBe(
          '-q --config - --silent --fail --proto =https --max-time 10 --output /dev/null --write-out %{http_code}\n',
        );
        expect(result.stdout + result.stderr).not.toContain('made-up-monitor');
        expect(result.stderr).not.toContain('heartbeat');
      }
    });

    it('PLT-007 AC3: a run that failed (exit code 1) makes no call', () => {
      const lab = makeLab('staging', withMonitor);
      flag(lab, 'dump-fails');
      expect(single(lab).status).toBe(1);
      expect(called(lab)).toBe(false);
    });

    it('PLT-007 AC3: a dump that was not uploaded (exit code 2) makes no call', () => {
      const lab = makeLab('staging', withMonitor);
      flag(lab, 'upload-fails');
      expect(single(lab).status).toBe(2);
      expect(called(lab)).toBe(false);
      const noBucket = makeLab('staging', { ...withMonitor, BACKUP_BUCKET: '' });
      expect(single(noBucket).status).toBe(2);
      expect(called(noBucket)).toBe(false);
    });

    it('PLT-007 AC3: a run skipped during a deploy (exit code 0, no dump) makes no call', () => {
      const lab = makeLab('staging', withMonitor);
      writeFileSync(join(lab.root, '.deploy-staging.lock'), `${process.pid}\n`);
      expect(single(lab).status).toBe(0);
      expect(called(lab)).toBe(false);
    });

    it("PLT-007 AC3: a node whose turn it is not (exit code 3) makes no call", () => {
      const lab = makeLab('cluster', withMonitor, { node: 'pg3' });
      expect(cluster(lab).status).toBe(3);
      expect(called(lab)).toBe(false);
    });

    it('PLT-007 AC3 Default: a failed call writes one line without the address and keeps exit code 0', () => {
      const lab = makeLab('staging', withMonitor);
      flag(lab, 'monitor-down');
      const result = single(lab);
      expect(result.status).toBe(0);
      const lines = result.stderr.trim().split('\n');
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain('backup: ok: staging-');
      expect(lines[1]).toContain(
        'heartbeat not sent: the monitor did not accept the call (curl exit code 22, HTTP status 404)',
      );
      expect(result.stdout + result.stderr).not.toContain('made-up');
    });

    it('PLT-007 AC3 Default: an answer that redirects is not a counted call, so it is logged too', () => {
      const lab = makeLab('staging', withMonitor);
      flag(lab, 'monitor-redirects');
      const result = single(lab);
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('did not accept the call (curl exit code 0, HTTP status 302)');
      expect(result.stderr).not.toContain('made-up');
    });

    it('PLT-007 AC3 Default: without the setting no call is made and nothing is said about it', () => {
      for (const env of [{}, { BACKUP_HEARTBEAT_URL: '' }] as Record<string, string>[]) {
        const lab = makeLab('staging', env);
        const result = single(lab);
        expect(result.status).toBe(0);
        expect(called(lab)).toBe(false);
        expect(result.stderr).not.toContain('heartbeat');
      }
    });

    it('PLT-007 AC3 Default: an address that is not plain https is not called and not printed; the run stays good', () => {
      for (const wrong of [
        'http://made-up-monitor.example.test/ping',
        'made-up-monitor.example.test',
        'https://made-up-monitor.example.test/a" --upload-file "/etc/hosts',
        'file:///made-up',
      ]) {
        const lab = makeLab('staging', { BACKUP_HEARTBEAT_URL: wrong });
        const result = single(lab);
        expect(result.status).toBe(0);
        expect(called(lab)).toBe(false);
        expect(result.stderr).toContain('BACKUP_HEARTBEAT_URL must be an https address');
        expect(result.stderr).not.toContain('made-up');
      }
    });
  },
);
