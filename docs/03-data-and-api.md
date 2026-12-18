# Stored data, actions and privacy

> Background and design, imported from the 14 December 2026 hand-over. The testable requirements are in `docs/specs/`: `platform.md`, `privacy.md` and `admin.md`; the schema as built is `docs/data-model.md`. Where this page and a spec differ, the spec decides (ADR 0002).


All entities live in Postgres. The live state is one overwritten row per match in play.

## Entities
| Entity | Fields (outline) |
|---|---|
| Tournament | settings, status, registration key (hashed), referee PIN hash and PIN version (PRV-005, SCO-001) |
| Division | tournament, rules (age range, sex), group size or count, qualifiers, bracket mode, tie-break criterion (RUL-010 AC4), best-of overrides, stage (`pool`, `started`, `group_stage`, `playoffs`, `completed`), start time |
| Player | name, age, sex, phone and email (only when the admin enables them), status (`active`, `withdrawn`, `waitlist`, `pending`), source (`qr`, `admin`), division (null while in the pool), personal token hash |
| Group, GroupMembership | position, pinned, pre-assigned. No seeds (RUL-006 AC2) |
| Table | label, status (`free`, `in_play`, `out_of_service`), queue, event sequence number |
| Match | stage, round, player A and B (null until known), table, queue position, referee name (typed on the match only, SCO-003), status (`scheduled`, `called`, `in_play`, `completed`, `walkover`, `retired`, `cancelled`), best of, bracket links, winner, lock device id, lock expiry, version |
| Game (set) | match, index, points A and B, started at, ended at |
| LiveMatchState | match, current set and points, first server, timeout end, last tap sequence number, point order for undo (RUL-003 AC4). Overwritten on every tap, removed when the match finishes (LIV-001, LIV-007) |
| User | email, password (Better Auth), role (`admin` now, Organiser later) |
| AuditEntry | who, what, before, after, when. Never a token, the PIN or the registration key (ADM-005 AC3) |
| RateLimit | key (IP or device), count, window start (PLT-004 AC1) |

Referees have no records of their own.

## Actions (HTTP endpoints, zod-validated)
Register, add or edit player, suggest and accept division split, start division, generate and shuffle groups, pin, swap, move, generate fixtures, deal table queues, start match (lock), tap point, finish set, finish match, undo, timeout, walkover, retire, take over, reassign or reorder queue, confirm bracket, advance stage, export, delete a player's data.

Every mutation carries a request id (PLT-001 AC2). A repeat of the same request id gets the first reply and changes nothing; stored replies are kept for 48 hours (PLT-001 Default). A mutation on a match also carries the match's version, and a stale version is refused with `409` (PLT-001 AC3). A tap also carries the match's sequence number and the device id (LIV-003 AC1); a tap checks the version but does not raise it (SCO-005 Default). Every mutation except a tap writes an audit entry (PLT-001 AC4); an entry per tap would be a point history (SCO-005 Default, LIV-001 AC3).

## Public read endpoints
Tournament summary, tables with live state (`GET /api/public/tables/:id`, with its sequence number), matches and standings, and the player by token (`GET /api/player?token=`, REG-003); and the bracket per division (`GET /api/public/bracket?divisionId=`, DSH-005: rounds, links, results and the third-place match). `GET /api/config` gives the web app its public settings (PLT-002 AC3). Public fields only; no age, sex, phone, email or token hashes (PLT-002, PRV-001). The one referee field is the typed name of a table's match in play (`current.refereeName`, SCO-003 item 3, #971); the lock and device ids are never public.

## Privacy (GDPR)
The venue is in Slovakia and the server in Ireland, so GDPR applies; some players are minors.
- Names are public on the website and TV. Sex is visible to the admin only. Age is never shown publicly (PRV-001).
- Collect only what is needed; the form states the purpose, that names and results are kept for the tournament history, and how to ask for deletion (REG-002, PRV-002).
- Names and results are kept until a player asks for deletion. Once the tournament and all its divisions are completed, an admin action, run only after confirmation, removes every player's age, sex, phone and email (PRV-003).
- A "delete this player" admin action, after a confirmation that names the player, removes or anonymises everything about that player, including audit entries. Backups taken afterwards do not hold their data (PRV-004).
- Personal-link tokens, the registration key and the referee PIN are stored only as hashes (PRV-005). Pages send `Referrer-Policy: no-referrer`. Names, tokens, keys and the PIN are kept out of logs and error reports (PRV-005 AC2, AC3; PLT-006).

## Export
CSV of final placings per division, and CSV of all matches with set scores, players and winner; PDF results per division; printable diplomas (ADM-007, ADM-008, BRK-006). Exports hold names and results only, never age, sex, phone or email (ADM-007 AC3).
