# Runbook: production on one Hetzner VM (disaster fallback)

For the owner. Serves #1629. Requirements: PLT-018 and PLT-007 (`docs/specs/platform.md`).

Use this page when the production cluster ([cluster.md](cluster.md)) cannot run. Production then runs as the
single-node stack `compose/production.yml` (the app, Postgres with a named volume, the one-off `migrate` container,
two `cloudflared` replicas) on **one VM at Hetzner Cloud in an EU location**. Everything is done from the folder
`compose/hetzner/`: its Ansible playbooks prepare the VM, deploy it and turn the backups on, and one script,
`compose/hetzner/scripts/hetzner.sh`, runs each step. Ansible It never touches Hetzner's console, Cloudflare or the bucket's settings: those are your steps.

**What was tried (25 December 2026).** `ansible-lint` and `--syntax-check` of every playbook. The new firewall and SSH
tasks (role `hetzner_host`) ran against a throwaway Ubuntu 24.04 container with systemd and SSH, over
SSH with a key, twice (the second run `changed=0`). After the first run, logging in with a key worked, a password
login was refused, a port other than SSH was dropped, the VM's own outbound connections worked, and so did Docker
containers on the VM (container to container, outbound, DNS). After a reboot the rules were back and the key still
worked. `hetzner.sh backups` and `hetzner.sh status` ran against the same container with a stand-in `backup.sh`: a failed upload stops the playbook
and installs no line, a good one replaces the old `*/15` line with the `*/5` one and keeps the other lines, and a
second run adds nothing; the script refuses a short SHA and a missing inventory, and `hetzner.sh latest` printed the
same SHA as GitHub's newest green `main` run. The shared `vm_setup` role (Docker, the deploy user, the clone) runs as
on staging but was not run here. **Nothing on this page has run on a Hetzner VM**: every step is *not tried yet*.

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

Commands run from Ubuntu in WSL, at the top of your WSL clone (not under `/mnt/c`), with the pinned Ansible in
`~/.venvs/tournaments-ansible` ([server-setup.md, 2.0](server-setup.md#20-the-ansible-route-from-wsl-normal-way)).
The script's commands:

```sh
h() { sh compose/hetzner/scripts/hetzner.sh "$@"; }
h setup | h env | h deploy <full-sha|latest> | h rollback <full-sha> | h backups | h status | h latest
```

**Or run it all on the VM itself** (no WSL needed), logged in as `root` with your key:

```sh
apt-get update && apt-get install -y git python3-venv
git clone https://github.com/<github-owner>/tournaments.git /root/tournaments && cd /root/tournaments
python3 -m venv ~/.venvs/tournaments-ansible
~/.venvs/tournaments-ansible/bin/pip install -r compose/ansible/requirements.txt
```

In step 3 use the inventory example's commented local host (`ansible_connection: local`, no address or key file).
`h setup` then checks that `/root/.ssh/authorized_keys` holds a key before it turns passwords off, and `h env` runs
`init-env.sh` directly. This clone in `/root` only runs Ansible; the stack runs from `/srv/tournaments/repo`.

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
mkdir -p ~/.config/tournaments
cp compose/hetzner/inventory.example.yml ~/.config/tournaments/inventory.hetzner.yml
```

Fill in `<vm-address>`, `<key-file>`, the GitHub owner and the image name. Hetzner logs you in as `root`, so nothing
asks for a become password. Another path: `INVENTORY=<path> h ...`.

## 4. Prepare the VM

*Not tried yet.*

```sh
h setup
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
| `The inventory names no ansible_ssh_private_key_file` | Set `ansible_ssh_private_key_file` in the inventory. Nothing was changed. |
| `This playbook supports Ubuntu 22.04, 24.04 and 26.04 LTS` | Rebuild the server with Ubuntu 24.04. |
| SSH hangs after the run | The firewall port differs from the SSH port: you changed `hetzner_host_ssh_port` or SSH's port. Use the Hetzner console's web terminal: `systemctl stop tournaments-host-firewall.service`, then fix the inventory and run again. |

## 5. The tunnel and the `.env`

*Not tried yet.*

1. **Cloudflare**, Zero Trust, Networks, Tunnels: the production tunnel. If the old cluster's connectors still show,
   they are gone for good; leave them. Its published route for `<production-host>` must have the service
   **`http://app:3000`** (the cluster used `http://localhost:3000`). Copy the tunnel token (Configure). A new tunnel
   works the same way ([server-setup.md, step 3](server-setup.md#step-3-create-the-tunnels-and-dns-records-82)).
2. **The backup token**: R2, Manage API tokens, a new token with *Object Read & Write* on the backup bucket only.
3. **The `.env`**, as the deploy user, on the VM:

   ```sh
   h env
   ```

   It opens SSH to the VM and runs `compose/init-env.sh` there as `deploy`; the answers never leave the VM.

   Answer `production`, `https://<production-host>`, the tunnel token, and the backup questions (the endpoint
   `https://<account-id>.eu.r2.cloudflarestorage.com`, the bucket, the token from 2 and the `age1...` line from
   step 1). It writes `/srv/tournaments/.env` and `/srv/tournaments/backup_rclone.conf`, both mode 600. The rest of
   the questions are as in [server-setup.md, step 7](server-setup.md#step-7-create-the-env-on-each-vm-204).

## 6. Deploy

*Not tried yet.* `latest` is the newest SHA on `main` whose `main` run succeeded (its images are in GHCR); `h latest`
only prints it.

```sh
git pull --ff-only
h deploy latest
```

You should see `Deployed production with tag <full-sha>. /health answered 200 inside the VM.` and `failed=0`. The
first deploy starts with an empty database: the migrations create it, and the app creates the two admin accounts of
the `.env` ([deploy-and-rollback.md, 2.4](deploy-and-rollback.md#24-the-two-admin-accounts-251-adm-001-item-3)).

From outside: `curl -s -o /dev/null -w '%{http_code}\n' https://<production-host>/health` prints `200`, and the tunnel
shows **Healthy** with two connectors. Sign in at `https://<production-host>/admin/sign-in`.

`h status` shows the deployed commit, the containers, the firewall and the backup line. Later deploys: `h deploy
latest` or `h deploy <full-sha>`. The way back is `h rollback <last-good-full-sha>`; it never restores the database
([deploy-and-rollback.md, section 5](deploy-and-rollback.md#5-roll-back)).

## 7. Turn the backups on, then prove you can read one

*Not tried yet.*

```sh
h backups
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
