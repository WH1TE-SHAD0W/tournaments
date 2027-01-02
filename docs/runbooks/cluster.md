# Runbook: the production cluster

For the owner. Serves #1358 (with #1351, #1352, #1354, #1355, #1356). Requirements: PLT-015, PLT-016, PLT-007 and
PLT-008 (`docs/specs/platform.md`), PRV-006 item 2 (`docs/specs/privacy.md`). Why the cluster exists: ADR
[0027](../adr/0027-production-runs-as-a-three-node-patroni-cluster.md).

Production runs on **three VMs** (`pg1`, `pg2`, `pg3`), all from `compose/cluster/cluster.yml`. Each VM runs Postgres
under Patroni, an etcd member, HAProxy, the app, and `cloudflared` with the one production tunnel token, using host
networking. The three VMs communicate directly over their private LAN IPv4 addresses (no Tailscale in this initial
setup; see [PLT-015 item 5](../specs/platform.md) and the 2026-12-21 amendment of ADR
[0027](../adr/0027-production-runs-as-a-three-node-patroni-cluster.md)). A host `nftables` allowlist
(`tournaments-cluster-firewall.service`) permits TCP `5432`, `2379`, `2380` and `8008` only from loopback and the three
cluster `/32` addresses and keeps `3000` (app) and `5000` (HAProxy) loopback-only. Patroni keeps exactly one leader;
the app on each VM reaches it only through HAProxy on `127.0.0.1:5000`. A watchdog on each VM (systemd) takes the VM
out of the tunnel while its app is unhealthy. Every 5 minutes one standby dumps the database, encrypts it on the VM
and uploads it to the private EU bucket. **Staging stays one VM** (`compose/staging.yml`,
[server-setup.md](server-setup.md)). The single-node `compose/production.yml` is the fallback (section 10).

Ansible does everything on the VMs. It never touches Cloudflare, the bucket's settings or XOA: those are the owner
steps of section 2.

**What was tried.** Written from `main` on 21 December 2026, from the merged files: `compose/cluster/**`,
`compose/ansible/cluster*.yml`, `compose/ansible/inventory.cluster.example.yml` and the roles `cluster_preflight`,
`cluster_node`, `cluster_start`. The playbooks were checked by CI with `--syntax-check` and `ansible-lint` only. The
restore commands of section 7 were run against a local Postgres 16 (not in Docker). On 22 December the import of 7.3
(`cluster-import.yml`) was run against a throwaway local Postgres 16 container with a made-up dump. **Nothing on this page was run on
a VM, Cloudflare, the bucket or GHCR.** Every step is *not tried yet*.

Every dump holds personal data, minors' included. Never paste a dump, `prod.env`, `backup_rclone.conf`, a LAN
address or a log line with a name into an issue, a chat or a monitoring service.

