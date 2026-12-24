import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// PLT-005 item 4 (#1583): what a deploy and a backup write next to the .env does not grow without end. The first half
// runs the script that the release role holds, as Ansible would; the second runs the installed crontab line with a
// stand-in for the backup itself.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROLE = resolve(REPO_ROOT, 'compose/ansible/roles/release/tasks/main.yml');
const MB = 1_000_000;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'log-limits-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('deploy-logs/ (PLT-005 item 4, #1583)', () => {
  const role = readFileSync(ROLE, 'utf8').replace(/\r\n/g, '\n');
  const tasks = role.split(/^(?=- name: )/m);
  const at = (name: string) => tasks.findIndex((task) => task.startsWith(`- name: ${name}\n`));
  const prune = tasks[at('Keep the output of the newest 5 deploys')] ?? '';
  const script = (/^ {6}- \|\n((?: {8}.*\n)+)/m.exec(prune)?.[1] ?? '').replace(/^ {8}/gm, '');

  const sha = (n: number) => n.toString(16).padStart(40, '0');
  /** Deploy output number n, written n minutes after the first one. */
  function write(n: number) {
    const file = join(root, `${sha(n)}.log`);
    writeFileSync(file, `exit code 0\n`, { mode: 0o600 });
    const time = Date.UTC(2026, 11, 20, 10, n) / 1000;
    utimesSync(file, time, time);
  }
  const keepNewest = (current: number, folder = root) =>
    spawnSync('sh', ['-c', script, 'keep-newest-deploy-logs', folder, `${sha(current)}.log`], {
      encoding: 'utf8',
    });
  const names = (...list: number[]) => list.map((n) => `${sha(n)}.log`).sort();

  it('PLT-005 AC4: of 8 deploy outputs only the newest 5 stay', () => {
    for (let n = 1; n <= 8; n += 1) write(n);
    const result = keepNewest(8);
    expect(result.stderr).toBe('');
    expect(readdirSync(root).sort()).toEqual(names(4, 5, 6, 7, 8));
    expect(result.stdout.trim().split('\n')).toHaveLength(3);
  });

  it('PLT-005 AC4: with 5 or fewer nothing is deleted or reported as changed', () => {
    for (let n = 1; n <= 5; n += 1) write(n);
    expect(keepNewest(5).stdout).toBe('');
    expect(readdirSync(root).sort()).toEqual(names(1, 2, 3, 4, 5));
  });

  it('PLT-005 AC4: a commit deployed again counts as the newest, also when its output did not change', () => {
    for (let n = 1; n <= 6; n += 1) write(n);
    keepNewest(1);
    expect(readdirSync(root).sort()).toEqual(names(1, 3, 4, 5, 6));
  });

  it('PLT-005 AC4: without the folder nothing is deleted anywhere', () => {
    write(1);
    expect(keepNewest(1, join(root, 'missing')).status).not.toBe(0);
    expect(readdirSync(root)).toEqual(names(1));
  });

  it('PLT-005 AC4: the role limits the folder after it writes the output, before a failed deploy stops it', () => {
    const written = at('Write the deploy.sh output to a private file on the VM');
    const limited = at('Keep the output of the newest 5 deploys');
    const stopped = at("Stop without the script's output when the deploy failed (public log)");
    expect(written).toBeGreaterThan(-1);
    expect(limited).toBeGreaterThan(written);
    expect(stopped).toBeGreaterThan(limited);
    expect(prune).toContain('- "{{ app_root }}/deploy-logs"\n      - "{{ release_sha }}.log"\n');
    expect(prune).toContain('failed_when: false');
  });
});

describe.skipIf(process.platform === 'win32')('backup.log (PLT-005 item 4, #1583)', () => {
  const log = () => join(root, 'backup.log');
  const older = () => join(root, 'backup.log.1');
  const LINE = 'backup: ok: made-up line\n';
  // The one line of compose/backup.crontab, without its five time fields, in a made-up folder.
  const command = () =>
    readFileSync(resolve(REPO_ROOT, 'compose/backup.crontab'), 'utf8')
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith('#'))[0]
      .replace(/^(\S+ ){5}/, '')
      .replaceAll('/srv/tournaments', root);
  const run = () => spawnSync('sh', ['-c', command()], { encoding: 'utf8' });

  beforeEach(() => {
    const backup = join(root, 'repo/compose/cluster/backup');
    mkdirSync(backup, { recursive: true });
    copyFileSync(resolve(REPO_ROOT, 'compose/backup.sh'), join(root, 'repo/compose/backup.sh'));
    writeFileSync(
      join(backup, 'backup-cluster.sh'),
      `echo "$*" >'${root}/arguments'\nprintf '${LINE.trim()}\\n' >&2\nexit 2\n`,
    );
  });

  it('PLT-005 AC4: a backup.log far over 1 MB becomes 2 files of at most 1 MB, with the newest lines kept', () => {
    writeFileSync(log(), 'an old line of the log\n'.repeat(150_000) + 'the last line before\n');
    expect(statSync(log()).size).toBeGreaterThan(3 * MB);
    run();
    expect(readdirSync(root).filter((name) => name.startsWith('backup.log')).sort()).toEqual([
      'backup.log',
      'backup.log.1',
    ]);
    expect(statSync(older()).size).toBeLessThanOrEqual(MB);
    expect(readFileSync(older(), 'utf8').endsWith('the last line before\n')).toBe(true);
    // cron holds the log open: this run's line is at its start, not after a hole of 3 MB
    expect(readFileSync(log(), 'utf8')).toBe(LINE);
  });

  it('PLT-005 AC4: run after run there are never more than 2 files of 1 MB', () => {
    for (let round = 0; round < 4; round += 1) {
      writeFileSync(log(), `round ${round}\n`.repeat(120_000));
      run();
      run();
      expect(readdirSync(root).filter((name) => name.startsWith('backup.log'))).toHaveLength(2);
      expect(statSync(older()).size).toBeLessThanOrEqual(MB);
      expect(readFileSync(older(), 'utf8')).toContain(`round ${round}\n`);
      expect(readFileSync(log(), 'utf8')).toBe(LINE + LINE);
    }
  });

  it('PLT-005 AC4: a small backup.log is only added to, and a missing one is made', () => {
    run();
    run();
    expect(readFileSync(log(), 'utf8')).toBe(LINE + LINE);
    expect(existsSync(older())).toBe(false);
  });

  it('PLT-005 AC4: a log that cannot be made smaller stops no backup, and loses no line', () => {
    mkdirSync(older());
    const before = 'x'.repeat(MB);
    writeFileSync(log(), before);
    expect(run().status).toBe(2);
    expect(readFileSync(log(), 'utf8')).toBe(before + LINE);
    expect(readFileSync(join(root, 'arguments'), 'utf8').trim()).toBe(
      `production --env-file ${root}/.env`,
    );
  });
});
