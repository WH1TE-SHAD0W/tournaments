import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// These tests run the Patroni scripts in compose/cluster/patroni/ with fake `psql`, `timeout`,
// `sleep`, `id` and `patroni` on PATH, as watchdog-script.test.ts does for the watchdog. No real
// Postgres, Patroni or host is touched; every file lives in a temporary folder.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const PATRONI_DIR = resolve(REPO_ROOT, 'compose/cluster/patroni');
const ON_ROLE_CHANGE = join(PATRONI_DIR, 'on-role-change.sh');
const POST_BOOTSTRAP = join(PATRONI_DIR, 'post-bootstrap.sh');
const ENTRYPOINT = join(PATRONI_DIR, 'entrypoint.sh');

// The fake psql logs each call (arguments, PG* variables, standard input) and answers each query
// from the files in $FAKE_DIR, so a test sets up the database it needs:
// - timeline: what the timeline query prints; absent = no row (still in recovery). With
//   timeline-after, the first N calls print nothing.
// - regclass: t or f for the "does the tables table exist" query (default t).
// - update: the count the UPDATE prints; update-fails makes it fail.
// - fails: every call fails.
const FAKE_PSQL = `#!/bin/sh
{
  printf 'ARGS'; for a; do printf ' [%s]' "$a"; done; printf '\\n'
  printf 'ENV PGHOST=%s PGUSER=%s PGDATABASE=%s PGOPTIONS=%s\\n' "$PGHOST" "$PGUSER" "$PGDATABASE" "$PGOPTIONS"
} >> "$FAKE_DIR/calls.log"
[ -t 0 ] || cat > "$FAKE_DIR/stdin.$$" 2>/dev/null
[ -s "$FAKE_DIR/stdin.$$" ] && cat "$FAKE_DIR/stdin.$$" >> "$FAKE_DIR/stdin.log"
rm -f "$FAKE_DIR/stdin.$$"
[ -e "$FAKE_DIR/fails" ] && { echo 'psql: error: connection refused' >&2; exit 2; }
for last; do :; done
case "$last" in
  *pg_walfile_name*)
    n=$(cat "$FAKE_DIR/timeline-calls" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$FAKE_DIR/timeline-calls"
    if [ -f "$FAKE_DIR/timeline-after" ] && [ "$n" -le "$(cat "$FAKE_DIR/timeline-after")" ]; then exit 0; fi
    [ -f "$FAKE_DIR/timeline" ] && cat "$FAKE_DIR/timeline"; exit 0 ;;
  *to_regclass*) cat "$FAKE_DIR/regclass" 2>/dev/null || echo t; exit 0 ;;
  *UPDATE*)
    [ -e "$FAKE_DIR/update-fails" ] && { echo 'ERROR: canceling statement due to lock timeout' >&2; exit 1; }
    cat "$FAKE_DIR/update"; exit 0 ;;
esac
exit 0
`;

// timeout and sleep pass through or return at once, so the 30-second wait takes no time.
const FAKE_TIMEOUT = `#!/bin/sh
echo "timeout $1" >> "$FAKE_DIR/timeout.log"
shift
exec "$@"
`;
const FAKE_SLEEP = `#!/bin/sh
echo "sleep $*" >> "$FAKE_DIR/sleep.log"
`;
// The entrypoint's root branch would create folders under /etc and /var: the fake id says "not root".
// Its non-root branch still writes the fixed /etc/patroni/patroni.yml on success, so only the
// refusals (which stop before that write) are tested here; its success path is not.
const FAKE_ID = `#!/bin/sh
echo 1000
`;
const FAKE_PATRONI = `#!/bin/sh
echo "patroni $*" >> "$FAKE_DIR/patroni.log"
`;