## Placeholders
The placeholders of [server-setup.md](server-setup.md#placeholders) apply. This page adds:

| Placeholder | Meaning |
|---|---|
| `<inventory>` | Your copy of `compose/ansible/inventory.cluster.example.yml`, outside the repository, for example `~/.config/tournaments/inventory.cluster.yml`. |
| `<prod.env>` | The file `init-prod-env.sh` writes, outside the repository, for example `~/.config/tournaments/prod.env`. `backup_rclone.conf` is written next to it. |
| `<node>` | `pg1`, `pg2` or `pg3`: the node's name in the inventory, in etcd and in Patroni. |
| `<full-sha>` | A full 40-character lowercase commit SHA on `main` whose images are in GHCR. |
| `<production-host>` | The production public host name (`APP_ORIGIN` without `https://`). |
| `<bucket>` | The private EU bucket's name. |
| `<stamp>` | A dump's UTC time in file names: `yyyymmddTHHMMSSZ`, for example `20261229T101500Z`. |
| `<offline-key>` | The file with the age **private** key, kept offline (a USB stick, a password manager), never on a VM. |
| `<vm-address>` | A VM's address for SSH, in the inventory and `<nodes-file>` only. |
| `<nodes-file>` | The nodes for `compose/logs.sh` (5.7), outside the repository, for example `~/.config/tournaments/nodes`. |

## Your machine
Ansible runs on your own machine (WSL or Linux), from the `compose/ansible` folder of a clone on the WSL file system
(`ansible.cfg` is ignored in a world-writable folder such as `/mnt/c`). Install it once as in
[server-setup.md, step 2](server-setup.md#step-2-prepare-the-two-vms-71):

```bash
python3 -m venv ~/.venvs/tournaments-ansible
~/.venvs/tournaments-ansible/bin/pip install -r ~/src/tournaments/compose/ansible/requirements.txt
cd ~/src/tournaments/compose/ansible
alias ap=~/.venvs/tournaments-ansible/bin/ansible-playbook
```

Every command below runs from that folder. `--ask-become-pass` asks for the sudo password of the SSH user.

On a VM, log in as the SSH user of the inventory (`ssh <ssh-user>@<vm-address>`); it has sudo. The stack belongs to
the `deploy` user that Ansible created (in the `docker` group, files in `/srv/tournaments`). The stack's Compose
commands use the same files and project as the playbooks (`cluster_compose` in
`compose/ansible/group_vars/tournaments_cluster.yml`). Define these helpers in the VM shell:

```bash
dcc() { sudo -u deploy env -u COMPOSE_PROJECT_NAME -u COMPOSE_FILE -u COMPOSE_PROFILES -u COMPOSE_ENV_FILES docker compose -p tournaments-cluster --env-file /srv/tournaments/.env -f /srv/tournaments/repo/compose/cluster/cluster.yml "$@"; }
pctl() { sudo docker exec tournaments_cluster_patroni patronictl -c /etc/patroni/patroni.yml "$@"; }
```

Blocks that read or write files in `/srv/tournaments` say so: run them in a shell as that user, `sudo -iu deploy`
(Docker works there without `sudo`).

The containers have fixed names: `tournaments_cluster_<service>` (`etcd`, `patroni`, `haproxy`, `app`,
`cloudflared`; `migrate` runs and is removed). Patroni's command line needs its configuration (`pctl` above):

```bash
pctl list
```

You see a table with `pg1`, `pg2` and `pg3`: one `Leader` (`running`), one `Sync Standby` and one `Replica`
(`streaming`), and the `Lag in MB` of each standby.

---

## 1. Order
```
22 Dec   2. The owner steps (VMs, direct LAN check, Cloudflare, bucket, age key, GHCR)
         3. prod.env and the inventory
         4. One cluster.yml run                 -> "cluster ready: ... 3/3 serving"
23-24 Dec  failover drill on the production cluster, before any real data (rehearsals.md, section 7)
         go: the cluster is production; no-go: section 10 (single node)
         make the production database empty again (rehearsals.md, 7.8)
27 Dec   freeze: deploy the freeze SHA with cluster-deploy.yml (section 5)
29 Dec   event-day rules (section 11)
```

## 2. The owner steps, before the first run
*Not tried yet.* Ansible cannot do these. Do each once, and tick it.

### 2.1 Three VMs, each on a different physical host (PLT-015 item 1)
- [ ] In XOA, create three Ubuntu 24.04 VMs (2 vCPU, 4 GB RAM, 40 GB disk each is plenty), each with SSH for the
      user you put in the inventory, and sudo for that user.
- [ ] Each VM **runs on a different physical host**. In XOA, note the host each VM runs on; write it in the
      inventory as `xoa_host` (section 3.2). The playbook refuses two nodes with the same `xoa_host`, but it cannot see
      XOA: you confirm it. Check also that nothing (HA restart, load balancing, a migration) can later move two of them
      onto one host; pin them if XOA allows it.
- [ ] **Until you have confirmed the placement, one host failure can take out two nodes**, and the cluster then has
      no quorum (section 9). Keep the single-node fallback ready (section 10) until it is confirmed. The go/no-go of
      the drill checks it (rehearsals.md, 7.8).

### 2.2 Direct LAN networking (replaces Tailscale for this stage)
Tailscale was dropped on 2026-12-21 (ADR 0027 amendment) to keep the initial setup simple and avoid DERP relay
latency/dependencies:
- Confirm all three VMs can reach each other's LAN IPv4 addresses directly on TCP `5432`, `2379`, `2380` and `8008`.
- Ansible writes and enables `tournaments-cluster-firewall.service` (`/etc/tournaments-cluster.nft`) before starting
  any cluster service: TCP `5432`, `2379`, `2380` and `8008` are accepted only from loopback and the three cluster `/32`
  addresses; `3000` (app) and `5000` (HAProxy) are loopback-only.
- **Accepted risk for this stage:** `etcd` and Patroni's REST API run plain HTTP on the LAN, guarded solely by the host
  `nftables` allowlist and Patroni's IP allowlist/basic auth. Re-introducing Tailscale or mTLS is deferred to a later
  hardening pass.
- On **Ubuntu 26.04**, `sudo-rs` can cause Ansible's `--ask-become-pass` to time out waiting for the prompt: set
  `ansible_become_exe: sudo.ws` in the inventory (or pass `-e ansible_become_exe=sudo.ws`). Also verify `df -h /var/lib`
  shows at least 10 GB free (some Quick Instance templates leave most of the disk unallocated in `xvda3` / LVM).

### 2.3 Cloudflare: one tunnel, one public hostname
- [ ] One tunnel for production (Zero Trust, **Networks**, **Tunnels**), separate from staging's. Copy its token:
      `init-prod-env.sh` asks for it. The same token runs on all three VMs: each `cloudflared` is a connector of the
      same tunnel.
- [ ] One public hostname, `<production-host>`, with the service **`http://localhost:3000`**. Not `app:3000` as on
      staging: on the cluster `cloudflared` shares the app's network namespace.
- [ ] The edge rules of [server-setup.md](server-setup.md) (rate limits, Turnstile) for `<production-host>`.

### 2.4 The backup bucket (PLT-007, PRV-006 item 2)
- [ ] A **private** R2 bucket with **EU jurisdiction** (R2, **Create bucket**, location **Specify jurisdiction**,
      **European Union**). Public access stays off.
- [ ] A lifecycle rule on it that deletes objects **7 days** after upload (bucket **Settings**, **Object lifecycle
      rules**). The script never deletes anything in the bucket.
- [ ] An R2 API token: **Object Read & Write**, applied to **that one bucket only** (R2, **Manage API tokens**,
      **Create API token**). R2 offers no write-only token; the script only uploads with it. Note the access key id,
      the secret and the EU endpoint `https://<account>.eu.r2.cloudflarestorage.com`: `init-prod-env.sh` asks for
      them and writes them to `backup_rclone.conf`, never to `prod.env`.

### 2.5 The age key pair
The VMs encrypt every dump to your public key; only the private key can read it, and it never goes on a VM.

```bash
age-keygen -o <offline-key>
```

It prints `Public key: age1...`. That public key is what `init-prod-env.sh` asks for. Keep `<offline-key>` offline
and make a second copy: **without it no bucket dump can ever be read.**

### 2.6 GHCR: the Patroni image is public
The main pipeline pushes `ghcr.io/<github-owner>/tournaments-patroni:<full-sha>` next to the app image. The VMs pull
without logging in, so the package must be public, like the app's.

- [ ] On GitHub, **Packages**, `tournaments-patroni`, **Package settings**: visibility **Public**.
- [ ] Check from a machine that is not logged in to GHCR:

  ```bash
  docker manifest inspect ghcr.io/<github-owner>/tournaments-patroni:<full-sha> > /dev/null && echo public
  ```

  You see `public`. `unauthorized` or `denied` means the package is still private.

## 3. prod.env and the inventory
*Not tried yet.*

### 3.1 prod.env
On your machine, outside the repository:

```bash
mkdir -p -m 700 ~/.config/tournaments
sh ~/src/tournaments/compose/cluster/init-prod-env.sh ~/.config/tournaments/prod.env
```

It generates every database password and app secret itself and asks only for what you alone know: the public
address (`https://<production-host>`), the tunnel token, Turnstile, Sentry,
SMTP, the two admin accounts, the bucket's endpoint, name and token, and the age public key. Secrets are typed
without echo. It ends with `Written: .../prod.env and .../backup_rclone.conf (mode 600), for the production cluster`.

- It **never overwrites**: if `prod.env` or `backup_rclone.conf` exists it stops and changes nothing. A new
  `prod.env` does not work with an existing cluster: the database passwords are fixed when the cluster is created.
- It refuses a folder inside a git work tree.
- Keep a copy of both files in your password manager. Nothing else holds the secrets.
- Do not add `NODE_NAME`, `IMAGE_TAG`, `BACKUP_NODE_ORDER` or the other per-node lines: Ansible writes them into each
  node's `/srv/tournaments/.env` (`compose/cluster/node.env.example`) and refuses a `prod.env` that sets them.

### 3.2 The inventory
```bash
cp ~/src/tournaments/compose/ansible/inventory.cluster.example.yml ~/.config/tournaments/inventory.cluster.yml
```

Replace every `<placeholder>`: the SSH user and key, the repository URL and `app_image` (it must equal `APP_IMAGE` in
`prod.env`), and for each of `pg1`, `pg2`, `pg3` its `ansible_host` and `xoa_host`. Keep the names `pg1`, `pg2`, `pg3`
and their order: the order is the backups' order (the first streaming standby in it uploads each dump). `pg1` creates
the database, so it may never have `nofailover: true`.

## 4. Create the cluster (PLT-015 item 8)
*Not tried yet.* One run, from empty VMs:

```bash
ap -i <inventory> cluster.yml -e env_file=<prod.env> --ask-become-pass
```

Without `-e image_tag=<full-sha>` it deploys the head of `main`. In order it: checks everything before any VM changes
(`cluster_preflight`), prepares the VMs (Docker, the deploy user, clock, updates, clone), installs `age`, `rclone` and
`nftables`, enables the host `nftables` allowlist (`tournaments-cluster-firewall.service`), writes each node's `.env`
(including `NODE_IP`, `PG1_IP`, `PG2_IP`, `PG3_IP` from the inventory) and `backup_rclone.conf` (mode 600), installs the
backup and watchdog units, pulls the images, then starts etcd, Patroni on `pg1` first and then on the others, HAProxy,
the migrations (once), the apps, `cloudflared`, the watchdog and the backup timer. It ends with:

```
cluster ready: leader pg1, sync pg2, async pg3, 3/3 serving
```

Then `https://<production-host>/health` answers `200` from all three VMs.

Running the same command again on a healthy cluster changes nothing. Production starts empty (PLT-015 Default):
`-e import_dump=<file>` is only for a rebuilt cluster.

| What you see | What to do |
|---|---|
| `... Nothing was changed.` from a check (three hosts, names, `xoa_host`, unique IPv4 addresses, `prod.env` mode, a missing value or placeholder, the rclone config, under 10 GB free, the clock not synchronised) | It stopped before touching any VM. Fix what it names and run it again. |
| `The images for ... could not be pulled on <node>` | The SHA has no image yet (wait for its pipeline), or `tournaments-patroni` is private (2.6). |
| `cluster NOT ready: ...` and `The cluster is short of 3/3` | Read the line: which node is not serving, or `etcd n/3 healthy`. Run `cluster-status.yml` (section 5) and look at that node (section 8). |
| `<node> holds no etcd data while the others do. ... Run cluster-rejoin.yml` | That node is left out on purpose: section 6. |
| `A node holds Postgres data but no node holds etcd data` | Ansible never creates a new etcd cluster over existing data. Restore from the bucket (section 7.3). |

## 5. Everyday operations

### Quick cheat sheet (plain and simple)
After the cluster is running, use these commands:

- **Update to a new SHA** (after `main` CI pushed its GHCR images):
  `deploy-prod <full-40-char-sha>` *(runs `cluster-deploy.yml`, replicas first and leader last)*
- **Roll back to the previous SHA:**
  `deploy-prod previous`
- **Check cluster health (changes nothing):**
  `cluster-status` *(runs `cluster-status.yml`)*
- **Bring stopped containers back / reapply config (never changes the running image):**
  `cluster-up` *(runs `cluster.yml`)*
- **Create a fresh cluster pinned to one SHA:**
  `cluster-up <full-40-char-sha>`

`cluster-deploy.yml` updates the running app. `cluster.yml` does **not** change an already-running image.

One-time setup on your Ansible machine (`~/.bashrc`, then run `source ~/.bashrc`). Replace `<repo-dir>`, `<inventory>`
and `<prod.env>` with your paths; on Ubuntu 24.04 you can omit `-e ansible_become_exe=sudo.ws`:

```bash
deploy-prod() {
  local sha="${1:-}"
  if [ -z "$sha" ]; then
    echo "Usage: deploy-prod <40-char-commit-sha | previous>" >&2
    return 1
  fi
  git -C <repo-dir> fetch origin main &&
  (
    cd <repo-dir>/compose/ansible &&
    ansible-playbook -i <inventory> cluster-deploy.yml \
      -e "image_tag=$sha" \
      -e ansible_become_exe=sudo.ws \
      --ask-become-pass
  )
}

cluster-up() {
  git -C <repo-dir> pull --ff-only origin main &&
  (
    cd <repo-dir>/compose/ansible &&
    ansible-playbook -i <inventory> cluster.yml \
      -e env_file=<prod.env> \
      -e ansible_become_exe=sudo.ws \
      --ask-become-pass \
      "${@:+-e image_tag=$1}"
  )
}

cluster-status() {
  (
    cd <repo-dir>/compose/ansible &&
    ansible-playbook -i <inventory> cluster-status.yml \
      -e ansible_become_exe=sudo.ws \
      --ask-become-pass
  )
}
```

| Action | Command (from `compose/ansible`) |
|---|---|
| Status | `ap -i <inventory> cluster-status.yml --ask-become-pass` |
| Deploy | `ap -i <inventory> cluster-deploy.yml -e image_tag=<full-sha> --ask-become-pass` |
| Roll back | `ap -i <inventory> cluster-deploy.yml -e image_tag=previous --ask-become-pass` |
| Planned leader move | on any node: `pctl switchover --candidate <node> --force` (5.4) |
| A node died and is back, or was rebuilt | `ap -i <inventory> cluster-rejoin.yml -e node=<node> -e env_file=<prod.env> --ask-become-pass` (section 6) |
| Read the logs of all nodes together | `sh ~/src/tournaments/compose/logs.sh --nodes <nodes-file> --sudo --since 30m` (5.7) |
| Restore from the bucket | section 7 |
| Two nodes lost | section 9 |

### 5.1 Status
`cluster-status.yml` changes nothing. For each node it prints `app <health>, tunnel on|off, watchdog <state>, backup
timer <state>`, then the summary line (`cluster ready: leader ..., sync ..., async ..., n/3 serving`, with `etcd n/3
healthy` when etcd is short), and it ends non-zero when anything is short of 3/3. A `WARNING: the watchdog (PLT-016)
or the backup timer (PLT-007) is not active on ...` names the nodes to look at.

It does not show the replication lag or the last upload. On any node:

```bash
pctl list                                                  # Lag in MB of each standby: 0 or close to it
sudo journalctl -u tournaments-backup.service -n 20 --no-pager | grep 'backup:'
```

Only the node that backs up logs lines; the newest is `... backup: ok: production-<stamp>.dump (<n> bytes), <n>
kept, uploaded encrypted as production/<UTC date>/<UTC time>.dump.age`, less than 6 minutes old (UTC). The other
nodes end each run silently with exit code 3. `NOT UPLOADED: ...` (exit code 2) means the dump is on that VM only
(section 7.1); the reason follows in the line.

### 5.2 Deploy (PLT-008 item 3)
```bash
ap -i <inventory> cluster-deploy.yml -e image_tag=<full-sha> --ask-become-pass
```

It refuses a short SHA, a branch or `latest`, and a cluster that is not whole (no leader, or a node missing from
Patroni). It moves every node's clone (`/srv/tournaments/repo`) to the commit and stops if a clone has local
changes; the dump then uses that commit's backup script, so a fixed script counts at once (#1617). First one dump
goes to the bucket (no app is updated unless one node uploaded it). Then one node at a time,
**replicas first and the leader last**, and only while the two other nodes serve: the watchdog and `cloudflared`
stop, the migrations run with the new image, the app is recreated, and once it is healthy the tunnel and the watchdog
start again. Postgres, Patroni and etcd are never restarted. It ends with the summary line.

If one node fails, the others are not touched and still serve; the message gives the command to go back on that node.
A migration runs on the first node updated, so a version with a migration cannot be rolled back by the image alone:
see [deploy-and-rollback.md](deploy-and-rollback.md) for the extra steps. No migrations after the freeze, except
the SSTZ ones of #1648 and #1655, which only add: with those the image alone can be rolled back.

### 5.3 Roll back
```bash
ap -i <inventory> cluster-deploy.yml -e image_tag=previous --ask-become-pass
```

`previous` needs every node on the same image, with the same image before it recorded; otherwise it stops and lists
what each node runs: give that older full SHA instead. `-e skip_backup=true` is accepted only with `previous`, or when the running commit has no backup script yet; with it the
clones are moved only as each node is updated.

### 5.4 Planned leader move (switchover)
Before maintenance on the leader's VM. On any node:

```bash
pctl list
pctl switchover --candidate <node> --force
pctl list
```

Pick as `<node>` the **Sync Standby** of the first list: in synchronous mode Patroni moves the leader only to a
synchronous standby. Writes pause for a few seconds; the phones resend (PLT-017). The second list shows `<node>` as
`Leader` and the old leader streaming as a standby. Not on event day (section 11).

### 5.5 One node out of the tunnel by hand
Stop the watchdog first, or it starts `cloudflared` again once the app is healthy:

```bash
sudo systemctl stop tournaments-watchdog.service
dcc stop cloudflared
```

Back: `dcc up -d --no-deps cloudflared` and `sudo systemctl start tournaments-watchdog.service`. The journal shows
the watchdog's changes: `sudo journalctl -u tournaments-watchdog -n 20 --no-pager` (`app unhealthy: tunnel off`,
`app healthy: tunnel on`).

### 5.6 Apply a changed Postgres setting or log limit to the running cluster (PRV-005 item 5, PLT-005 item 3)
*Not tried yet.* A deploy (5.2) brings the new files to each node but never restarts Patroni, so a setting changed in
`compose/cluster/patroni/patroni.yml.tmpl`, such as `log_error_verbosity`, waits until its container starts again.
The same goes for the log limits of `patroni`, `etcd` and `haproxy` in `cluster.yml`; a deploy renews only the app and
`cloudflared`. A new cluster (section 4) has it from the start. Do this before the freeze or after the event, **never during play**.

1. Deploy the version that holds the change (5.2).
2. Run `cluster-status.yml` (5.1). Go on only with `cluster ready ... 3/3 serving` and no `WARNING`, a fresh backup, and
   a `pctl list` with one `Leader`, one `Sync Standby` and both standbys `streaming`. Write down the leader's name.
3. On one node that is **not** the leader, do a to d **in this order**, one block at a time. Each block waits for the
   check before it.

   a. Patroni. Saving a score can pause for a few seconds:

   ```bash
   dcc up -d --no-deps --force-recreate patroni
   pctl list
   ```

   Repeat `pctl list` until this node is `streaming` again with a lag of 0, and one node is `Sync Standby`. **Not so after
   5 minutes: stop, and touch no other node.** Read this node's Patroni log (section 8), then rebuild it with 6.2.

   b. etcd. Nobody should notice while the other two members are healthy:

   ```bash
   sudo docker exec tournaments_cluster_etcd etcdctl --endpoints=http://127.0.0.1:2379 endpoint health --cluster
   ```

   Only when it says `is healthy` three times, once per node:

   ```bash
   dcc up -d --no-deps etcd
   ```

   Then repeat the health command until it says `is healthy` three times again. **Not so after 1 minute: stop, and touch
   no other node**: with a second member down the cluster has no quorum and refuses every write (section 9). Read
   `sudo docker logs --tail 50 tournaments_cluster_etcd`, then use 6.2.

   c. HAProxy. This cuts the database connections of **this node's** app: its requests can fail for a few seconds, and the
   watchdog may take the node out of the tunnel until the app is healthy again:

   ```bash
   dcc up -d --no-deps haproxy
   ```

   Wait 15 seconds, then run `dcc ps -a`: the app is `healthy` and `cloudflared` is up. **Not so after 2 minutes: stop**
   and use section 8.

   d. Run `cluster-status.yml`. It must say `cluster ready ... 3/3 serving` with no `WARNING`, as in step 2.

   Only now do all of step 3 on the other standby.
4. Last, the node you wrote down in step 2, the **old** leader. If `pctl list` still shows it as `Leader`, move the leader
   to the `Sync Standby` first (5.4); if it does not, skip the move. Repeat `pctl list` until the old leader is
   `streaming` with a lag of 0. Then do step 3 on it, never on the node that is `Leader` now.
5. On **every** node, the first command answers `terse`; the second shows `json-file`, `"max-file":"3"` and
   `"max-size":"10m"` for every container:

   ```bash
   dcc exec -T -u postgres patroni psql -d tournaments -Atc "SHOW log_error_verbosity"
   sudo docker inspect -f '{{.Name}} {{json .HostConfig.LogConfig}}' $(sudo docker ps -aq)
   ```

6. Find the leader with `pctl list`, which has changed in step 4. On that node only (a standby refuses every write), check
   that a refused row leaves its error but no values in the log. The table is temporary and gone at once; no app table is
   touched:

```bash
dcc exec -T -u postgres patroni psql -q -d tournaments <<'SQL'
CREATE TEMP TABLE log_check (email text UNIQUE, age int CHECK (age > 3));
INSERT INTO log_check VALUES ($1, $2) \bind 'jakub.kovac@example.test' 14 \g
INSERT INTO log_check VALUES ($1, $2) \bind 'jakub.kovac@example.test' 15 \g
INSERT INTO log_check VALUES ($1, $2) \bind 'jakub.kovac@example.test' 1 \g
SQL
dcc logs --since 5m patroni 2>&1 | grep -c 'ERROR:.*log_check'
dcc logs --since 5m patroni 2>&1 | grep -c 'jakub.kovac'
```

You see two errors on your screen with a `DETAIL` line (only the log leaves it out), then `2` and `0`. Finish with
`cluster-status.yml` again: `3/3 serving`. After a rollback to a version without the setting, the next start of Patroni
drops it: check step 5 again.

### 5.7 Read the logs of all nodes together (PLT-005 item 5)
*Not tried yet: try it once before the event.* `compose/logs.sh` runs on your own machine, reads one service's log on each
node over SSH and prints the lines in order of time, each with its node's name in front. It only reads, and writes no file.

Once, make `<nodes-file>`, **outside the repository** (it is public), with one node per line:

```
pg1 <ssh-user>@<vm-address>
pg2 <ssh-user>@<vm-address>
pg3 <ssh-user>@<vm-address>
```

The script refuses a node it does not know: log in to each one once with `ssh` first and check its key. A key file or a
port goes into your `~/.ssh/config`; the address in `<nodes-file>` can then be the `Host` name from there.

```bash
cd ~/src/tournaments
sh compose/logs.sh --nodes <nodes-file> --sudo --since 30m
sh compose/logs.sh --nodes <nodes-file> --sudo --since 2h --grep '<request-id>'
```

- `--sudo` asks once for the SSH user's sudo password, the same on every node; if a prompt of `sudo` shows up after that,
  type nothing. Leave it out if that user may use Docker
  without `sudo`.
- `--grep` finds the text exactly as given; keep it in single quotes. It is compared on your machine and never sent to a node.
- `--since` takes `30m`, `2h` or a time with its zone, `2026-12-29T10:15:00+01:00`. The times printed are UTC, one hour
  behind Slovakia in winter. The order between two nodes is only as exact as their clocks.
- `--service` reads another service than the app: `cloudflared`, `postgres` (on the cluster: Patroni's
  container), `patroni`, `etcd` or `haproxy`; `migrate` only for a stack on one VM, because the cluster removes that container.
- For a stack on one VM, name that VM alone: `sh compose/logs.sh staging=<ssh-user>@<vm-address> --sudo`.

**The lines of `cloudflared` are private (PRV-005 item 6), and so are those of Postgres** (item 5); the script says so. Never
paste a line of them into an issue, a chat, a document or a support request.

**The try before the event:** open `https://<production-host>/api/a-made-up-address` in a browser with the developer
tools open, copy the `X-Request-ID` header of the answer, and run the second command with it. You see that one line, with
the name of the node that answered, and `echo $?` right after it prints `0`.

| What you see | What to do |
|---|---|
| `NOT READ, or not to the end: <node>` (exit code 1) | The lines of the others are above. The reason is printed before them: ssh cannot reach the node (section 8), `Host key verification failed` (log in to it once), or a wrong sudo password. |
| `permission denied while trying to connect to the Docker daemon` | Add `--sudo`. |
| `no container of this service on the node` | The service does not exist on this stack, or its container was removed (`dcc ps -a`). |
| `NOT ALL LINES were printed` | Too many lines for the memory: add `--since` or `--grep`. |

## 6. Failover and rejoin
*Not tried yet.*

### 6.1 A node fails (nothing to do at once)
When the leader's VM, Patroni or Postgres stops, another node becomes leader with no person acting (PLT-015 item 3).
Writes work again within about 20 seconds when Postgres alone stops; when the VM or Patroni stops, the leader's lock
(`ttl` 20 s) has to expire first, so it can take a little longer. Taps confirmed on a phone are not lost while a
synchronous standby streams (item 4). The new leader raises every table's event number by 1000, so open screens
reload (item 7). The failed node's watchdog or `cloudflared` is gone, so Cloudflare sends requests only to the other
nodes. A failed standby: the leader keeps writing; the remaining standby becomes synchronous.

Check with `cluster-status.yml`: the summary says `NOT ready ... 2/3 serving`, with the new leader.

### 6.2 The node comes back, or was rebuilt
A VM that **restarts** usually rejoins by itself: Docker starts its containers, Patroni rewinds the old leader and it
streams as a standby (it never becomes leader again on its own, item 6). Run `cluster-status.yml`: `3/3 serving`
means nothing more to do.

Otherwise, or for a **rebuilt** VM:

1. A rebuilt VM only: put the new VM's IPv4 address in the inventory and check its `xoa_host` (if the IP changed, also run `cluster.yml` once after step 3 so the peers update their `nftables` allowlist and `.env`).
2. Make sure another node leads (`cluster-status.yml`). If `<node>` is the leader, move it first (5.4).
3. Run:

   ```bash
   ap -i <inventory> cluster-rejoin.yml -e node=<node> -e env_file=<prod.env> --ask-become-pass
   ```

   It prepares the VM, replaces the node's etcd member if it is missing or unhealthy (the old etcd data is moved
   aside inside the volume as `member.before-rejoin-<time>`, never deleted), starts what is not running in order, and
   ends with the summary line. A healthy etcd member is kept (`-e force=true` replaces it anyway).
