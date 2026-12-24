import { spawnSync } from 'node:child_process';
import {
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

// PLT-005 item 5 (#1584): compose/logs.sh with stand-ins for ssh and docker on PATH, so no network and no Docker. The
// fake ssh runs the command in a shell of its own, as a real node's login shell does, and "sudo" there is a stand-in too.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const SCRIPT = resolve(REPO_ROOT, 'compose/logs.sh');

const FAKE_SSH = `#!/bin/sh
printf '%s\\n' "$*" >>"$LAB/ssh.log"
while [ "$1" != -- ]; do shift; done
NODE=\${2#*@}
shift 2
if [ ! -d "$LAB/nodes/$NODE" ]; then echo "ssh: connect to $NODE: Connection timed out" >&2; exit 255; fi
export NODE
PATH="$LAB/node-bin:$PATH" sh -c "$*" || exit
if [ -e "$LAB/nodes/$NODE/cut" ]; then exit 255; fi
`;
// ps answers with the containers whose service was asked for; logs prints <service>.out and <service>.err.
const FAKE_DOCKER = `#!/bin/sh
printf '%s %s\\n' "$NODE" "$*" >>"$LAB/docker.log"
case $1 in
  ps)
    for last in "$@"; do :; done
    service=\${last##*service=}
    if [ -e "$LAB/nodes/$NODE/$service.out" ]; then echo "$service"; fi ;;
  logs)
    for last in "$@"; do :; done
    cat "$LAB/nodes/$NODE/$last.out"
    if [ -e "$LAB/nodes/$NODE/$last.err" ]; then cat "$LAB/nodes/$NODE/$last.err" >&2; fi ;;
  *) echo "only reading is allowed" >&2; exit 9 ;;
esac
`;
const FAKE_SUDO = `#!/bin/sh
[ "$1" = -S ] || exit 9
shift
if [ "$1" = -p ]; then prompt=$2; shift 2; else prompt='[sudo] password for owner: '; fi
printf '%s' "$prompt" >&2
IFS= read -r password
[ "$password" = made-up-password ] || { echo "sudo: 1 incorrect password attempt" >&2; exit 1; }
exec "$@"
`;

const at = (seconds: string) => `2026-12-29T10:15:${seconds}Z`;
const T1 = at('01.000000000');
const T2 = at('02.500000000');
const T3 = at('02.500000001');
const T4 = at('04.000000000');

let lab: string;

function serviceLog(node: string, name: string, lines: string[]) {
  mkdirSync(join(lab, 'nodes', node), { recursive: true });
  writeFileSync(join(lab, 'nodes', node, name), lines.map((line) => `${line}\n`).join(''));
}
function run(args: string[], input = '') {
  const result = spawnSync('sh', [SCRIPT, ...args], {
    encoding: 'utf8',
    input,
    cwd: join(lab, 'cwd'),
    env: {
      ...process.env,
      LAB: lab,
      TMPDIR: join(lab, 'tmp'),
      PATH: `${join(lab, 'bin')}${delimiter}${process.env.PATH ?? ''}`,
    },
  });
  return { ...result, lines: result.stdout.split('\n').filter(Boolean) };
}
const calls = (file: string) =>
  existsSync(join(lab, file)) ? readFileSync(join(lab, file), 'utf8').trim().split('\n') : [];
const NODES = ['pg1=owner@one', 'pg2=owner@two', 'pg3=owner@three'];

describe.skipIf(process.platform === 'win32')('compose/logs.sh (PLT-005 item 5, #1584)', () => {
  beforeEach(() => {
    lab = mkdtempSync(join(tmpdir(), 'logs-lab-'));
    for (const dir of ['bin', 'node-bin', 'cwd', 'tmp']) mkdirSync(join(lab, dir));
    writeFileSync(join(lab, 'bin/ssh'), FAKE_SSH, { mode: 0o755 });
    writeFileSync(join(lab, 'node-bin/docker'), FAKE_DOCKER, { mode: 0o755 });
    writeFileSync(join(lab, 'node-bin/sudo'), FAKE_SUDO, { mode: 0o755 });
    serviceLog('one', 'app.out', [`${T1} {"requestId":"a-1"}`, `${T4} {"requestId":"a-4"}`]);
    serviceLog('two', 'app.out', [`${T3} {"requestId":"a-3"}`]);
    serviceLog('three', 'app.err', [`${T2} {"requestId":"a-2"}`]);
    serviceLog('three', 'app.out', []);
  });
  afterEach(() => {
    rmSync(lab, { recursive: true, force: true });
  });

  it('PLT-005 AC5: prints the lines of three nodes in order of time, each with its node in front', () => {
    const result = run(NODES);
    expect(result.lines).toEqual([
      `pg1 ${T1} {"requestId":"a-1"}`,
      `pg3 ${T2} {"requestId":"a-2"}`,
      `pg2 ${T3} {"requestId":"a-3"}`,
      `pg1 ${T4} {"requestId":"a-4"}`,
    ]);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('PLT-005 AC5: the nodes can come from a file, with comments and without a last line end', () => {
    const file = join(lab, 'nodes.txt');
    writeFileSync(file, '# my nodes\n\npg1 owner@one\npg2  owner@two # the second\npg3 owner@three');
    const result = run(['--nodes', file]);
    expect(result.stderr).toBe('');
    expect(result.lines).toHaveLength(4);
  });

  it('PLT-005 AC5 and Default: the same command reads a stack on one VM, with both of its cloudflared containers', () => {
    serviceLog('vm', 'cloudflared-1.out', [`${T3} second`]);
    serviceLog('vm', 'cloudflared-2.out', [`${T1} first`]);
    const result = run(['staging=owner@vm', '--service', 'cloudflared']);
    expect(result.lines).toEqual([`staging ${T1} first`, `staging ${T3} second`]);
    expect(result.status).toBe(0);
  });

  it.each([
    ['a request id', '01JG-made-up'],
    ['quotes', `it's "quoted"`],
    ['a command after a quote', `'; touch "$LAB/ran"; '`],
    ['a command substitution', '$(touch "$LAB/ran")'],
    ['backquotes', '`touch "$LAB/ran"`'],
    ['a pattern', '[a-z]*.\\d+\\n'],
    ['a leading dash', '-v'],
  ])('PLT-005 AC5: --grep finds %s as it is, sends it to no node and never runs it', (_, text) => {
    serviceLog('two', 'app.out', [`${T1} other line`, `${T3} before ${text} after`]);
    const result = run([...NODES, '--grep', text]);
    expect(result.lines).toEqual([`pg2 ${T3} before ${text} after`]);
    expect(result.status).toBe(0);
    expect(existsSync(join(lab, 'ran'))).toBe(false);
    expect(calls('ssh.log').join('\n')).not.toContain(text);
  });

  it('PLT-005 AC5: no line with the text is not an error', () => {
    const result = run([...NODES, '--grep', 'nowhere']);
    expect(result.stdout).toBe('');
    expect(result.status).toBe(0);
  });

  it.each(['30m', '1h30m', '2026-12-29T10:15Z', '2026-12-29T10:15:00+01:00'])(
    'PLT-005 AC5: --since %s reaches docker logs on every node',
    (since) => {
      expect(run([...NODES, '--since', since]).status).toBe(0);
      const logs = calls('docker.log').filter((call) => call.includes(' logs '));
      expect(logs).toHaveLength(3);
      for (const call of logs) expect(call).toContain(`--since ${since} `);
    },
  );

  it.each([
    ['a time without its zone', ['--since', '2026-12-29T10:15:00']],
    ['a command as the time', ['--since', "1h'; touch ran; '"]],
    ['a second line in the time', ['--since', '30m\n$(id)']],
    ['a command as the service', ['--service', 'app; id']],
    ['an address that is an option', ['pg4=-oProxyCommand=id']],
    ['a node named twice', ['pg1=owner@two']],
    ['an unknown option', ['--follow']],
    ['an empty text', ['--grep', '']],
  ])('PLT-005 AC5: refuses %s with exit code 2, before it connects', (_, args) => {
    const result = run([...NODES, ...args]);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(calls('ssh.log')).toEqual([]);
  });

  it('PLT-005 AC5: refuses to run without a node', () => {
    expect(run([]).status).toBe(2);
  });

  it('PLT-005 AC5: a node that is away is named, the others are shown, and the exit code is 1', () => {
    rmSync(join(lab, 'nodes/two'), { recursive: true });
    const result = run(NODES);
    expect(result.lines.map((line) => line.split(' ')[0])).toEqual(['pg1', 'pg3', 'pg1']);
    expect(result.stderr).toMatch(/NOT READ, or not to the end: pg2\./);
    expect(result.stderr).not.toMatch(/NOT READ.*pg[13]/);
    expect(result.status).toBe(1);
  });

  it('PLT-005 AC5: a node lost half-way, and one without the service, are named too', () => {
    writeFileSync(join(lab, 'nodes/one/cut'), '');
    rmSync(join(lab, 'nodes/two/app.out'));
    const result = run(NODES);
    expect(result.lines).toHaveLength(3);
    expect(result.stderr).toContain('no container of this service on the node');
    expect(result.stderr).toMatch(/not to the end: pg1\./);
    expect(result.stderr).toMatch(/not to the end: pg2\./);
    expect(result.status).toBe(1);
  });

  it('PLT-005 AC5: when the lines of the nodes cannot be filtered here, the exit code is not 0 either', () => {
    writeFileSync(join(lab, 'bin/awk'), '#!/bin/sh\ncat >/dev/null\nexit 2\n', { mode: 0o755 });
    const result = run(NODES);
    for (const node of ['pg1', 'pg2', 'pg3']) {
      expect(result.stderr).toContain(`not to the end: ${node}.`);
    }
    expect(result.status).toBe(1);
  });

  it("PLT-005 AC5: Docker's own error is no log line", () => {
    serviceLog('two', 'app.err', ['Error response from daemon: made up']);
    const result = run(NODES);
    expect(result.stdout).not.toContain('daemon');
    expect(result.stderr).toContain('logs: pg2: Error response from daemon: made up');
  });

  it('PLT-005 AC5: it only reads: nothing but docker ps and docker logs, and no file is written', () => {
    run([...NODES, '--grep', 'a-1', '--since', '2h']);
    const docker = calls('docker.log');
    expect(docker).toHaveLength(6);
    for (const call of docker) expect(call).toMatch(/^\w+ (ps -a -q --filter |logs --timestamps )/);
    // Each connection leaves known_hosts alone.
    const connections = calls('ssh.log').filter((line) => line.startsWith('-T '));
    expect(connections).toHaveLength(3);
    for (const connection of connections) {
      expect(connection).toContain('-o StrictHostKeyChecking=yes -o UpdateHostKeys=no');
    }
    expect(readdirSync(join(lab, 'cwd'))).toEqual([]);
    expect(readdirSync(join(lab, 'tmp'))).toEqual([]);
    // Too many lines for the memory: sort must fail rather than write a temporary file.
    expect(readFileSync(SCRIPT, 'utf8')).toMatch(/\bsort -s -S 1G -T \/dev\/null /);
  });

  it.each([
    ['cloudflared', /PRIVATE \(PRV-005 item 6\)/],
    ['postgres', /PRIVATE \(PRV-005 item 5\)/],
    ['patroni', /PRIVATE \(PRV-005 item 5\)/],
  ])('PLT-005 AC5 and Default: says that the lines of %s are private', (service, note) => {
    for (const node of ['one', 'two', 'three']) {
      serviceLog(node, `${service === 'postgres' ? 'patroni' : service}.out`, [`${T1} made up`]);
    }
    const result = run([...NODES, '--service', service]);
    expect(result.stderr).toMatch(note);
    expect(result.stderr).toContain('Never paste a line');
    expect(result.lines).toHaveLength(3);
    expect(result.status).toBe(0);
  });

  it('PLT-005 AC5: --sudo passes the password on standard input only, and a wrong one names the nodes', () => {
    const right = run([...NODES, '--sudo'], 'made-up-password\n');
    expect(right.lines).toHaveLength(4);
    expect(right.stderr).toBe('');
    expect(right.status).toBe(0);
    expect(calls('ssh.log').join('\n')).toContain("sudo -S -p '' sh -c");
    expect(calls('ssh.log').join('\n') + right.stderr + right.stdout).not.toContain('made-up-password');

    const wrong = run([...NODES, '--sudo'], 'wrong\n');
    expect(wrong.stdout).toBe('');
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toMatch(/not to the end: pg3\./);
  });

  it('PLT-005 AC5: the script and its runbook step hold no address, host or user name', () => {
    const runbook = readFileSync(resolve(REPO_ROOT, 'docs/runbooks/cluster.md'), 'utf8');
    const step = /### 5\.7 [\s\S]*?(?=\n## )/.exec(runbook)?.[0] ?? '';
    expect(step).toContain('<ssh-user>@<vm-address>');
    for (const text of [readFileSync(SCRIPT, 'utf8'), step]) {
      expect(text).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
      expect(text).not.toMatch(/[\w.-]+@[\w-]/);
    }
  });
});
