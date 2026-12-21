# 0017. Production runs as a three-node Patroni cluster; staging stays one VM; the single node is the fallback

- **Status:** Accepted (amended 2026-12-21: direct LAN with host `nftables` allowlist, no Tailscale)
- **Date:** 2026-12-21
- **Source:** owner's HA planning session of 19–21 December 2026, epic WH1TE-SHAD0W/tournaments#1349 and its
  comments (staging stays one VM; production starts empty; the drill runs on production before real data), recorded in
  the specs by WH1TE-SHAD0W/tournaments#1350: PLT-015, PLT-016, PLT-017, PLT-007, PLT-008 item 2, PRV-006 item 2.
  Built by #1351, #1352, #1353, #1354, #1355, #1356; this record: WH1TE-SHAD0W/tournaments#1358. Supersedes the
  production hosting part of ADR 0004.

## Context
ADR 0004 put production on one VM: Postgres in the same Compose stack with a named volume and two `cloudflared`
replicas. That VM, its host or its Postgres is then a single point of failure for a one-day event with no second day,
and every tap is a write (ADR 0006: Postgres is the single source of truth for live play, no Redis). Restoring a dump
onto a new VM takes longer than a group round and loses up to one backup interval. The DkIT XCP-ng cluster can host
several VMs, but only behind Cloudflare Tunnel with no inbound port (ADR 0004 still holds), so the replicas cannot talk
over the DkIT subnet. The old backup (rsync to another cluster host every 15 minutes) also kept every copy inside
DkIT.

## Decision
Production is three VMs (`pg1`, `pg2`, `pg3`), each meant to be on a different physical host (a precondition the owner
confirms), all from one Compose file, `compose/cluster/cluster.yml`. Each VM runs Postgres under Patroni (synchronous
mode, `pg_rewind`), an etcd member (three members: one node may fail), HAProxy, the app and its own `cloudflared` with
the one production tunnel token; Tailscale carries all cluster traffic between them, guarded by an ACL on
`tag:tournaments-prod`. The app reaches the leader only through HAProxy on its own VM, which follows Patroni's
`GET /primary`. A watchdog on each VM (systemd, not in a container) takes that VM out of the tunnel while its app is
unhealthy. The server fails fast when the database moves (PLT-017). Every 5 minutes one standby dumps the database,
encrypts it on the VM with age to the owner's public key and uploads it to a private EU R2 bucket outside DkIT, with a
token scoped to that bucket; the bucket's lifecycle rule deletes old dumps. Ansible creates the whole cluster from
empty VMs in one run (`compose/ansible/cluster.yml`) and deploys one node at a time (`cluster-deploy.yml`, rollback
`image_tag=previous`). **Staging stays one VM** (`compose/staging.yml`, two `cloudflared` replicas, continuous
delivery from `main`), and **`compose/production.yml` on one VM stays the fallback**, with the same 5-minute encrypted
bucket backup, for a no-go after the failover drill and for losing two cluster nodes. The rest of ADR 0004 is
unchanged: Docker Compose on DkIT, Cloudflare Tunnel only, GHCR images built by GitHub Actions, secrets in a `.env`
on each VM, rollback by the previous image tag, Cloudflare Workers as the later target.