4. If the node's Postgres does not stream again (Patroni cannot rewind it, `pctl list` shows it `stopped` or
   `start failed`), clone it from the leader:

   ```bash
   ap -i <inventory> cluster-rejoin.yml -e node=<node> -e env_file=<prod.env> -e reinit=true --ask-become-pass
   ```

   `reinit` throws away that node's Postgres data and copies the leader's. Never on the leader (the playbook refuses).
5. Once the summary says `3/3 serving`, verify `pctl list` shows all three nodes healthy.

| What you see | What to do |
|---|---|
| `<node> can rejoin only while one of the other nodes is the Patroni leader` | Step 2. |
| `Give the node to rejoin: -e node=<pg1\|pg2\|pg3>` | Add `-e node=<node>`. |
| `<node>'s etcd member is healthy; it is kept` | Fine: only Patroni and the rest were brought up. |

## 7. Restore from the bucket (PLT-007 item 2)
*Not tried yet.* For the case where the live data is wrong or gone. A failed node is section 6, not this. The site is
down from step 7.4.2 until step 7.4.5 ends.

### 7.1 Pick the dump
The newest dumps are, in this order of convenience:

- **On the node that backs up**, unencrypted, `sudo ls -lt /srv/tournaments/backups/periodic/ | head -n 6` (files
  `production-<stamp>.dump`, mode 600; the newest 288 are kept). Which node: the one whose backup journal shows
  `ok` lines (5.1). Use one of these when the VM is fine and the data is wrong.
