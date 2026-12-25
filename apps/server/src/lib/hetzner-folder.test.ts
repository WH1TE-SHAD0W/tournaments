import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// compose/hetzner/: production on one Hetzner VM (PLT-018). The playbooks run against a VM only from the owner's
// machine; these tests check the folder's files and the script's refusals, which need no VM.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const HETZNER = resolve(REPO_ROOT, 'compose/hetzner');
const read = (path: string) => readFileSync(resolve(HETZNER, path), 'utf8');

function script(args: string[], env: Record<string, string> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'hetzner-'));
  return spawnSync('sh', [resolve(HETZNER, 'scripts/hetzner.sh'), ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', HOME: home, ...env },
  });
}

describe('compose/hetzner (PLT-018)', () => {
  it('PLT-018 AC1: one folder holds the playbooks for every step and reuses the shared roles', () => {
    for (const playbook of [
      'setup.yml',
      'deploy.yml',
      'rollback.yml',
      'backups.yml',
      'status.yml',
    ]) {
      expect(read(playbook)).toContain('hosts: tournaments_hetzner');
    }
    expect(read('ansible.cfg')).toMatch(/^roles_path = roles:\.\.\/ansible\/roles$/m);
    expect(read('setup.yml')).toMatch(/roles:\s+- vm_setup\s+- hetzner_host/);
    expect(read('group_vars/tournaments_hetzner.yml')).toMatch(/^stack: production$/m);
    expect(read('inventory.example.yml')).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
  });

  it('PLT-018 AC2: the host firewall drops all inbound but loopback, replies, ICMP, DHCP replies and SSH; SSH takes keys only', () => {
    const nft = read('roles/hetzner_host/templates/tournaments-host.nft.j2');
    expect(nft).toContain('type filter hook input priority -10; policy drop;');
    const accepts = nft
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.endsWith(' accept'));
    expect(accepts).toEqual([
      'iif "lo" accept',
      'ct state established,related accept',
      'meta l4proto { icmp, ipv6-icmp } accept',
      'udp sport 67 udp dport 68 accept',
      'udp sport 547 udp dport 546 accept',
      'tcp dport {{ hetzner_host_ssh_port | int }} accept',
    ]);
    expect(read('roles/hetzner_host/templates/tournaments-host-firewall.service.j2')).toMatch(
      /^Before=network-pre\.target docker\.service$/m,
    );
    const tasks = read('roles/hetzner_host/tasks/main.yml');
    expect(tasks).toContain('PasswordAuthentication no');
    expect(tasks).toContain('KbdInteractiveAuthentication no');
    expect(tasks).toContain('validate: /usr/sbin/sshd -t -f %s');
    // The key check comes before the first change.
    expect(tasks.indexOf('ansible_ssh_private_key_file is defined')).toBeLessThan(
      tasks.indexOf('ansible.builtin.copy'),
    );
  });

  it('PLT-018 AC3: deploy and rollback take only a full 40-character SHA', () => {
    for (const [args, message] of [
      [['deploy'], 'needs a full commit SHA'],
      [['deploy', 'abc123'], "a full 40-character commit SHA is needed, not 'abc123'"],
      [['rollback', 'latest'], "a full 40-character commit SHA is needed, not 'latest'"],
    ] as const) {
      const run = script([...args], { INVENTORY: '/nonexistent' });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain(message);
    }
    expect(read('deploy.yml')).toContain('release_mode: deploy');
    expect(read('rollback.yml')).toContain('release_mode: rollback');
  });

  it('PLT-018 AC1: the script stops before Ansible without an inventory, and lists its steps', () => {
    const missing = script(['status'], { INVENTORY: '/nonexistent' });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('no inventory at /nonexistent');
    const usage = script([]);
    expect(usage.status).toBe(1);
    for (const step of ['setup', 'env', 'deploy', 'rollback', 'backups', 'status', 'latest']) {
      expect(usage.stderr).toContain(`hetzner.sh ${step}`);
    }
  });

  it('PLT-018 AC4: the cron line is installed only after one backup run uploaded its dump', () => {
    const backups = read('backups.yml');
    const run = backups.indexOf('backup.sh');
    const uploaded = backups.indexOf('uploaded encrypted as');
    const crontab = backups.indexOf('| crontab -');
    expect(run).toBeGreaterThan(-1);
    expect(uploaded).toBeGreaterThan(run);
    expect(crontab).toBeGreaterThan(uploaded);
  });
});
