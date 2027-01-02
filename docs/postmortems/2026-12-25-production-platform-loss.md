# Postmortem: production platform lost, backups unreadable (25 December 2026)

Blameless: about mechanisms, not people. Serves #1634. Written 25 December 2026, four days before the event
(29 December) and two days before the code freeze. Times are UTC unless marked local. This repository is public:
no hostnames, addresses, account ids, secrets or player data appear here.

## Summary

On the afternoon of 25 December (local time) every production VM (the three nodes of the PLT-015 cluster and the
relay) and the Xen Orchestra platform that ran them disappeared at once, with no way in. The cause is **unknown**.
The cluster had uploaded an encrypted Postgres dump every 5 minutes since 23 December, but nobody held the age private
key that the dumps were encrypted to, so **no data could be recovered**. Production was rebuilt from the repository on
one Hetzner Cloud VM in the EU (PLT-018) and served again with an empty database; the first backup of the new VM was
decrypted on the owner's machine at 21:37 UTC the same day.

## Impact

- **Data:** everything in production was lost: the tournament set-up, registrations, the admin accounts' passwords,
  the referee PIN and the audit log. Players have to register again. No personal data is known to have leaked: the
  dumps in the bucket are encrypted, and the lost VMs' disks were never in anyone else's hands as far as is known.
- **Service:** production was down from the loss until the Hetzner VM served (about 2 hours of recovery work after the
  decision to use Hetzner). There was no live event at the time.
- **Secrets:** the old `.env` (database password, auth and cookie secrets, the PIN encryption key, the tunnel and
  bucket tokens' copies) is gone with the VMs. The new VM has new generated secrets; a new referee PIN must be set.
- **Staging:** its VM ran on the same platform and is gone too. No staging exists now.

## Timeline

| When | What |
|---|---|
| 23 Dec 15:43 | #1474 merged: the cluster backup passes Patroni's config to `patronictl`, after the bucket was found empty. A hotfix on the nodes had already made the leader upload every 5 minutes. |
| 24 Dec 23:24 | #1618 merged: the cluster deploy moves the nodes' clones to the deployed commit before its dump. |
| 25 Dec, earlier | A production deploy of `9835bf28` failed: its image was not in GHCR, because main's run for that commit was cancelled by a newer push. The newest commit with a successful run was recommended instead. |
| 25 Dec, afternoon (local) | **All XO VMs and the XO platform are gone, without access.** The owner decides to recover on Hetzner. |
| 25 Dec | The production `.env` is found to exist nowhere else. A dump downloaded from the bucket (`…020006Z.dump.age`) is tried with the candidate age key on the owner's machine: **it does not decrypt.** The backups are unreadable; production will start empty. |
| 25 Dec 20:14 | #1629 filed: production on one Hetzner VM, set up and deployed with Ansible. |
| 25 Dec 20:39 | #1630 merged (spec): PLT-018, production falls back to one Hetzner VM, everything done from `compose/hetzner/`. |
| 25 Dec, ~20:50 | The owner runs `setup` on the first Hetzner VM (from the VM itself): `failed=0`, the host firewall and keys-only SSH in place. |
| 25 Dec, ~21:00 | The first deploy fails: `no matching manifest for linux/arm64`. That VM is an **ARM CAX11**; the images are amd64 only. A new **x86 CPX32** is made. |
| 25 Dec 21:07 | #1631 merged: `compose/hetzner/` (playbooks, role `hetzner_host`, `scripts/hetzner.sh`), runbook `hetzner.md`, a test naming PLT-018. |
| 25 Dec, ~21:15 | `init-env.sh` had been run on the ARM VM; its `.env` is copied to the x86 VM by hand. `deploy.sh` run as root refuses the `.env` (it must be the deploy user's); `hetzner.sh deploy` runs it as `deploy`: `failed=0`. |
| 25 Dec, ~21:20 | The **staging** tunnel token is found in production's `.env`; it is replaced with production's and the stack redeployed. |
| 25 Dec 21:30 | The first `hetzner.sh backups` makes the dump but does not upload it: `BACKUP_AGE_RECIPIENT` is a post-quantum key (`age1pq1…`), which the script rejects and the VM's age 1.2.1 cannot use. A classic key is made. |
| 25 Dec 21:37 | `hetzner.sh backups`: `uploaded encrypted as production/2026-12-25/213711Z.dump.age`; the 5-minute line installed. The owner downloads it and decrypts it on their machine with the new key: **`the key reads the backups`**. |

## What went wrong

1. **The backups were never restore-tested.** The checks proved that a dump was made and uploaded, never that it
   could be read. The age private key had not been kept, and nothing in the process would have noticed before a
   restore was needed. This is what turned an outage into data loss.
2. **Each secret had one copy.** The production `.env` and the age private key lived only on machines (and in places)
   that are now gone. No step required a second copy or recorded that one existed.
3. **One platform held everything.** The three "independent" cluster nodes, the relay and the management plane were
   all on the same XCP-ng / Xen Orchestra installation. The cluster's failover (PLT-015) covers a node, not its
   platform.
4. **The cause is unknown**, and there was no monitoring outside that platform that would have shown when and how it
   failed.
5. **Slips during the recovery,** each caught by a check, none causing harm, all costing time:
   - an ARM VM, for amd64-only images; nothing checked the architecture before the deploy (#1636);
   - the staging tunnel token entered for production (the token prompt does not know which tunnel is which);
   - a post-quantum age key, accepted by `init-env.sh` and refused only by the first backup (#1637);
   - `deploy.sh` run as root, refused by its own ownership check.

## What went well

- **Everything needed was in the repository:** the Compose stack, the deploy and restore scripts, Ansible, and the
  runbooks. A new spec requirement, playbooks, a role, a script, a runbook, CI and a test went from issue to merged in
  under an hour, and a production VM was serving about two hours after the decision.
- **The checks refused the bad states instead of carrying on:** the `.env` ownership check, the image pull, the
  backup script's recipient check, and `backups.yml`, which installs the 5-minute line only after an upload succeeded.
- **The new backups were decrypted on the same day** as the first upload, closing the gap that caused the loss.
- **No secret or player data went into an issue, a PR or this chat.** The deploy and `.env` outputs stayed on the VM.

## Action items

| # | Item | Issue |
|---|---|---|
| 1 | A recurring decrypt check of a real dump (after the first upload, after any key or `.env` change, weekly until the event), recorded by date | #1635 |
| 2 | Hetzner `setup` refuses a non-x86 VM before changing anything | #1636 |
| 3 | `init-env.sh` rejects an age recipient that is not one classic `age1` key | #1637 |
| 4 | An owner checklist of where each secret is kept, twice (password manager plus offline), without values | #1638 |
| 5 | The owner's decision on Hetzner (EU) holding production's personal data, including minors' (PRV-006) | #1639 |
| 6 | After the event: post-quantum age keys (age 1.3 plus the script change) | #1640 |

Not taken as action items: finding the platform's cause (outside this repository's reach; the owner follows it up
with the platform's operators) and the load test of the new VM (#407, still open).