- **In the bucket**, encrypted, from your own machine with the token next to `prod.env`:

  ```bash
  C=~/.config/tournaments/backup_rclone.conf
  rclone --config "$C" lsf r2:<bucket>/production/ | tail -n 2
  rclone --config "$C" lsf r2:<bucket>/production/<UTC date>/ | tail -n 6
  ```

  You see the dates (`<UTC date>`, `yyyy-mm-dd`), then the newest objects of that day, `<UTC time>.dump.age`
  (`<UTC time>` is `HHMMSSZ`). Times are UTC
  (Slovakia is UTC+1 in December). Take the newest one from **before** the problem.

### 7.2 Decrypt it, on your machine
```bash
C=~/.config/tournaments/backup_rclone.conf
umask 077 && mkdir -p ~/restore
rclone --config "$C" copyto r2:<bucket>/production/<UTC date>/<UTC time>.dump.age ~/restore/<UTC time>.dump.age
age -d -i <offline-key> -o ~/restore/production-<stamp>.dump ~/restore/<UTC time>.dump.age
pg_restore --list ~/restore/production-<stamp>.dump > /dev/null && echo readable
```

`<stamp>` is `<UTC date>` without dashes, `T`, then `<UTC time>`, so the name is `production-20261229T101500Z.dump`,
the form the restore scripts and the VMs' `backups/periodic/` use. You see `readable`. `no identity matched any of the recipients` means a different key; `pg_restore`
failing means a damaged file: take an older one. Delete `~/restore` when you are done: it holds personal data.

