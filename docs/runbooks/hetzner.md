# Runbook: production on one Hetzner VM (disaster fallback)

For the owner. Serves #1629. Requirements: PLT-008 items 2, 3 and 5 and PLT-007 (`docs/specs/platform.md`).

Use this page when the production cluster ([cluster.md](cluster.md)) cannot run. Production then runs as the
single-node stack `compose/production.yml` (the app, Postgres with a named volume, the one-off `migrate` container,
two `cloudflared` replicas) on **one VM at Hetzner Cloud in an EU location**. Ansible prepares the VM, deploys it and
turns the backups on. It never touches Hetzner's console, Cloudflare or the bucket's settings: those are your steps.

**What was tried (25 December 2026).** `ansible-lint` and `--syntax-check` of every playbook. The new firewall and SSH
tasks (`roles/vm_setup/tasks/public_vm.yml`) ran against a throwaway Ubuntu 24.04 container with systemd and SSH, over
SSH with a key, twice (the second run `changed=0`). After the first run, logging in with a key worked, a password
login was refused, a port other than SSH was dropped, the VM's own outbound connections worked, and so did Docker
containers on the VM (container to container, outbound, DNS). After a reboot the rules were back and the key still
worked. `backups.yml` ran against the same container with a stand-in `backup.sh`: a failed upload stops the playbook
and installs no line, a good one replaces the old `*/15` line with the `*/5` one and keeps the other lines, and a
second run adds nothing. **Nothing on this page has run on a Hetzner VM**: every step is *not tried yet*.

Every dump and `.env` holds personal data or secrets. Never paste one, or a deploy's output, into an issue or a chat.

## Placeholders

