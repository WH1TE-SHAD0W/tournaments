import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// These tests run compose/cluster/watchdog/watchdog.sh with a fake `docker` on PATH, as
// backup-script.test.ts does for compose/backup.sh. The fake keeps the app's health and whether the
// tunnel runs in two files, so a test can change them while the watchdog loops. No real Docker or
// host is touched.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const WATCHDOG = resolve(REPO_ROOT, 'compose/cluster/watchdog/watchdog.sh');
const UNIT = resolve(REPO_ROOT, 'compose/cluster/watchdog/tournaments-watchdog.service');
const CLUSTER = resolve(REPO_ROOT, 'compose/cluster/cluster.yml');
const APP = 'tournaments_cluster_app';
const TUNNEL = 'tournaments_cluster_cloudflared';

const FAKE_DOCKER = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/calls.log"
for last; do :; done
case "$1" in
  inspect)
    case "$last" in
      ${APP})
        if [ -e "$FAKE_DIR/inspect-hangs" ]; then sleep 30; fi
        if [ -f "$FAKE_DIR/health" ]; then cat "$FAKE_DIR/health"; exit 0; fi ;;
      ${TUNNEL})
        if [ -f "$FAKE_DIR/tunnel" ]; then cat "$FAKE_DIR/tunnel"; exit 0; fi ;;
      *) echo "unexpected container" >&2; exit 3 ;;
    esac
    echo "Error: No such container: $last" >&2; exit 1 ;;
  stop)
    [ "$last" = ${TUNNEL} ] || exit 3
    if [ -e "$FAKE_DIR/stop-fails" ]; then echo "Error response from daemon: cannot stop" >&2; exit 1; fi
    echo false > "$FAKE_DIR/tunnel.next" && mv "$FAKE_DIR/tunnel.next" "$FAKE_DIR/tunnel"; echo "$last" ;;
  start)
    [ "$last" = ${TUNNEL} ] || exit 3
    if [ -e "$FAKE_DIR/start-fails" ]; then echo "Error response from daemon: cannot start" >&2; exit 1; fi
    echo true > "$FAKE_DIR/tunnel.next" && mv "$FAKE_DIR/tunnel.next" "$FAKE_DIR/tunnel"; echo "$last" ;;
  *) echo "the watchdog only inspects, stops and starts" >&2; exit 3 ;;