### 7.3 Into a new, empty cluster
For a cluster rebuilt from empty VMs (for example after `A node holds Postgres data but no node holds etcd data`, once
the VMs are rebuilt), give the decrypted dump to the first run:

```bash
ap -i <inventory> cluster.yml -e env_file=<prod.env> -e import_dump=<decrypted dump> --ask-become-pass
```

The run restores the dump before the migrations, in one transaction, prints `Imported the dump into the leader
(<node>).` and ends with `cluster ready: ... 3/3 serving`. It leaves out the dump's comment on the `unaccent`
extension, which only the extension's owner may set. Afterwards, repeat the deletions as at the end of 7.4.

If the run stops before it prints `Imported the dump into the leader` (`The import failed (...)`, a dump without
mode 600, no leader, a lost connection), do **not** run `cluster.yml` with `import_dump` again: the cluster is no
longer new, so it would skip the import and start empty. Fix the cause (for a damaged dump take an older one), import
with the import playbook, then run `cluster.yml` without `import_dump`. The import playbook refuses a database that
already has tables; then use 7.4.

```bash
ap -i <inventory> cluster-import.yml -e import_dump=<decrypted dump> --ask-become-pass
ap -i <inventory> cluster.yml -e env_file=<prod.env> --ask-become-pass
```

