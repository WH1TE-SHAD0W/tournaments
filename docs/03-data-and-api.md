# Stored data, actions and privacy

> Background and design, imported from the 14 December 2026 hand-over. The testable requirements are in `docs/specs/`: `platform.md`, `privacy.md` and `admin.md`; the schema as built is `docs/data-model.md`. Where this page and a spec differ, the spec decides (ADR 0002).


All entities live in Postgres. The live state is one overwritten row per match in play.

## Entities
| Entity | Fields (outline) |
|---|---|
| Tournament | settings, status, registration key (hashed), referee PIN hash and PIN version |
| Division | tournament, rules (age range, sex), group size or count, qualifiers, bracket mode, tie decider, best-of overrides, stage (`pool`, `started`, `group_stage`, `playoffs`, `completed`), start time |
| Player | name, age, sex, status (`active`, `withdrawn`, `waitlist`, `pending`), source (`qr`, `admin`), division (null while in the pool), personal token hash |
| Group, GroupMembership | seed, position, pinned |
| Table | label, status (`free`, `in_play`, `out_of_service`), queue, event sequence number |
| Match | stage, round, player A and B (null until known), table, queue position, referee name, status (`scheduled`, `called`, `in_play`, `completed`, `walkover`, `retired`, `cancelled`), best of, bracket links, winner, lock device id, lock expiry, version |
| Game (set) | match, index, points A and B, started at, ended at |
| LiveMatchState | match, current set and points, first server, timeout end, last tap sequence number. Overwritten on every tap, removed when the match finishes |
| User | email, password (Better Auth), role (`admin` now, Organiser later) |
| AuditEntry | who, what, before, after, when |
| RateLimit | key (IP or device), count, window start |

Referees have no records.

## Actions (HTTP endpoints, zod-validated, audited)
Register, add or edit player, suggest and accept division split, start division, generate and shuffle groups, pin, swap, move, generate fixtures, deal table queues, start match (lock), tap point, finish set, finish match, undo, timeout, walkover, retire, take over, reassign or reorder queue, confirm bracket, advance stage, export, delete a player's data. Every mutation carries a request id for idempotency and the match version for optimistic locking.

## Public read endpoints
Tournament summary, tables with live state, matches, standings, bracket per division, player by token. Public fields only; no age, sex or token hashes.

## Privacy (GDPR)
The venue is in Slovakia and the server in Ireland, so GDPR applies; some players are minors.
- Names are public on the website and TV. Sex is visible to the admin only. Age is never shown publicly.
- Collect only what is needed; the form states the purpose, that names and results are kept for the tournament history, and how to ask for deletion.
- Names and results are kept until a player asks for deletion. Age and sex are removed once the event is over and its divisions are final.
- A "delete this player" admin action removes or anonymises everything about that player, including audit entries and backups taken afterwards.
- Personal-link tokens are stored only as hashes. Pages send `Referrer-Policy: no-referrer`. Names and tokens are stripped from error reports.

## Export
CSV of final placings, all matches with set scores and players; PDF results; printable diplomas.
