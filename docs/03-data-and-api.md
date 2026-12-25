# Stored data, actions and privacy

> Background and design, imported from the 14 December 2026 hand-over. The testable requirements are in `docs/specs/`: `platform.md`, `privacy.md` and `admin.md`; the schema as built is `docs/data-model.md`. Where this page and a spec differ, the spec decides (ADR 0002).


All entities live in Postgres. The live state is one overwritten row per match in play.

## Entities
The tables, columns, stored values and indexes as built are in [data-model.md](data-model.md); that page
wins over this outline. Where each planned entity lives:

| Entity | Table(s) as built |
|---|---|
| Tournament | `tournaments` (settings as JSON; the registration window's open marker; referee PIN as a hash; PIN version) |
| Division | `divisions` |
| Player | `players` (with `player_status` and `player_source`) |
| Group, GroupMembership | `groups`, `group_memberships`. No seeds (RUL-006 AC2) |
| Table | `tables`; the queue is the matches on that table ordered by `matches.queue_position` |
| Match | `matches` (referee name typed on the match only, SCO-003) |
| Game (set) | `games` |
| LiveMatchState | `live_match_states`: overwritten on every tap, removed when the match ends (LIV-001, LIV-007) |
| IssueFlag | `issue_flags` (SCO-010 item 3) |
| User | Better Auth `user`, `session`, `account`, `verification` (role `admin`) |
| AuditEntry | `audit_entries`. Never a token, the PIN or the registration key (ADM-005 AC3) |
| RateLimit | `rate_limits` (PLT-004 AC1) |
| Stored replies | `idempotency_requests` (PLT-001 AC2) |

Referees have no records of their own.

## Actions (HTTP endpoints, zod-validated)
Register, add or edit player, suggest and accept division split, start division, generate and shuffle groups, pin, swap, move, generate fixtures, deal table queues, start match (lock), tap point, finish set, finish match, undo, timeout, walkover, retire, take over, reassign or reorder queue, confirm bracket, advance stage, export, delete a player's data.

Every mutation carries a request id (PLT-001 AC2). A repeat of the same request id gets the first reply (without a personal link the admin made, PRV-005 item 10) and changes nothing; stored replies are kept for 48 hours (PLT-001 Default). A mutation on a match also carries the match's version, and a stale version is refused with `409` (PLT-001 AC3). A tap also carries the match's sequence number and the device id (LIV-003 AC1); a tap checks the version but does not raise it (SCO-005 Default). Every mutation except a tap writes an audit entry (PLT-001 AC4); an entry per tap would be a point history (SCO-005 Default, LIV-001 AC3).

## Public read endpoints
Tournament summary, tables with live state (`GET /api/public/tables/:id`, with its sequence number), matches and standings, and the player by token (`GET /api/player?token=`, REG-003; its `player` carries the player's own `id`, which the page draws as the buffet QR, BUF-008); and the bracket per division (`GET /api/public/bracket?divisionId=`, DSH-005: rounds, links, results and the third-place match). `GET /api/config` gives the web app its public settings (PLT-002 AC3). Public fields only; no age, sex, phone, email or token hashes (PLT-002, PRV-001). The one referee field is the typed name of a table's match in play (`current.refereeName`, SCO-003 item 3, #971); the lock and device ids are never public.

## Privacy (GDPR)
The venue is in Slovakia and the server in Ireland, so GDPR applies; some players are minors.
- Names are public on the website and TV. Sex is visible to the admin only. Age is never shown publicly (PRV-001).
- Collect only what is needed; the form states the purpose, that names and results are kept for the tournament history, and how to ask for deletion (REG-002, PRV-002).
- Names and results are kept until a player asks for deletion. Once the tournament and all its divisions are completed, an admin action, run only after confirmation, removes every player's age, sex, phone and email (PRV-003).
- A "delete this player" admin action, after a confirmation that names the player, removes or anonymises everything about that player, including audit entries. Backups taken afterwards do not hold their data (PRV-004).
- Personal-link tokens and the referee PIN are stored as hashes, each with an encrypted copy that only the console shows (PRV-005); registration has no key (REG-001). Pages send `Referrer-Policy: no-referrer`. Names, tokens, keys and the PIN are kept out of logs and error reports (PRV-005 AC2, AC3; PLT-006).

## Export
CSV of final placings per division, and CSV of all matches with set scores, players and winner; PDF results per division; printable diplomas (ADM-007, ADM-008, BRK-006). Exports hold names and results only, never age, sex, phone or email (ADM-007 AC3).