### 7.4 Into the running cluster
1. Copy the dump to the leader's VM (`pctl list` names the leader), mode 600:

   ```bash
   scp ~/restore/production-<stamp>.dump <ssh-user>@<vm-address>:/tmp/restore.dump
   ssh -t <ssh-user>@<vm-address> 'sudo install -m 600 -o deploy -g deploy /tmp/restore.dump /srv/tournaments/restore.dump && rm -f /tmp/restore.dump'
   ```

   A dump from a VM's `backups/periodic/` is on the node that backs up, which is a standby whenever one streams, not
   the leader: copy it to your machine first (`scp <ssh-user>@<vm-address>:...` after a `sudo install` of it to
   `/tmp` with your user as owner, mode 600), then as above.
2. **Take the site down**, on **each** of the three nodes:

   ```bash
   sudo systemctl stop tournaments-watchdog.service tournaments-backup.timer
   dcc stop cloudflared app
   ```

   From now on `<production-host>` answers with a Cloudflare error.
3. On the leader, in a shell as the deploy user (`sudo -iu deploy`), set the database aside (it is kept) and make an
   empty one, as `post-bootstrap.sh` does:

   ```bash
   docker exec -u postgres tournaments_cluster_patroni psql -d postgres -c "ALTER DATABASE tournaments RENAME TO tournaments_before_<stamp in lower case>" -c "CREATE DATABASE tournaments OWNER tournaments"
   docker exec -u postgres tournaments_cluster_patroni psql -d tournaments -c "CREATE EXTENSION IF NOT EXISTS unaccent"
   ```

   You see `ALTER DATABASE`, `CREATE DATABASE` and `CREATE EXTENSION`. `is being accessed by other users`: an app or a
   `psql` is still connected; check step 2 on every node and run it again.
