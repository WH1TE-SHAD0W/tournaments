# Runbooks

A runbook is a list of steps the owner follows by hand. Agents write runbooks. Agents never run
them on a server, on Cloudflare, on staging or on production.

Every runbook follows the same rules:

- Each step says what to do, what you should see, and what to do if it fails.
- A step that nobody has tried yet is marked **not tried yet**. Treat it as a draft. When you try it,
  report what was different so the page can be fixed.
- The repository is public. A runbook never holds a real host name, IP address, account name, token
  or `.env` value. It uses placeholders such as `<staging-host>`.
- Where the code, `compose/` or `.env.example` is wrong, the runbook says what you will see and
  links the issue.

| Runbook | Use it when | Owner issues it serves |
|---|---|---|
| [server-setup.md](server-setup.md) | You set up the DNS, the staging VM (and the single-node production fallback VM), the Cloudflare Tunnels, the mailbox, Turnstile, Sentry, the edge rate limits and the `.env` files, in this order. The production cluster: [cluster.md](cluster.md). | #54, #71, #82, #83, #84, #72, #94, #204 |
| [deploy-and-rollback.md](deploy-and-rollback.md) | You deploy a tag to staging, create the two admin accounts, check that a deploy is healthy, promote the same tag to production, roll back, or prepare for the 27 December freeze. | #227, #250, #251, #679 |
| [rehearsals.md](rehearsals.md) | You run the load test on staging and keep its result, run the dress rehearsal with the seed and auto-play, rehearse at the venue on 28 December with a real iPhone, clear the rehearsal data from staging, check that seed and auto-play cannot touch production, or run the failover drill on the production cluster before any real data and decide go or no-go. | #407, #433, #275, #681, #1358 |
| [backup-and-monitoring.md](backup-and-monitoring.md) | You connect a single-node VM to the encrypted backup bucket, turn the 5-minute dumps on and check them (on the cluster too), decrypt a dump and test a restore, set up the uptime monitor and its phone alert, or clean the backups and the bucket up after the event. | #1352, #252, #282, #680 |
| [cluster.md](cluster.md) | You set up the production cluster (the VMs, Tailscale, the tunnel, the bucket, the age key, GHCR), create it with one Ansible run, check it, deploy or roll back, move the leader, bring a node back, restore from the bucket, lose two nodes, fall back to the single node, or run it on event day. | #1358, #1351, #1352, #1354, #1355, #1356 |
| [hetzner.md](hetzner.md) | The production cluster cannot run and production moves to one Hetzner Cloud VM in the EU: the server and its firewall, everything from `compose/hetzner/` and its script `hetzner.sh` (host firewall, keys-only SSH), the tunnel and `.env`, the deploy, the backups and the first decrypted dump. | #1629 |
| [Postmortem, 25 Dec 2026](../postmortems/2026-12-25-production-platform-loss.md) | What happened when the production platform was lost and the backups could not be read, and the action items. | #1634 |
| [external-records.md](external-records.md) | You want to know what Sentry and Cloudflare keep, for how long and who can read it, or you do the dashboard checks before real registrations open: the plans, the error quota, Sentry's quota settings, full request logs off. | #1585 |

More runbooks are added here as they are written.

Preparing a VM and deploying to it will be automated with Ansible (#833). Until that is merged and
tried, follow these pages by hand; they stay the fallback afterwards.