esac
`;

interface Lab {
  root: string;
  fakeDir: string;
}

const labs: string[] = [];

function makeLab(health: string | null, tunnel: 'true' | 'false' | null): Lab {
  const root = mkdtempSync(join(tmpdir(), 'watchdog-lab-'));
  labs.push(root);
  const fakeDir = join(root, 'fake');
  mkdirSync(fakeDir);
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin', 'docker'), FAKE_DOCKER, { mode: 0o755 });
  const lab = { root, fakeDir };
  setHealth(lab, health);
  if (tunnel) writeFileSync(join(fakeDir, 'tunnel'), `${tunnel}\n`);
  return lab;
}

function setHealth(lab: Lab, health: string | null) {
  const file = join(lab.fakeDir, 'health');
  if (health === null) rmSync(file, { force: true });
  else {
    // written whole and renamed, so the fake never reads a half-written file
    writeFileSync(`${file}.next`, `${health}\n`);
    renameSync(`${file}.next`, file);
  }
}

function flag(lab: Lab, name: string) {
  writeFileSync(join(lab.fakeDir, name), '');
}

function env(lab: Lab, extra: Record<string, string>) {
  return {
    ...process.env,
    PATH: `${join(lab.root, 'bin')}${delimiter}${process.env.PATH ?? ''}`,
    FAKE_DIR: lab.fakeDir,
    WATCHDOG_INTERVAL: '0.05',
    ...extra,
  };
}

function watchdog(lab: Lab, loops = 1) {
  return spawnSync('sh', [WATCHDOG], {
    encoding: 'utf8',
    env: env(lab, { WATCHDOG_LOOPS: String(loops) }),
  });
}

function tunnel(lab: Lab): string {
  return readFileSync(join(lab.fakeDir, 'tunnel'), 'utf8').trim();
}

function calls(lab: Lab): string[] {
  const file = join(lab.fakeDir, 'calls.log');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [];
}

function lines(out: string): string[] {
  return out.split('\n').filter(Boolean);
}

async function waitFor(check: () => boolean, ms: number): Promise<number> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`not within ${ms} ms`);
    await new Promise((r) => setTimeout(r, 20));
  }
  return Date.now() - start;
}

afterEach(() => {
  for (const dir of labs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')(
  'compose/cluster/watchdog/watchdog.sh (PLT-016, #1356)',
  { timeout: 60_000 },
  () => {
    it('PLT-016 AC1: stops a running tunnel while the app is unhealthy, with a 2 s stop deadline, and says so once', () => {
      const lab = makeLab('unhealthy', 'true');
      const result = watchdog(lab, 5);
      expect(result.status).toBe(0);
      expect(tunnel(lab)).toBe('false');
      expect(lines(result.stdout)).toEqual(['app unhealthy: tunnel off']);
      expect(result.stderr).toBe('');
      // cloudflared's own 30 s grace period would break the 6 s: the stop is capped at 2 s
      expect(calls(lab).filter((c) => c.startsWith('stop'))).toEqual([`stop -t 2 ${TUNNEL}`]);
    });

    it.each([
      ['starting', 'starting'],
      ['none', 'none'],
      ['stopped', 'stopped'],
      ['missing', null],
    ])('PLT-016 AC1: an app that is %s (not healthy) also takes the tunnel off', (word, health) => {
      const lab = makeLab(health, 'true');
      const result = watchdog(lab);
      expect(result.status).toBe(0);
      expect(tunnel(lab)).toBe('false');
      expect(lines(result.stdout)).toEqual([`app ${word}: tunnel off`]);
    });

    it('PLT-016 AC1: starts the stopped tunnel once the app is healthy, and leaves a running one alone', () => {
      const lab = makeLab('healthy', 'false');
      const result = watchdog(lab, 5);
      expect(result.status).toBe(0);
      expect(tunnel(lab)).toBe('true');
      expect(lines(result.stdout)).toEqual(['app healthy: tunnel on']);
      expect(calls(lab).filter((c) => c.startsWith('start'))).toEqual([`start ${TUNNEL}`]);

      // steady state: healthy and on, or unhealthy and off, changes nothing and prints nothing
      const steady = makeLab('healthy', 'true');
      const quiet = watchdog(steady, 5);
      expect(quiet.stdout).toBe('');
      expect(calls(steady).every((c) => c.startsWith('inspect'))).toBe(true);
      const off = makeLab('unhealthy', 'false');
      expect(watchdog(off, 5).stdout).toBe('');
      expect(calls(off).every((c) => c.startsWith('inspect'))).toBe(true);
    });

    it('PLT-016 AC1: at the real 1 s poll, the tunnel is off within 6 s of the app turning unhealthy, and on again once it is healthy', async () => {
      const lab = makeLab('healthy', 'true');
      const child = spawn('sh', [WATCHDOG], { env: env(lab, { WATCHDOG_INTERVAL: '1' }) });
      let out = '';
      child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
      try {
        await new Promise((r) => setTimeout(r, 1_200));
        setHealth(lab, 'unhealthy');
        const off = await waitFor(() => tunnel(lab) === 'false', 6_000);
        expect(off).toBeLessThan(6_000);
        setHealth(lab, 'healthy');
        await waitFor(() => tunnel(lab) === 'true', 6_000);
        await waitFor(() => lines(out).length === 2, 2_000);
        expect(lines(out)).toEqual(['app unhealthy: tunnel off', 'app healthy: tunnel on']);
      } finally {
        const exited = new Promise((r) => child.once('exit', r));
        child.kill('SIGTERM');
        await exited;
      }
    });

    it.skipIf(spawnSync('sh', ['-c', 'command -v timeout']).status !== 0)(
      'PLT-016 AC1: a hung Docker call does not hang the loop: the app counts as missing and the tunnel goes off',
      () => {
        const lab = makeLab('healthy', 'true');
        flag(lab, 'inspect-hangs');
        const started = Date.now();
        const result = watchdog(lab);
        expect(Date.now() - started).toBeLessThan(6_000);
        expect(tunnel(lab)).toBe('false');
        expect(lines(result.stdout)).toEqual(['app missing: tunnel off']);
      },
    );

    it('PLT-016 AC3: a stop that keeps failing is printed once, not every second, and the success after it is printed', () => {
      const lab = makeLab('unhealthy', 'true');
      flag(lab, 'stop-fails');
      const failing = watchdog(lab, 6);
      expect(failing.status).toBe(0);
      expect(lines(failing.stdout)).toEqual(['app unhealthy: tunnel stop failed']);
      expect(calls(lab).filter((c) => c.startsWith('stop'))).toHaveLength(6);

      rmSync(join(lab.fakeDir, 'stop-fails'));
      expect(lines(watchdog(lab, 3).stdout)).toEqual(['app unhealthy: tunnel off']);

      const start = makeLab('healthy', 'false');
      flag(start, 'start-fails');
      expect(lines(watchdog(start, 4).stdout)).toEqual(['app healthy: tunnel start failed']);
    });

    it('PLT-016 AC3: a failure after the app recovered in between is printed again (a new change of state)', () => {
      const lab = makeLab('unhealthy', 'true');
      flag(lab, 'stop-fails');
      expect(lines(watchdog(lab, 2).stdout)).toEqual(['app unhealthy: tunnel stop failed']);
      // the script keeps no state between runs, so recover and fail again within one run
      const child = spawnSync(
        'sh',
        [
          '-c',
          // as setHealth: written whole and renamed, so the running watchdog never reads an empty value
          `set_health() { printf '%s\\n' "$1" > "$FAKE_DIR/health.next" && mv "$FAKE_DIR/health.next" "$FAKE_DIR/health"; }
          sh "$1" & pid=$!; sleep 0.3; set_health healthy; sleep 0.3; set_health unhealthy; sleep 0.3; kill $pid; wait $pid`,
          'x',
          WATCHDOG,
        ],
        { encoding: 'utf8', env: env(lab, {}) },
      );
      expect(lines(child.stdout)).toEqual([
        'app unhealthy: tunnel stop failed',
        'app unhealthy: tunnel stop failed',
      ]);
    });

    it('PLT-016 AC1: an app container that is not running counts as stopped, whatever health word Docker kept', () => {
      const script = readFileSync(WATCHDOG, 'utf8');
      expect(script).toContain(
        "'{{if not .State.Running}}stopped{{else if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}'",
      );
    });

    it('PLT-016 AC3: touches only the app and cloudflared containers, never Postgres, Patroni, etcd or compose, and prints no data', () => {
      const lab = makeLab('unhealthy', 'true');
      const first = watchdog(lab, 3);
      setHealth(lab, 'healthy');
      const second = watchdog(lab, 3);
      const all = calls(lab);
      expect(all.length).toBeGreaterThan(0);
      for (const call of all) {
        expect(call).toMatch(new RegExp(`^(inspect|stop|start) .*(${APP}|${TUNNEL})$`));
        expect(call).not.toMatch(
          /patroni|postgres|etcd|haproxy|tailscale|migrate|compose|exec|rm |kill/,
        );
      }
      for (const line of lines(first.stdout + second.stdout)) {
        expect(line).toMatch(
          /^app (healthy|unhealthy|starting|none|stopped|missing): tunnel (on|off|stop failed|start failed)$/,
        );
      }
      // the script has no other container name or Docker verb in it
      const script = readFileSync(WATCHDOG, 'utf8')
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('#'))
        .join('\n');
      expect(script).not.toMatch(/patroni|postgres|etcd|compose|docker exec|docker rm/i);
    });

    it('PLT-016 AC3: refuses a malformed test setting instead of spinning', () => {
      const lab = makeLab('healthy', 'true');
      const bad = spawnSync('sh', [WATCHDOG], {
        encoding: 'utf8',
        env: env(lab, { WATCHDOG_INTERVAL: '1;x' }),
      });
      expect(bad.status).toBe(2);
      expect(calls(lab)).toEqual([]);
    });

    it('PLT-016 AC2: runs on the VM as a systemd unit that always restarts, and no container mounts the Docker socket', () => {
      const unit = readFileSync(UNIT, 'utf8');
      const service = unit.slice(unit.indexOf('[Service]'));
      expect(service).toMatch(/^Type=simple$/m);
      expect(service).toMatch(/^Restart=always$/m);
      expect(service).toMatch(/^ExecStart=\/usr\/local\/bin\/tournaments-watchdog$/m);
      expect(unit).toMatch(/^After=docker\.service$/m);
      expect(unit).toMatch(/^StartLimitIntervalSec=0$/m);
      expect(unit).toMatch(/^WantedBy=multi-user\.target$/m);
      expect(unit).not.toMatch(/docker (run|compose)/);

      const cluster = readFileSync(CLUSTER, 'utf8');
      expect(cluster).not.toContain('docker.sock');
      // the names the watchdog reads are the stack's fixed container names
      expect(cluster).toContain(`container_name: ${APP}`);
      expect(cluster).toContain(`container_name: ${TUNNEL}`);
    });

    it('PLT-016 Default: the app health check runs every 2 s with 2 retries and the watchdog polls every second', () => {
      const cluster = readFileSync(CLUSTER, 'utf8');
      const app = cluster.slice(
        cluster.indexOf(`container_name: ${APP}`),
        cluster.indexOf('  cloudflared:'),
      );
      expect(app).toMatch(/^\s+interval: 2s$/m);
      expect(app).toMatch(/^\s+retries: 2$/m);
      expect(readFileSync(WATCHDOG, 'utf8')).toContain('INTERVAL=${WATCHDOG_INTERVAL:-1}');
    });
  },
);