const labs: string[] = [];
afterEach(() => {
  for (const dir of labs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeLab() {
  const root = mkdtempSync(join(tmpdir(), 'patroni-lab-'));
  labs.push(root);
  const fakeDir = join(root, 'fake');
  const bin = join(root, 'bin');
  mkdirSync(fakeDir);
  mkdirSync(bin);
  writeFileSync(join(bin, 'psql'), FAKE_PSQL, { mode: 0o755 });
  writeFileSync(join(bin, 'timeout'), FAKE_TIMEOUT, { mode: 0o755 });
  writeFileSync(join(bin, 'sleep'), FAKE_SLEEP, { mode: 0o755 });
  writeFileSync(join(bin, 'id'), FAKE_ID, { mode: 0o755 });
  writeFileSync(join(bin, 'patroni'), FAKE_PATRONI, { mode: 0o755 });
  return {
    root,
    fakeDir,
    marker: join(root, 'event-seq-bumped-timeline'),
    set(name: string, value = '') {
      writeFileSync(join(fakeDir, name), value === '' ? '' : `${value}\n`);
    },
    read(name: string) {
      const file = join(fakeDir, name);
      return existsSync(file) ? readFileSync(file, 'utf8') : '';
    },
    run(script: string, args: string[], env: Record<string, string> = {}, input = '') {
      const result = spawnSync('sh', [script, ...args], {
        input,
        encoding: 'utf8',
        timeout: 20_000,
        env: {
          PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
          HOME: root,
          FAKE_DIR: fakeDir,
          EVENT_SEQ_MARKER: join(root, 'event-seq-bumped-timeline'),
          ...env,
        },
      });
      return { status: result.status, stdout: result.stdout, stderr: result.stderr };
    },
  };
}

type Lab = ReturnType<typeof makeLab>;

function roleChange(lab: Lab, role: string) {
  return lab.run(ON_ROLE_CHANGE, ['on_role_change', role, 'tournaments']);
}

function updateCalls(lab: Lab) {
  return lab
    .read('calls.log')
    .split('\n')
    .filter((line) => line.includes('UPDATE'));
}

describe('compose/cluster/patroni/on-role-change.sh (PLT-015 item 7)', () => {
  it.each(['replica', 'demoted', 'uninitialized', ''])(
    'PLT-015 AC7: role %j is ignored: exit 0, one line, no database call',
    (role) => {
      const lab = makeLab();
      const r = roleChange(lab, role);
      expect(r.status).toBe(0);
      expect(r.stdout).toBe('');
      expect(r.stderr).toBe(`on-role-change: role ${role || 'none'}: nothing to do\n`);
      expect(lab.read('calls.log')).toBe('');
      expect(existsSync(lab.marker)).toBe(false);
    },
  );

  it.each(['primary', 'master'])(
    'PLT-015 AC7: on %s, every table event_seq is raised by 1000 and the timeline is recorded',
    (role) => {
      const lab = makeLab();
      lab.set('timeline', '00000002');
      lab.set('update', '6');
      const r = roleChange(lab, role);
      expect(r.status).toBe(0);
      expect(r.stderr).toBe(
        'on-role-change: primary: timeline 00000002, event_seq raised by 1000 on 6 tables\n',
      );
      const updates = updateCalls(lab);
      expect(updates).toHaveLength(1);
      expect(updates[0]).toContain('UPDATE tables SET event_seq = event_seq + 1000');
      expect(readFileSync(lab.marker, 'utf8')).toBe('00000002\n');
      expect(existsSync(`${lab.marker}.tmp`)).toBe(false);
    },
  );

  it('PLT-015 AC7: connects on the local socket as postgres, with statement and lock timeouts, each query under timeout', () => {
    const lab = makeLab();
    lab.set('timeline', '00000002');
    lab.set('update', '1');
    roleChange(lab, 'primary');
    const envLines = lab
      .read('calls.log')
      .split('\n')
      .filter((line) => line.startsWith('ENV'));
    expect(envLines.length).toBeGreaterThanOrEqual(3);
    for (const line of envLines) {
      expect(line).toBe(
        'ENV PGHOST=/var/run/postgresql PGUSER=postgres PGDATABASE=tournaments PGOPTIONS=-c statement_timeout=5000 -c lock_timeout=3000',
      );
    }
    expect(lab.read('calls.log')).toContain('[ON_ERROR_STOP=1]');
    expect(lab.read('timeout.log').trim().split('\n')).toEqual(
      Array.from({ length: envLines.length }, () => 'timeout 10'),
    );
  });

  it('PLT-015 AC7: a second call on the same timeline changes nothing (idempotent per promotion)', () => {
    const lab = makeLab();
    lab.set('timeline', '00000003');
    lab.set('update', '4');
    expect(roleChange(lab, 'primary').status).toBe(0);
    const r = roleChange(lab, 'primary');
    expect(r.status).toBe(0);
    expect(r.stderr).toBe(
      'on-role-change: primary: timeline 00000003 already raised; nothing to do\n',
    );
    expect(updateCalls(lab)).toHaveLength(1);
  });

  it('PLT-015 AC7: a new timeline (the next promotion) is raised again', () => {
    const lab = makeLab();
    writeFileSync(lab.marker, '00000002\n');
    lab.set('timeline', '00000003');
    lab.set('update', '4');
    const r = roleChange(lab, 'primary');
    expect(r.stderr).toBe(
      'on-role-change: primary: timeline 00000003, event_seq raised by 1000 on 4 tables\n',
    );
    expect(updateCalls(lab)).toHaveLength(1);
    expect(readFileSync(lab.marker, 'utf8')).toBe('00000003\n');
  });

  it('PLT-015 AC7: waits while the promotion finishes, then raises', () => {
    const lab = makeLab();
    lab.set('timeline-after', '3');
    lab.set('timeline', '00000002');
    lab.set('update', '2');
    const r = roleChange(lab, 'primary');
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('event_seq raised by 1000 on 2 tables');
    expect(lab.read('timeline-calls').trim()).toBe('4');
    expect(lab.read('sleep.log').trim().split('\n')).toEqual([
      'sleep 0.5',
      'sleep 0.5',
      'sleep 0.5',
    ]);
  });

  it('PLT-015 AC7: gives up after 60 tries (30 s) when the database never becomes writable, still exit 0', () => {
    const lab = makeLab();
    const r = roleChange(lab, 'primary');
    expect(r.status).toBe(0);
    expect(r.stderr).toBe(
      'on-role-change: primary: the database is not writable yet or not reachable; event_seq not raised\n',
    );
    expect(lab.read('timeline-calls').trim()).toBe('60');
    expect(lab.read('sleep.log').trim().split('\n')).toHaveLength(60);
    expect(updateCalls(lab)).toHaveLength(0);
    expect(existsSync(lab.marker)).toBe(false);
  });

  it('PLT-015 AC7: an unreachable database is the same give-up line, still exit 0', () => {
    const lab = makeLab();
    lab.set('fails');
    const r = roleChange(lab, 'primary');
    expect(r.status).toBe(0);
    expect(r.stderr).toBe(
      'on-role-change: primary: the database is not writable yet or not reachable; event_seq not raised\n',
    );
    expect(r.stderr).not.toContain('connection refused');
  });

  it('PLT-015 AC7: before the first migration (no tables table) there is nothing to raise', () => {
    const lab = makeLab();
    lab.set('timeline', '00000001');
    lab.set('regclass', 'f');
    const r = roleChange(lab, 'primary');
    expect(r.status).toBe(0);
    expect(r.stderr).toBe(
      'on-role-change: primary: no tables table yet (before the first migration); nothing to raise\n',
    );
    expect(updateCalls(lab)).toHaveLength(0);
    expect(existsSync(lab.marker)).toBe(false);
  });

  it('PLT-015 AC7: a failed UPDATE is logged, the marker is not written (the next call retries), exit 0', () => {
    const lab = makeLab();
    lab.set('timeline', '00000002');
    lab.set('update-fails');
    const r = roleChange(lab, 'primary');
    expect(r.status).toBe(0);
    expect(r.stderr).toBe(
      'on-role-change: primary: timeline 00000002, raising event_seq failed; screens resync on their next gap\n',
    );
    expect(r.stderr).not.toContain('lock timeout');
    expect(existsSync(lab.marker)).toBe(false);

    rmSync(join(lab.fakeDir, 'update-fails'));
    lab.set('update', '3');
    expect(roleChange(lab, 'primary').stderr).toContain('event_seq raised by 1000 on 3 tables');
  });

  it('PLT-015 AC7: a marker that cannot be written does not fail the callback', () => {
    const lab = makeLab();
    lab.set('timeline', '00000002');
    lab.set('update', '1');
    const r = lab.run(ON_ROLE_CHANGE, ['on_role_change', 'primary', 'tournaments'], {
      EVENT_SEQ_MARKER: join(lab.root, 'missing-folder', 'marker'),
    });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe(
      'on-role-change: primary: timeline 00000002, event_seq raised by 1000 on 1 tables\n',
    );
  });
});

describe('compose/cluster/patroni/post-bootstrap.sh (PLT-015)', () => {
  const PASSWORD = 'made-up-app-password-0123';

  it('PLT-015: without POSTGRES_APP_PASSWORD it stops with exit 1 before any psql call', () => {
    const lab = makeLab();
    const r = lab.run(POST_BOOTSTRAP, ['dbname=postgres']);
    expect(r.status).toBe(1);
    expect(r.stderr).toBe('post-bootstrap: POSTGRES_APP_PASSWORD is not set\n');
    expect(lab.read('calls.log')).toBe('');
  });

  it('PLT-015: creates the role, the database and unaccent; the password is read from the environment, never on a command line', () => {
    const lab = makeLab();
    const r = lab.run(POST_BOOTSTRAP, ['dbname=postgres'], { POSTGRES_APP_PASSWORD: PASSWORD });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('post-bootstrap: role, database and unaccent ready\n');
    const calls = lab.read('calls.log');
    expect(calls).not.toContain(PASSWORD);
    expect(calls).toContain('[-d] [postgres]');
    expect(calls).toContain('[-d] [tournaments] [-c] [CREATE EXTENSION IF NOT EXISTS unaccent]');
    expect(calls).toContain('ENV PGHOST=/var/run/postgresql PGUSER=postgres');
    const sql = lab.read('stdin.log');
    expect(sql).not.toContain(PASSWORD);
    expect(sql).toContain('\\getenv app_password POSTGRES_APP_PASSWORD');
    expect(sql).toContain('SET log_min_error_statement = panic;');
    expect(sql).toContain("CREATE ROLE tournaments LOGIN PASSWORD %L', :'app_password'");
    expect(sql).toContain(
      "WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tournaments')",
    );
    expect(sql).toContain('CREATE DATABASE tournaments OWNER tournaments');
    expect(r.stdout + r.stderr).not.toContain(PASSWORD);
  });

  it('PLT-015: a failing psql stops the script with a non-zero exit (Patroni then fails the bootstrap)', () => {
    const lab = makeLab();
    lab.set('fails');
    const r = lab.run(POST_BOOTSTRAP, ['dbname=postgres'], { POSTGRES_APP_PASSWORD: PASSWORD });
    expect(r.status).not.toBe(0);
    expect(r.stderr).not.toContain('ready');
    expect(r.stdout + r.stderr).not.toContain(PASSWORD);
  });
});

describe('compose/cluster/patroni/entrypoint.sh (PLT-015)', () => {
  function template(lab: Lab, text: string) {
    const file = join(lab.root, 'patroni.yml.tmpl');
    writeFileSync(file, text);
    return file;
  }

  it('PLT-015: a missing template stops the container with exit 1', () => {
    const lab = makeLab();
    const missing = join(lab.root, 'missing.tmpl');
    const r = lab.run(ENTRYPOINT, [], { PATRONI_TEMPLATE: missing, NOFAILOVER: 'false' });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(`patroni-entrypoint: the template ${missing} is missing\n`);
    expect(lab.read('patroni.log')).toBe('');
  });

  it.each(['', 'yes', 'TRUE'])('PLT-015: NOFAILOVER=%j is refused with exit 1', (value) => {
    const lab = makeLab();
    const tmpl = template(lab, 'name: ${NODE_NAME}\n');
    const r = lab.run(ENTRYPOINT, [], { PATRONI_TEMPLATE: tmpl, NOFAILOVER: value });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe('patroni-entrypoint: NOFAILOVER must be true or false\n');
    expect(lab.read('patroni.log')).toBe('');
  });

  it('PLT-015: a placeholder with no value stops the container and names the variable', () => {
    const lab = makeLab();
    const tmpl = template(lab, 'name: ${NODE_NAME}\nsecret: ${MADE_UP_SECRET}\n');
    const r = lab.run(ENTRYPOINT, [], {
      PATRONI_TEMPLATE: tmpl,
      NOFAILOVER: 'true',
      NODE_NAME: 'pg1',
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('patroni-entrypoint: MADE_UP_SECRET is not set');
    expect(lab.read('patroni.log')).toBe('');
  });

  it('PLT-015: a value with unsafe characters stops the container and never prints the value', () => {
    const lab = makeLab();
    const unsafe = 'made-up: value';
    const tmpl = template(lab, 'password: ${MADE_UP_SECRET}\n');
    const r = lab.run(ENTRYPOINT, [], {
      PATRONI_TEMPLATE: tmpl,
      NOFAILOVER: 'false',
      MADE_UP_SECRET: unsafe,
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain(
      "patroni-entrypoint: MADE_UP_SECRET has characters other than letters, digits, '.', '_' or '-'",
    );
    expect(r.stdout + r.stderr).not.toContain(unsafe);
    expect(lab.read('patroni.log')).toBe('');
  });
});
