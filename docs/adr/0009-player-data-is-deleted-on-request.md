# 0009. Player data is kept for the tournament history, deleted on request, and age and sex are removed after the event

- **Status:** Accepted
- **Date:** 2026-12-14
- **Source:** Product Spec v0.3 §13 (Privacy); `docs/03-data-and-api.md`; `context.md` §6

## Context
The venue is in Slovakia and the server in Ireland, so GDPR applies, and some players are minors.
Names are public on the dashboard and TV because players know each other.

## Decision
Names and results are kept for the tournament history until a player asks for deletion. Age and sex
are removed once the event is over and its divisions are final. A "delete this player" admin action
removes or anonymises everything about that player, including audit entries, and backups taken
afterwards no longer contain them. Sex is visible to the admin only; age is never shown publicly.
Personal-link tokens, the registration key and the referee PIN are stored only as hashes; pages send
`Referrer-Policy: no-referrer`; names and tokens are stripped from logs and error reports (Sentry).
This is the only deletion of records; everything else is withdrawn, cancelled or superseded.

## Consequences
The audit log is not append-only for player data: the delete action must reach it. Backups taken
before a deletion still hold the data until they age out; the retention of backups must be short and
stated. Whether DkIT may host this data at all is still open (`context.md` §8 item 9).

## Verification
No test result was provided.

## Amendment (2026-12-19)
Owner decision #1226: the registration key was removed. The registration QR code and address are the
tournament's plain `/t/<id>/register`, and the open or closed registration window is the only gate
(REG-001), so there is no key to store; the sentence above about "the registration key" no longer applies.
Personal-link tokens and the referee PIN are still stored only as hashes (the PIN also as an encrypted
copy, PRV-005). Implemented by #1238.

## Amendment (2026-12-25)
Owner's decision (#1643): a personal-link token is also stored as an encrypted copy, like the referee PIN, so the admin
can show a player's link again (PRV-005 item 1). "Delete this player" removes the copy with the hash (PRV-004).

## Amendment (2026-12-28)
Owner's decision (#1649): an import of a database copy (ADM-023) replaces all records; it is the platform admin's own
restore, not a deletion of a player.

## Alternatives considered
- **Keep everything forever:** not lawful for age and sex once the divisions are final.
- **Anonymise everything after the event:** loses the tournament history the organisers want.
