# Data model

The schema **as built**, kept by `documenter` whenever a migration lands. Until the first migration
(wave 1), the planned entities are the table in `docs/03-data-and-api.md` (*Entities*); every column
name, type, nullability, index and stored enum value not written there is a gated decision (AGENTS.md
§1 item 5), asked, not defaulted.

## Conventions (ADR 0010)
- Drizzle, one schema file per module (`apps/server/src/modules/<module>/schema.ts`), combined in
  `apps/server/src/db/schema.ts`; SQL migrations in `apps/server/migrations/`.
- Player names use an ICU `sk` collation; name search goes through `unaccent` (I18N-005, I18N-006).
- Secrets are stored as hashes only: registration key, referee PIN, personal-link tokens (PRV-005).
- `LiveMatchState` is one row per match in play, overwritten on every tap and removed when the match
  finishes; individual points are never stored as history (ADR 0006).
- Referees have no table; the name typed at match start is a column on the match (ADR 0007).

## Stored enum values (from the spec; changing one is a schema change)
| Entity.field | Values |
|---|---|
| Division.stage | `pool`, `started`, `group_stage`, `playoffs`, `completed` |
| Division.bracket_mode | `byes` (default), `play_in` |
| Division.tie_decider | `head_to_head` (default), `sets_diff`, `points_diff` |
| Division.qualifiers_mode | `per_group` (default), `total` |
| Match.stage | `group`, `playoff`, `decider` |
| Match.next_match_slot, Match.loser_next_match_slot | `A`, `B` (nullable) |
| Player.final_placing | 1 to 4 (nullable; check constraint) |
| IssueFlag.kind | `injury`, `dispute`, `table_problem` |
| Player.status | `active`, `withdrawn`, `waitlist`, `pending` |
| Player.source | `qr`, `admin` |
| Table.status | `free`, `in_play`, `out_of_service` |
| Match.status | `scheduled`, `called`, `in_play`, `completed`, `walkover`, `retired`, `cancelled` |
| User.role | `admin` (Organiser later) |

## Columns added for the playoffs (migration 0012, #186)
- `divisions.qualifiers_mode` (text, `per_group` default; `qualifiers_count` holds the number for either mode).
- `divisions.small_division_choice` (text, nullable, no default, no index; `one_group` or `straight_to_bracket`; migration 0015, #206). The admin's choice for a division under 6 active players (DIV-005 item 3); null until chosen. Set (or cleared with null) only through `PATCH /api/admin/divisions/:id`, refused at 6 or more active players and from the group lock on, and audited as `division.small_choice`. Group generation uses `one_group` as one group; `straight_to_bracket` refuses group generation until the bracket can start without groups.
- `divisions.tie_draw` (jsonb, nullable): the recorded random draws of the division, a list: `{ version: 1, draws: [{ kind, key, position, players, seed, chosen, spots? }] }`, ids only (no names). `kind` is `seed_order` (level players of different groups who all qualify, RUL-010 Default) or `tie_decider` (the admin's decider for a tie for the last spot, BRK-003: `decider` is `play_in`, `mini_round_robin` or `draw`; a draw keeps its `seed` and `chosen`, the other two keep their `matchIds`). `key` names the tie (finishing position plus the exact players and groups); a draw is used only for a tie with that key and only if drawing again from its `seed` gives its `chosen`. Read entry by entry with zod; an entry that cannot be read is ignored but kept when the column is written, and a column that is not this envelope is never overwritten.
- `divisions.bracket_mode` values replaced by `byes` / `play_in`; existing rows became `byes`.
- `matches.next_match_slot`, `matches.loser_next_match_slot` (text `A`/`B`, nullable).
- `players.final_placing` (integer, nullable, 1 to 4).

## Issue flags (migration 0013, #184)
`issue_flags`: `id` uuid, `kind`, `referee_name` text, `table_id` and `match_id` (nullable, set null on delete), `created_at`, `resolved_at` (nullable; null means open). No note column (SCO-010 item 3).

## Nullable age and sex (migration 0014, #725)
`players.age` and `players.sex` are nullable so they can be removed after the event (PRV-003). A player deleted under PRV-004 who has results keeps the row with `name` = `Anonymný hráč`, `age`, `sex`, `phone` and `email` null and `personal_token_hash` = `deleted` (no hash shape, so no link matches it; it also marks the row as deleted); a player without results loses the row. No column was added (#372). Registration, the admin forms and the import still require both; a player without them is never placed in a division by a guess.

## The group's table (migration 0016, #926)
`groups.table_id` (text, nullable, no default, no index beyond the foreign key; references `tables.id`, `ON DELETE SET NULL`). The table the whole group plays on (TAB-007 item 7, RUL-012 item 1). Empty until the division starts and the app assigns it; when the table is deleted, the field is cleared and the group is assigned again.

## Tables as built
None yet.
