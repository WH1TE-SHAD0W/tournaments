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
| [server-setup.md](server-setup.md) | You set up the DNS, the two VMs, the Cloudflare Tunnels, the mailbox, Turnstile, Sentry, the edge rate limits and the `.env` files, in this order. | #54, #71, #82, #83, #84, #72, #94, #204 |
| [deploy-and-rollback.md](deploy-and-rollback.md) | You deploy a tag to staging, create the two admin accounts, check that a deploy is healthy, promote the same tag to production, roll back, or prepare for the 27 December freeze. | #227, #250, #251, #679 |
| [rehearsals.md](rehearsals.md) | You run the load test on staging and keep its result, run the dress rehearsal with the seed and auto-play, rehearse at the venue on 28 December with a real iPhone, clear the rehearsal data from staging, or check that seed and auto-play cannot touch production. | #407, #433, #275, #681 |
| [backup-and-monitoring.md](backup-and-monitoring.md) | You prepare the backup host, connect each VM to it, turn the 15-minute dumps on and check them, test a restore at the rehearsal, set up the uptime monitor and its phone alert, or clean the backups up after the event. | #91, #205, #252, #282, #680 |

More runbooks are added here as they are written.

Preparing a VM and deploying to it will be automated with Ansible (#833). Until that is merged and
tried, follow these pages by hand; they stay the fallback afterwards.