## Consequences
- A failed leader VM, Patroni or Postgres is replaced by another node with no person acting; writes return in about
  20 s, reliably so only when Postgres alone stops (Patroni's `ttl` of 20 s must expire otherwise). A tap the phone saw
  confirmed is not lost while a synchronous standby streams.
- Personal data is on three DkIT VMs instead of one, and encrypted in the bucket (PRV-006 item 2). Restoring needs the
  owner's offline age key: without it no bucket dump can be read.
- The owner operates more: the Tailscale ACL and auth key, the bucket and its token, the VM placement in XOA, and the
  steps in `docs/runbooks/cluster.md`. A rebuilt node needs its stale tailnet device removed and a new auth key.
- Staging does not test failover. The drill (PLT-015 item 3) runs once on the production cluster before any real data
  goes in (`docs/runbooks/rehearsals.md`, section 7), and its go/no-go decides between the cluster and the single node.
- Losing two nodes (or one physical host holding two of them) leaves no quorum: the last Postgres turns read-only, and
  the way out is the single-node fallback from the freshest dump.
- Do not, without revisiting this record: publish a port for etcd, Patroni or Postgres (the ACL is their only guard);
  give the app any database address other than HAProxy on its own VM; restart Postgres, Patroni or etcd in an app
  deploy; turn on `synchronous_mode_strict`; or remove `compose/production.yml` while it is the fallback. Moving to
  Cloudflare Workers later replaces this hosting decision as a whole.

## Verification
No test result was provided for this record. The configuration is checked by CI (`image smoke` builds the Patroni
image; the playbooks pass `--syntax-check` and `ansible-lint`), the watchdog, backup and failover-error behaviour by
their own tests (#1352, #1353, #1356). The cluster itself is verified only by the failover drill on the production
cluster before real data, not yet run.

## Alternatives considered
- **Keep one production VM (ADR 0004 as it was):** a single VM, host or Postgres failure stops scoring for the
  restore time and loses up to one backup interval; kept only as the fallback.
- **A three-VM staging cluster as well (the first draft of #1349):** the owner kept staging on one VM; three more VMs
  for a rehearsal environment cost time the 27 December freeze does not leave, and the drill runs on production while
  it is still empty instead.
- **Hypervisor HA only (XCP-ng restarts the VM on another host):** no help when Postgres or the VM's disk fails, and a
  restart on another host takes minutes, not seconds.
- **Streaming replication with a manual promotion:** needs a person awake and at a terminal at the moment of failure,
  and risks two primaries; Patroni with etcd decides with a quorum.
- **Managed Postgres outside DkIT:** a monthly cost and personal data with another processor; ADR 0004's reasons
  against managed platforms still hold.
- **Cluster traffic over the DkIT subnet:** would need inbound ports between VMs, against PLT-008 item 5; Tailscale
  needs none. *(Adopted for the initial deployment by the amendment below.)*
- **Backups to another DkIT host (the old rsync):** every copy inside DkIT, unencrypted; the encrypted EU bucket keeps a
  copy outside it.

## Amendment (2026-12-21): Direct LAN instead of Tailscale for the initial setup
During the first cluster setup on Ubuntu 26.04 VMs, Tailscale-in-Docker added three failure modes before Postgres even
started: the three VMs only reached each other via a DERP relay (adding external latency/dependency to etcd and
synchronous replication), `etcd`/`patroni` queried Docker's `127.0.0.11` instead of MagicDNS (which also returned
`SERVFAIL`), and `tailscale/tailscale:v1.78.3` invoked legacy `iptables`, which is absent on Linux 7.0 (`nf_tables`
only). The owner confirmed the three VMs reach each other directly on the DkIT LAN and decided to keep the initial
production cluster simple:
- Remove the `tailscale` container, MagicDNS and `network_mode: service:tailscale`; run the cluster services with
  `network_mode: host` using each node's LAN IPv4 address (`NODE_IP`, `PG1_IP`, `PG2_IP`, `PG3_IP` from the external
  inventory).
- Enforce a host `nftables` table (`tournaments-cluster-firewall.service`, loaded before Docker) allowing TCP `5432`,
  `2379`, `2380` and `8008` only from loopback and the three cluster `/32` IPv4 addresses, dropping all other IPv4/IPv6
  traffic to those ports, and keeping `3000` (app) and `5000` (HAProxy) loopback-only.
- Keep `pg_hba` and Patroni's REST API `allowlist` restricted to loopback and the three cluster `/32` addresses.
- Public access stays outbound-only via Cloudflare Tunnel.
- **Accepted risk for this stage:** `etcd` (`2379`/`2380`) and Patroni's REST API (`8008`) remain plaintext HTTP on the
  LAN, guarded solely by the host `nftables` allowlist and Patroni's IP allowlist/basic auth. Re-introducing Tailscale or
  TLS/mTLS is deferred to a later production hardening pass.