4. In the same shell, restore in one transaction, stopping at the first error, leaving out the extension's comment
   (only its owner, `postgres`, may set it):

   ```bash
   cd /srv/tournaments
   docker exec -i -u postgres tournaments_cluster_patroni pg_restore --list < restore.dump | grep -v ' COMMENT - EXTENSION ' > restore.list
   docker exec -i -u postgres tournaments_cluster_patroni sh -c 'cat > /tmp/restore.list' < restore.list
   time docker exec -i -u postgres tournaments_cluster_patroni pg_restore --exit-on-error --single-transaction --no-owner --role=tournaments -L /tmp/restore.list -d tournaments < restore.dump > /dev/null 2>&1; echo "exit code $?"
   docker exec -u postgres tournaments_cluster_patroni psql -d tournaments -Atc "select count(*) from players; select count(*) from matches; select count(*) from drizzle.__drizzle_migrations"
   docker exec tournaments_cluster_patroni rm -f /tmp/restore.list
   rm -f restore.dump restore.list
   ```

   You see `real ...`, `exit code 0` and three numbers: the players, the matches and the migrations. A non-zero exit
   code restored nothing: take an older dump and repeat steps 3 (with a new name) and 4.
5. **Bring the site back** from your machine. The run starts what is stopped, runs the migrations once, waits for
   each app, starts the tunnels, the watchdogs and the backup timers:

   ```bash
   ap -i <inventory> cluster.yml -e env_file=<prod.env> --ask-become-pass
   ```

   It ends with `cluster ready: ... 3/3 serving`; then `/health` answers `200`.

**Right after a restore, repeat every deletion made since the dump was taken:** a "delete this player" and the removal
of age, sex, phone and email (PRV-003, PRV-004). The restore brought them back.

To go back to the database before (the restored one is wrong): steps 2, then on the leader
`... psql -d postgres -c "ALTER DATABASE tournaments RENAME TO tournaments_undone_<stamp in lower case>" -c "ALTER DATABASE
tournaments_before_<stamp in lower case> RENAME TO tournaments"`, then step 5. The kept databases hold personal data: remove them
once you are sure (`dropdb`), after the event at the latest.

## 8. A node that is not serving
*Not tried yet.* On that node:

```bash
dcc ps -a
sudo journalctl -u tournaments-watchdog -n 20 --no-pager
sudo docker logs --tail 50 tournaments_cluster_patroni
```