| Placeholder | What it is |
|---|---|
| `<vm-address>` | the VM's public IPv4 address, from the Hetzner console |
| `<your-ip>` | the public address you connect from |
| `<key-file>` | your SSH private key for this VM, on your machine (never in the repository) |
| `<production-host>` | the public host name of production (the tunnel's hostname) |
| `<full-sha>` | a full 40-character commit SHA on `main` whose `main` run succeeded |
| `<age-key-file>` | your **new** age private key file (step 1) |

Commands run from Ubuntu in WSL, in `compose/ansible` of your WSL clone, with the pinned Ansible
([server-setup.md, 2.0](server-setup.md#20-the-ansible-route-from-wsl-normal-way)).

## 1. A new age key pair, kept twice

*Not tried yet.* On your machine:

```sh
age-keygen -o <age-key-file>
```

It prints `Public key: age1...`: you give that line to `init-env.sh` in step 5. Then, **before anything else**, put
the file into your password manager and onto a second place you keep offline (a USB stick, or a printout). Without
the private key no dump can ever be read: that is how the cluster's dumps were lost.

## 2. The server, in the Hetzner console

*Not tried yet.*

1. **SSH key.** On your machine: `ssh-keygen -t ed25519 -f <key-file>`. In the console, Security, SSH keys, add the
   `.pub` half.
2. **Firewall** (Hetzner's, in front of the VM): inbound **TCP 22 from `<your-ip>`** only, nothing else. Outbound:
   leave open (the tunnel connects out on port 7844, the images come from GHCR).
3. **Server:** a location in the EU (Falkenstein, Nuremberg or Helsinki), image **Ubuntu 24.04**, type **CPX31**
   (4 vCPU, 8 GB) or larger, your SSH key, the firewall above, IPv4 on. No password, no volume needed.
4. First login, to accept the host key. Compare the fingerprint with the one the console shows before you say yes:

   ```sh
   ssh -i <key-file> root@<vm-address> true
   ```

## 3. The inventory

*Not tried yet.* Outside the repository:

```sh
cp inventory.example.yml ~/.config/tournaments/inventory.hetzner.yml
```

Keep only the `vm-production` host (delete `vm-staging`) and fill in `<vm-address>`, `<key-file>`, the GitHub owner
and the image name. Leave `host_firewall: true` and `ssh_password_login: false`. Hetzner logs you in as `root`, so
the playbooks need no `--ask-become-pass`.

## 4. Prepare the VM

*Not tried yet.*

```sh
ap() { ~/.venvs/tournaments-ansible/bin/ansible-playbook -i ~/.config/tournaments/inventory.hetzner.yml "$@"; }
ap setup.yml
```

It installs Docker and the Compose plugin, `age`, `rclone` and `cron`, the log limits, the clock and the automatic
security updates, creates the `deploy` user and clones the repository to `/srv/tournaments/repo`. Then it turns SSH
passwords off and applies the host firewall (`tournaments-host-firewall.service`: from outside only SSH and ICMP).

You should see `PLAY RECAP` with `failed=0`. Run it again: `changed=0`. Then check that you still get in:

```sh
ssh -i <key-file> root@<vm-address> 'systemctl is-active tournaments-host-firewall.service docker'
```

You see `active` twice.

| What you see | What to do |
|---|---|
| `ssh_password_login is false, but the inventory names no ansible_ssh_private_key_file` | Set `ansible_ssh_private_key_file` in the inventory. Nothing was changed. |
| `This playbook supports Ubuntu 22.04, 24.04 and 26.04 LTS` | Rebuild the server with Ubuntu 24.04. |
| SSH hangs after the run | The firewall port differs from the SSH port: you changed `host_firewall_ssh_port` or SSH's port. Use the Hetzner console's web terminal: `systemctl stop tournaments-host-firewall.service`, then fix the inventory and run again. |

## 5. The tunnel and the `.env`

*Not tried yet.*

1. **Cloudflare**, Zero Trust, Networks, Tunnels: the production tunnel. If the old cluster's connectors still show,
   they are gone for good; leave them. Its published route for `<production-host>` must have the service
   **`http://app:3000`** (the cluster used `http://localhost:3000`). Copy the tunnel token (Configure). A new tunnel
   works the same way ([server-setup.md, step 3](server-setup.md#step-3-create-the-tunnels-and-dns-records-82)).
2. **The backup token**: R2, Manage API tokens, a new token with *Object Read & Write* on the backup bucket only.
3. **The `.env`**, as the deploy user, on the VM:

   ```sh
   ssh -t -i <key-file> root@<vm-address> sudo -u deploy sh /srv/tournaments/repo/compose/init-env.sh
   ```

   Answer `production`, `https://<production-host>`, the tunnel token, and the backup questions (the endpoint
   `https://<account-id>.eu.r2.cloudflarestorage.com`, the bucket, the token from 2 and the `age1...` line from
   step 1). It writes `/srv/tournaments/.env` and `/srv/tournaments/backup_rclone.conf`, both mode 600. The rest of
   the questions are as in [server-setup.md, step 7](server-setup.md#step-7-create-the-env-on-each-vm-204).

## 6. Deploy

*Not tried yet.* The newest SHA on `main` with a successful `main` run (its images are in GHCR):

```sh
gh api "repos/<github-owner>/tournaments/actions/workflows/main.yml/runs?branch=main&status=success&per_page=1" \
  --jq '.workflow_runs[0].head_sha'
git -C ~/src/tournaments fetch origin && git -C ~/src/tournaments pull --ff-only
ap deploy.yml -e release_sha=<full-sha>
```

You should see `Deployed production with tag <full-sha>. /health answered 200 inside the VM.` and `failed=0`. The
first deploy starts with an empty database: the migrations create it, and the app creates the two admin accounts of
the `.env` ([deploy-and-rollback.md, 2.4](deploy-and-rollback.md#24-the-two-admin-accounts-251-adm-001-item-3)).

From outside: `curl -s -o /dev/null -w '%{http_code}\n' https://<production-host>/health` prints `200`, and the tunnel
shows **Healthy** with two connectors. Sign in at `https://<production-host>/admin/sign-in`.

Later deploys: the same command with another SHA. The way back is
`ap rollback.yml -e release_sha=<last-good-full-sha>`; it never restores the database
([deploy-and-rollback.md, section 5](deploy-and-rollback.md#5-roll-back)).

## 7. Turn the backups on, then prove you can read one

*Not tried yet.*

```sh
ap backups.yml
```

It checks the `.env` and `backup_rclone.conf`, runs one backup and stops unless it was uploaded, then installs the
5-minute line. You should see `backup: ok: production-<stamp>.dump (...), uploaded encrypted as
production/<date>/<time>.dump.age` and `failed=0`. A failure shows the reason: the table in
[backup-and-monitoring.md, 2.4](backup-and-monitoring.md#2-connect-a-single-node-vm-to-the-bucket-and-try-one-run).

**Then, the same day, decrypt that dump on your machine** ([backup-and-monitoring.md,
step 6](backup-and-monitoring.md#6-test-a-restore-252-plt-007-item-2)), with `<age-key-file>`:

```sh
age -d -i <age-key-file> -o /dev/null <downloaded>.dump.age && echo "the key reads the backups"
```

Only `the key reads the backups` means the backups are any use. Do this again whenever the key or the `.env` changes.
Then set up the backup alert ([backup-and-monitoring.md, 5.1](backup-and-monitoring.md#51-the-backup-alert-plt-007-item-3)).

## 8. Restore

From a dump of this VM: [cluster.md, section 10](cluster.md#10-the-single-node-fallback-composeproductionyml),
"Restore" (`compose/restore.sh production <file>`), after decrypting it on your machine.
