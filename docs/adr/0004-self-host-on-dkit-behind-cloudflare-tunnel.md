# 0004. Self-host in Docker Compose on the DkIT cluster behind Cloudflare Tunnel; Workers later

- **Status:** Superseded in part by [0017](0017-production-runs-as-a-three-node-patroni-cluster.md) (production runs as a three-node Patroni cluster with one `cloudflared` per VM; staging stays one VM; this record's one-VM production stack is the fallback)
- **Date:** 2026-12-14
- **Source:** Product Spec v0.3 §17.1, §17.8; `context/handover-2026-12-14/decisions.md`

## Context
A one-day event with 250 viewers and about 10 referees. Managed platforms charge monthly and cap
realtime connections (500 on Supabase Pro). The DkIT XCP-ng cluster (managed in XOA) is available,
with VM-level HA, but must not open inbound ports.

## Decision
Run the app in Docker Compose on the DkIT cluster: staging and production as separate Compose stacks
on separate VMs, PostgreSQL in the same stack with a named volume, migrations applied by a one-off
`migrate` container before the app starts. Expose it only through Cloudflare Tunnel (`cloudflared`,
two replicas) on a subdomain of a domain we own, whose DNS moves from Websupport to Cloudflare (MX,
SPF and DKIM copied, DNS only). Cloudflare proxies, caches static files at the edge and provides
Turnstile. GitHub Actions builds the image and pushes it to GHCR; deploying is changing the image
tag in Compose or Arcane. CI has no access to DkIT. Secrets live in a `.env` on each VM outside the
repository, readable only by the deploy user. Rollback is redeploying the previous image tag.

Later target: Cloudflare Workers (SPA on static hosting, Hono as a Worker, one Durable Object per
table, Postgres through Hyperdrive). Keep the event shape and `packages/rules` transport-neutral so
that move is a swap of the transport.

## Consequences
No monthly cost and no connection quota. The team operates the VMs, backups and monitoring itself
(`docs/specs/platform.md`). Depends on DkIT's IT policy allowing this data, including minors', on its
cluster (`context.md` §8 item 9) — a blocker if the answer is no. Agents never deploy or touch the
VMs, Cloudflare or GHCR tags.

## Verification
No test result was provided. Load test on staging (LIV-010) and a restore test at the rehearsal
(PLT-007) verify it before the event.

## Alternatives considered
- **Vercel + Supabase:** monthly cost and realtime connection quotas for a one-day event.
- **Cloudflare Workers now:** tooling still settling; kept as the later target.