| What you see | What to do |
|---|---|
| `app` unhealthy, tunnel off | The watchdog did its job. The app's log: `sudo docker logs --tail 50 tournaments_cluster_app`. Usually the database: does `pctl list` show a leader? |
| A container `Exited` | `ap -i <inventory> cluster.yml -e env_file=<prod.env> --ask-become-pass` starts what is not running, in order. |
| Patroni log: `demoting self because DCS is not accessible` on the remaining node | etcd has lost its quorum: two nodes are gone (section 9). |

The tunnel's own log: `sudo docker logs --tail 50 tournaments_cluster_cloudflared`. **That log is private (PRV-005 item 6):** it can hold the full address of a failed request, with the token of a
player's personal link or of an admin's emailed password-reset or verification link. Read it on the VM; never paste a line of it into an issue, a chat,
a document or a support request.

## 9. Two nodes lost (no quorum)
*Not tried yet.* With only one node left, etcd has no quorum. Patroni cannot hold the leader lock, so the last node
**demotes its Postgres to read-only**. HAProxy then has no leader to send connections to, so every app turns
unhealthy, every watchdog takes its node out of the tunnel, and `<production-host>` answers with a Cloudflare error
until a second node is back or this section is done.

1. **A second node can come back within minutes** (a VM restart, a host back): bring it back (6.2). With two of three
   etcd members, the cluster elects a leader again by itself.
2. **It cannot**: go to the single node (section 10) with the freshest data:
   - Take a dump from the surviving node, in a shell as the deploy user (`sudo -iu deploy`). Its Postgres still runs
     read-only, so `pg_dump` works, and if the node was the leader or the sync standby it holds every confirmed tap:

     ```bash
     cd /srv/tournaments && umask 077 && mkdir -p backups/periodic
     docker exec -u postgres tournaments_cluster_patroni pg_dump --format=custom --no-password -d tournaments > backups/periodic/production-$(date -u +%Y%m%dT%H%M%SZ).dump
     docker exec -i -u postgres tournaments_cluster_patroni pg_restore --list < "$(ls -1t backups/periodic/production-*.dump | head -n 1)" > /dev/null && echo readable
     ```

   - If that fails, take the newest dump of the bucket (7.1, 7.2): at most 5 minutes old.
   - Take the survivor out of the tunnel (5.5), then follow section 10 and restore the dump there.

The issue's draft named a third way: remove the dead members with `patronictl remove` and run Postgres outside
Patroni on the last node. It is not written as steps here: without etcd `patronictl` cannot change the cluster, and
HAProxy sends connections only to a node whose Patroni answers `GET /primary`, so the app would not reach that
Postgres without changing its configuration under pressure.

## 10. The single-node fallback (`compose/production.yml`)
**On a Hetzner VM, with Ansible:** [hetzner.md](hetzner.md) (#1629, `compose/hetzner/scripts/hetzner.sh`) does the set-up, the deploy and the backups of
this section in order. The notes below still apply.

*Not tried yet.* The fallback stays until the drill passes and the VM placement is confirmed (2.1), and after that for
section 9. It is the one-VM stack staging also runs: [server-setup.md](server-setup.md) (the VM and the `.env` from
`compose/init-env.sh production`, with its own `.env`, not `prod.env`) and
[deploy-and-rollback.md](deploy-and-rollback.md) (`compose/deploy.sh production <full-sha>`). If the
deploy fails, its output is private (PRV-005 item 6): never paste it anywhere.

- **The tunnel.** It can reuse the production tunnel and its token. Its public hostname must then point at
  `http://app:3000`, the single-node service, instead of `http://localhost:3000`. Never run both stacks' tunnels at
  once: stop the cluster's `cloudflared` and watchdogs first (5.5 on each node that still runs).
- **Backups.** `init-env.sh` asks for them (#1466): give the same bucket, token and age key as for `prod.env`; it writes
  `BACKUP_AGE_RECIPIENT` and `BACKUP_BUCKET` to the `.env` and the token to `backup_rclone.conf` next to it (mode 600).
  An older `.env`: add the two lines in an editor and copy `backup_rclone.conf` next to it (mode 600, the deploy
  user's). Then install `age` and `rclone`, and turn on the 5-minute cron line
  ([backup-and-monitoring.md](backup-and-monitoring.md#3-turn-the-5-minute-dumps-on)).
- **Restore.** Name the dump `production-<stamp>.dump`, mode 600, put it in `/srv/tournaments/backups/periodic/`,
  and run `compose/restore.sh production <file>`
  ([development.md](../development.md#3-bring-the-dump-back-for-real)). It restores as the stack's Postgres superuser,
  so the cluster's dumps restore there as they are.

Prepare the fallback VM and its `.env` **before** the event (the no-go of the drill needs it too), so section 9 is a
restore and a tunnel switch, not a set-up.

## 11. Event-day rules (29 December)
- **No deploys** and **no switchovers**. The freeze SHA was deployed on 27 December.
- `cluster-status.yml` **every hour**, and after anything unusual: `cluster ready ... 3/3 serving`, no `WARNING`.
  Look at the backup journal at the same time (5.1): an `ok` line less than 6 minutes old.
- The uptime monitor on `https://<production-host>/` and `/health` alerts your phone
  ([backup-and-monitoring.md](backup-and-monitoring.md#5-the-uptime-monitor-and-its-phone-alert-282), #282).
- A node fails: nothing to do at once (6.1). Bring it back after the current round of matches (6.2), not during a
  final.
- Two nodes fail: section 9.
- Keep `<offline-key>`, `prod.env`, `backup_rclone.conf` and the inventory with you, on the machine that runs Ansible.
