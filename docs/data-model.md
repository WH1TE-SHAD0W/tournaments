# Data model

The schema **as built on `main`** (migrations `0000` to `0016`, checked against the code on 18 December
2026, #684). Source of truth: the Drizzle schemas re-exported by `apps/server/src/db/schema.ts` and the
SQL in `apps/server/migrations/`. Any change to a table, column, type, default, nullability, index,
constraint or stored value is a gated decision (AGENTS.md §1 item 5), and there are no migrations after
the 27 December freeze, except the SSTZ ones of #1648 and #1655 (owner's decision, 28 December 2026). Background on the planned entities: [03-data-and-api.md](03-data-and-api.md).

## Conventions (ADR 0010)
- Drizzle, one schema file per module (`apps/server/src/modules/<module>/schema.ts`; `divisions` also
  has `group-schema.ts`, `scoring` also has `live-schema.ts`), combined in `apps/server/src/db/schema.ts`;
  SQL migrations generated into `apps/server/migrations/`. CI checks that the schema matches the migrations.
- Migration `0000` creates the `unaccent` extension and the ICU collation `sk_sk_icu` (locale `sk-SK`).
  No column carries the collation: queries that sort by a name add `COLLATE "sk_sk_icu"` (I18N-005), and
  name search compares `unaccent(lower(…))` (I18N-006, `lib/search.ts`, `modules/registration/service.ts`).
- Secrets are stored as hashes: the PINs (scrypt, salted) and the personal-link token (SHA-256), each with an encrypted
  copy the console can show again (`lib/secret-copy.ts`, PLT-013, PRV-005). There is no registration key any more (REG-001, #1226). Admin passwords are hashed by Better Auth.
- `live_match_states` is one row per match in play, overwritten on every tap and deleted when the match
  ends (finish, retirement or walkover); single points are never stored as history (ADR 0006, LIV-001).
- Referees have no table; the name typed at match start is a column on the match (ADR 0007).
- Ids are text or uuid. Players, audit entries and issue flags use database-made uuids; most other rows
  get a uuid made by the server as text; divisions use readable ids such as `current-women`. A tournament's
  id is 10 characters from `a-z0-9`, made by the server (ADM-002); the tournament that existed before
  migration `0017` (#1024) was moved from `current` to such an id, and the ids made from `current` (its
  divisions, `current-kids` and so on) were kept (ADM-013). Times are `timestamptz`.
- Several stored values are `text` columns with a Drizzle enum (checked by the app, not by Postgres);
  only `player_status`, `player_source`, `member_state`, `division_pool`, `sponsor_category`, `detection_state` and
  `detection_decision` are Postgres enum types (see *Stored values*).

**PD** in the tables below marks a column that holds personal data. When it is removed is said in
*Personal data and when it is removed*.

## Tables

### `tournaments` (module `tournament`)
A tournament (ADM-002). Several can exist; until the organiser screens land (#1025–#1028) the services
work on the single stored tournament (the first by id, `lib/current-tournament.ts`).

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `id` | text, PK | no | | 10 characters `a-z0-9`, made by the server (ADM-002, ADM-013) |
| `name`, `date`, `venue` | text | no | | event details; `date` is `YYYY-MM-DD` |
| `status` | text | no | `'Draft'` | lifecycle: `Draft`, `Running`, `Completed`, `Archived` (ADM-002, ADM-012) |
| `settings` | text (JSON) | no | `'{}'` | settings object: `playerCap`, `waitlistEnabled`, `approvalMode`, `phoneEnabled`, `emailEnabled`, `matchFormats`, `standingsPoints`, `tiebreakOrder`, `queueDepth`, `noShowMinutes`, `tapToConfirm`, `targetGroupSize`, `groupCount`, `tvTimeoutIcon`, `support` (SPN-011) (`modules/tournament/validation.ts`) |
| `registration_key_hash` | text | yes | | not null = registration open (REG-001). Since #1226 it holds a random marker, never shown, sent or compared (the name is kept: no migration) |
| `referee_pin_hash` | text | no | | hash of the shared referee PIN (SCO-001, ADM-004) |
| `referee_pin_encrypted` | text | yes | | AES-256-GCM copy of the current PIN, key `PIN_ENCRYPTION_KEY` in `.env`; written with the hash and version; null when the PIN was set before the copy existed (ADM-004 item 4, PLT-013, PRV-005) |
| `pin_version` | integer | no | `1` | raised on every PIN change; older referee cookies stop working |
| `buffet_pin_hash` | text | yes | | hash of the shared buffet PIN; null until set, then every buffet sign-in is refused (BUF-001) |
| `buffet_pin_encrypted` | text | yes | | AES-256-GCM copy of the buffet PIN under its own key, derived from the same `PIN_ENCRYPTION_KEY` as the referee copy's (BUF-001 item 2, PLT-013) |
| `buffet_pin_version` | integer | no | `1` | raised on every buffet PIN change; older buffet cookies stop working (BUF-001 item 3) |
| `detection_on` | boolean | no | `true` | whether players are looked up in the SSTZ register by themselves; the organiser's switch in "Detekcie" (DET-011 item 5, #1657) |
| `owner_id` | text | yes | | the organiser who owns it → `user.id` (restrict); null until the server's next start gives the migrated tournament to the first `.env` account (ADM-013) |

### `players` (module `registration`)
Everyone who registered or was added (REG-*), in the shared pool until placed in a division.

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `id` | uuid, PK | no | random | |
| `tournament_id` | text | no | | the tournament → `tournaments.id` (restrict); index `players_tournament_id_idx` (ADM-011) |
| `name` | text | no | | full name (PRV-001), public only while `show_name` is true; otherwise every public answer carries `nickname` in its place (REG-008 item 5) **PD** |
| `show_name` | boolean | no | `true` | false: the player is shown publicly under the nickname (REG-008 item 5: `publicNameOf` and `publicNameSql` in `registration/public-name.ts`); check `players_hidden_name_has_nickname` |
| `nickname` | text | yes | | at most 30 characters (check `players_nickname_length`); null when `show_name` is true (REG-008 item 14, kept by the service) **PD** |
| `age` | integer | yes | | age, admin-only, never public **PD** |
| `sex` | text | yes | | `M`, `F` or `other` (from validation), admin-only **PD** |
| `phone` | text | yes | | only when the admin enables it (REG-002) **PD** |
| `email` | text | yes | | only when the admin enables it (REG-002) **PD** |
| `status` | `player_status` | no | `active` | `active`, `withdrawn`, `waitlist`, `pending` (REG-005, DIV-009) |
| `source` | `player_source` | no | `qr` | `qr` or `admin` |
| `division_id` | text | yes | | the player's division; null while in the pool (no foreign key) |
| `division_manual` | boolean | no | `false` | the admin placed the player by hand (DIV-003) |
| `phase` | integer | no | `1` | the player's phase, "Fáza" (DIV-012, #1317); a new player is in the latest phase |
| `personal_token_hash` | text | no | | SHA-256 of the personal-link token (REG-003); `deleted` after PRV-004 |
| `personal_token_encrypted` | text | yes | | the token encrypted, bound to `personal_token_hash`, for the admin's "Odkaz a QR" (REG-007 item 13; migration 0032, #1643); null: made before the column, or deleted; in no answer |
| `is_duplicate` | boolean | no | `false` | flagged as a possible duplicate (REG-004), admin-only |
| `club_player` | boolean | no | `false` | a club player (ADM-018), set by the admin only; ranked in the group, never a qualifier; admin-only, public routes show only the derived "mimo postupu" mark; replaced by `member_state` and dropped one release later (#1668) |
| `member_state` | `member_state` | no | `off` | the player's state (ADM-022, #1668): `off`, `club` or `sstz`; organiser's console only, never public (PRV-001 item 5) |
| `arrived_at` | timestamptz | yes | | when the organiser ticked the player as present (ADM-021, #1477); null means not present; organiser's console only, never public (PRV-001 item 7) |
| `final_placing` | integer | yes | | 1 to 4 once the division is final (BRK-006); check `players_final_placing_range` |
| `created_at`, `updated_at` | timestamptz | no | now | `updated_at` is also the edit version the admin screens send back |

### `divisions` (module `divisions`)
A division with its rules and stage (DIV-001, DIV-004). FK `tournament_id` → `tournaments.id` (on delete cascade).

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `id` | text, PK | no | | e.g. `current-kids`, `current-women` |
| `tournament_id` | text | no | | the tournament |
| `name` | text | no | | shown name, e.g. `Ženy` |
| `min_age`, `max_age` | integer | no | `0`, `120` | age range rule |
| `sex_rule` | text | no | `any` | `any`, `male`, `female` |
| `group_size` | integer | no | `4` | target group size (DIV-005) |
| `group_count` | integer | yes | | a fixed number of groups instead |
| `qualifiers_count` | integer | no | `2` | how many advance (per group or in total) (BRK-002) |
| `qualifiers_mode` | text | no | `per_group` | `per_group`, `total` |
| `bracket_mode` | text | no | `byes` | `byes`, `play_in` (BRK-004) |
| `tie_decider` | text | no | `head_to_head` | `head_to_head`, `sets_diff`, `points_diff` (RUL-010) |
| `tie_draw` | jsonb | yes | | recorded random draws, ids only (see the notes below) |
| `bracket_draw` | jsonb | yes | | unused since #1338 (column kept, no migration): it held the seed draw `{ seed, order }` of a division straight to its bracket (#893) |
| `best_of_overrides` | text (JSON) | no | `'{}'` | best-of per stage or playoff row: `group`, `playoffRows` (`preliminary`, `roundOf64`, `roundOf16`, `semiFinal`, `final`, counted from the final); older `playoffRounds` and `playoff` read only (DIV-010) |
| `stage` | text | no | `pool` | `pool`, `started`, `group_stage`, `playoffs`, `completed` (DIV-004) |
| `start_time` | timestamptz | yes | | when the division started |
| `one_group_playoff` | text | yes | | whether one group is followed by a bracket: `on`, `off`, or null for automatic (DIV-005 items 5 to 7, #1498) |
| `phase` | integer | no | `1` | the division's phase, "Fáza" (DIV-012, #1317) |
| `pool` | `division_pool` | no | `regular` | the pool of players the category belongs to, `regular` or `sstz`; never changes (DIV-015 item 10, #1668) |

### `groups` (module `divisions`, `group-schema.ts`)
A group of a division (DIV-005 to DIV-008). FKs: `division_id` → `divisions.id` (cascade), `table_id` →
`tables.id` (set null).

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `id` | text, PK | no | | |
| `division_id` | text | no | | the division |
| `name` | text | no | | group name shown on screens |
| `pinned` | boolean | no | `false` | the whole group is pinned (DIV-006) |
| `locked` | boolean | no | `false` | groups locked and fixtures made (DIV-008) |
| `table_id` | text | yes | | the table the whole group plays on (TAB-007) |
| `created_at`, `updated_at` | timestamptz | no | now | |

### `group_memberships` (module `divisions`, `group-schema.ts`)
A player's place in a group. No seed column (RUL-006). FKs: `group_id` → `groups.id` (cascade),
`player_id` → `players.id` (cascade).

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `id` | text, PK | no | | |
| `group_id` | text | no | | the group |
| `player_id` | uuid | no | | the player |
| `position` | integer | no | | order in the group (fixtures use it) |
| `pinned` | boolean | no | `false` | the player stays in this group on a redraw (DIV-006) |
| `pre_assigned` | boolean | no | `false` | placed on purpose by the admin (DIV-006 AC2) |
| `created_at`, `updated_at` | timestamptz | no | now | |

### `tables` (module `tables`)
A playing table (TAB-001). FK `tournament_id` → `tournaments.id` (cascade). The queue is not stored here: it is
the matches with this `table_id`, ordered by `queue_position`.

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `id` | text, PK | no | | |
| `tournament_id` | text | no | | the tournament |
| `label` | text | no | | name or number shown on screens |
| `status` | text | no | `free` | `free`, `in_play`, `out_of_service` |
| `event_seq` | integer | no | `0` | the table's live-event sequence number, raised in the same transaction as each `NOTIFY` (LIV-001, LIV-003) |

### `matches` (module `scoring`)
Every group, playoff and decider match (SCO-*, BRK-*, TAB-*). FKs: `division_id` → `divisions.id` (cascade);
`group_id` → `groups.id`, `player_a_id`, `player_b_id`, `winner_id` → `players.id`, `table_id` → `tables.id`
(all set null). `next_match_id` and `loser_next_match_id` have no foreign key.

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `id` | text, PK | no | | a uuid made by the server |
| `division_id` | text | no | | the division |
| `group_id` | text | yes | | the group, for group matches |
| `stage` | text | no | `group` | `group`, `playoff`, `decider` |
| `round` | integer | no | | round number (Berger round or bracket round) |
| `player_a_id`, `player_b_id` | uuid | yes | | the two players; null until known (bracket) |
| `table_id` | text | yes | | the table whose queue holds it |
| `queue_position` | integer | yes | | place in that table's queue (TAB-002) |
| `referee_name` | text | yes | | the name the referee typed at start (SCO-003) **PD** |
| `status` | text | no | `scheduled` | `scheduled`, `called`, `in_play`, `completed`, `walkover`, `retired`, `cancelled` |
| `best_of` | integer | no | `3` | 3, 5 or 7 (DIV-010) |
| `next_match_id`, `next_match_slot` | text | yes | | where the winner goes; slot `A` or `B` (BRK-005) |
| `loser_next_match_id`, `loser_next_match_slot` | text | yes | | where the loser goes (third-place match); slot `A` or `B` |
| `winner_id` | uuid | yes | | the winner once decided |
| `lock_device_id` | text | yes | | the phone that holds the match (SCO-003) |
| `lock_expiry` | timestamptz | yes | | when the lock lapses; renewed by each tap (SCO-004) |
| `version` | integer | no | `1` | optimistic lock for match mutations (PLT-001 AC3); a tap does not raise it |
| `created_at`, `updated_at` | timestamptz | no | now | |

### `games` (module `scoring`)
One finished or running set of a match (SCO-006). FK `match_id` → `matches.id` (cascade).

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `id` | text, PK | no | | |
| `match_id` | text | no | | the match |
| `index` | integer | no | | set number, from 1 |
| `points_a`, `points_b` | integer | no | `0` | the set score |
| `started_at`, `ended_at` | timestamptz | yes | | server times (SCO-014) |
| `created_at`, `updated_at` | timestamptz | no | now | |

### `live_match_states` (module `scoring`, `live-schema.ts`)
The live score of a match in play (LIV-001). PK and FK `match_id` → `matches.id` (cascade).

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `match_id` | text, PK | no | | the match |
| `current_set` | integer | no | `1` | the set being played |
| `points_a`, `points_b` | integer | no | `0` | points in the current set |
| `first_server` | text | no | `A` | `A` or `B`: who served first (serve indicator, RUL-002) |
| `timeout_end` | timestamptz | yes | | end of a running timeout (SCO-009) |
| `timeout_player` | text | yes | | `'A'` or `'B'` (check constraint): whose timeout runs; set on start, cleared on cancel and take-back, ignored once `timeout_end` has passed (SCO-009 item 8, #1086) |
| `last_tap_seq` | integer | no | `0` | last applied tap; the next must be `+1` (LIV-003) |
| `undo_history` | jsonb | yes | | point order of the current and finished sets, for undo only (RUL-003, SCO-008) |
| `created_at`, `updated_at` | timestamptz | no | now | |

### `issue_flags` (module `scoring` schema, used by `issue-flags`)
A problem a referee raises (SCO-010 item 3); the admin resolves it (TAB-006). FKs `table_id` → `tables.id`,
`match_id` → `matches.id` (both set null). No note column.

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `id` | uuid, PK | no | random | |
| `kind` | text | no | | `injury`, `dispute`, `table_problem` |
| `referee_name` | text | no | | the referee's typed name **PD** |
| `table_id`, `match_id` | text | yes | | where it happened |
| `created_at` | timestamptz | no | now | when raised |
| `resolved_at` | timestamptz | yes | | null = open |

### `refreshments` (module `buffet`)
One row per serving: each buffet confirm adds a row, with no limit per player (BUF-003, #1252). No row means not
received. Migration 0025 dropped the unique constraint `refreshments_tournament_player_unique` (`tournament_id`,
`player_id`) that migration 0021 created; existing rows were kept.

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `id` | uuid, PK | no | random | |
| `tournament_id` | text | no | | → `tournaments.id` (cascade) |
| `player_id` | uuid | no | | → `players.id` (cascade); also deleted when the player's data is deleted and the row stays anonymised (PRV-004) |
| `received_at` | timestamptz | no | | when the food was confirmed; the player's own page gets the latest one (SPN-009) |

No name, sex, age, contact or the buffet server's name (BUF-003 item 4); the server's typed name is in the audit entry.

### `diploma_template` (module `exports`)
One row per tournament: its diploma template (ADM-017 items 1 and 5; owner's answer on #1122, one row per tournament). The three files live in the file store (Cloudflare R2, ADM-017 item 2), never here.

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `tournament_id` | text, PK | no | | → `tournaments.id` (cascade); one template per tournament |
| `places` | jsonb | no | | keyed `"1"` to `"3"`, each `{ storageKey, sha256, contentType, slot: { x, y, width, height }, color, fontSize }`: the file's key `tournaments/<tournamentId>/diplomas/<place>-<sha256>`, its checksum, `image/png`, `image/jpeg` or `application/pdf`, the name slot in mm on A4 from the top-left corner, `#rrggbb` and the font size in points (6 to 144). Validated with zod before every write (`apps/server/src/modules/exports/diploma-templates/places.ts`) |
| `updated_at` | timestamptz | no | now | when it was last saved |

No personal data: artwork only, never a player's name.

### `sponsors` (module `sponsors`)
The tournament's sponsors (SPN-001), public by design. The console writes them (`/api/admin/t/<id>/sponsors`, SPN-002,
SPN-003) and anyone reads them (`/api/public/t/<id>/sponsors`, SPN-004). The limits on the texts, and at most 24 sponsors per tournament, are the
server's, not database constraints.

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `id` | uuid, PK | no | random | |
| `tournament_id` | text | no | | → `tournaments.id` (cascade) |
| `name` | text | no | | the sponsor's name |
| `category` | `sponsor_category` | no | `other` | `main`, `catering`, `media` or `other` |
| `public_text` | text | yes | | a short text on the public card |
| `website_url` | text | yes | | an `https://` link |
| `logo_key` | text | yes | | the logo's key in the file store, `tournaments/<tournamentId>/sponsors/<sponsorId>-<sha256>` (SPN-003); never returned |
| `logo_content_type` | text | yes | | `image/png`, `image/jpeg` or `image/webp` |
| `catering_item` | text | yes | | what a catering sponsor supplies, e.g. "Hot dog" |
| `thank_you_text` | text | yes | | a catering sponsor's text on the thank-you (SPN-010) |
| `sort_order` | integer | no | | the organiser's order; equal values by `created_at`, then `id` |
| `created_at` | timestamptz | no | | when it was added, set by the server |

No player data: company names, texts and logos only (SPN-002 item 10).

### `registry_searches` (module `detection`)
The answers of the public SSTZ register, one row per searched word, shared by all tournaments (DET-002, DET-010 item 1). The
people are mostly strangers who only share a surname. Index `registry_searches_expires_at_idx` (`expires_at`). Read and
written by `detection/search-cache.ts` (#1689); the worker (`detection/worker.ts`, #1659) starts the searches.

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `word` | text, PK | no | | the searched word or full name, without case and diacritics **PD**. One row, `!queue`, is no search: its `expires_at` is how long the whole queue waits after a `429` or `5xx`, and `9999-12-31` is a stop until a person asks (DET-003 items 3 and 5, #1659) |
| `people` | jsonb | no | `[]` | the people found, each `{ number, name, birthYear, club, licenceUntil }` (`RegisteredPerson` in `detection/schema.ts`) **PD** |
| `found_count` | integer | no | | how many the register said it found; over 240 with no people means "too many" |
| `men_numbers` | jsonb | yes | | the registration numbers in the answer for men; null until it was asked (DET-004 item 5) **PD** |
| `fetched_at`, `expires_at` | timestamptz | no | | when the answer came and until when it is valid (7 days) |

### `player_detections` (module `detection`)
A player's check in the SSTZ register, which is also its queue, and what the organiser set by hand (DET-005, DET-010 items 2 to
4, DET-011). At most one row per player; no row means the same as `unchecked`. For the organiser's console only, never public
(DET-009 item 2). Index `player_detections_next_attempt_at_idx` (`next_attempt_at`). The
queue is the rows in state `waiting` (`detection/queue.ts`, #1659).

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `player_id` | uuid, PK | no | | → `players.id` (cascade) |
| `state` | `detection_state` | no | `unchecked` | `unchecked`, `waiting`, `found`, `none` (no match), `manual_review` |
| `reason` | text | yes | | why it is `manual_review`: a code, never text from the register |
| `people` | jsonb | no | `[]` | the matching people, as in `registry_searches` with `sex` (`M`, `F` or null) **PD** |
| `found_count` | integer | no | `0` | how many people matched, also above the 10 kept (DET-006 Default) |
| `decision` | `detection_decision` | yes | | `confirmed` or `rejected` by the organiser (DET-008) |
| `decided_numbers` | jsonb | no | `[]` | the registration numbers the decision is about **PD** |
| `attempts` | integer | no | `0` | failed tries of the running check (DET-003 item 4) |
| `next_attempt_at` | timestamptz | yes | | when the check was queued or may be tried next; null when the player does not wait. A wait or a stop of the whole queue is not here but in the row `!queue` of `registry_searches` |
| `checked_at`, `decided_at` | timestamptz | yes | | the last finished check, the decision |
| `licence_until` | date | yes | | the licence's end date, from the register, of the person of DET-006 item 4 **PD** |
| `licence_active` | boolean | yes | | whether that is the tournament's date or later |
| `licence_override` | boolean | yes | | active or not as set by hand; null follows the register (DET-011 item 2) |
| `auto_check` | boolean | no | `true` | "Overovať automaticky" for this player (DET-011 item 4) |

### `audit_entries` (module `audit`)
Who changed what (ADM-005, PLT-001 AC4). Not written for taps. No foreign keys, so an entry outlives what it names.

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `id` | uuid, PK | no | random | |
| `who` | varchar(255) | no | | the admin's e-mail, or `referee: <typed name> (<device id>)` **PD** |
| `what` | varchar(100) | no | | the action, e.g. `player.delete`, `match.retire`, `division.update` |
| `before`, `after` | jsonb | yes | | the changed values; may hold player fields such as a name **PD** |
| `match_id` | uuid | yes | | the match concerned |
| `player_id` | uuid | yes | | the player concerned |
| `tournament_id` | text | yes | | the tournament concerned (ADM-011); null for an entry about no tournament, such as an account approval; filled for entries older than migration `0017` |
| `created_at` | timestamptz | no | now | |

Indexes: `audit_entries_created_at_idx` (`created_at DESC`), `audit_entries_match_id_idx`,
`audit_entries_player_id_idx`, `audit_entries_what_idx`,
`audit_entries_tournament_id_created_at_idx` (`tournament_id`, `created_at DESC`).

### `idempotency_requests` (module `idempotency`)
The stored reply per request id (PLT-001 AC2). Index `idempotency_created_at_idx` (`created_at`).

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `request_id` | text, PK | no | | the client's request id |
| `route` | text | no | | method and path it was used on |
| `status` | integer | no | | HTTP status of the first reply |
| `response_body` | text | no | | the first reply, encrypted with a key derived from the server secret; may hold player names **PD**; a personal link made by the admin is left out (PRV-005 item 10) |
| `created_at` | timestamptz | no | now | replies older than 48 hours are pruned |

### `rate_limits` (module `rate-limit`)
Counters for PLT-004. Index `rate_limits_window_start_idx` (`window_start`).

| Column | Type | Null | Default | What it is for |
|---|---|---|---|---|
| `key` | text, PK | no | | what is counted: `ratelimit:<address>` (registration), `addr:<scope>:<hash>:<address>` and `dev:<scope>:<hash>:<device>` (PIN and admin sign-in), `auth-mail:<hash of the e-mail>` (reset and verification mails) **PD** (IP address) |
| `count` | integer | no | `1` | tries in the window |
| `window_start` | timestamptz | no | now | start of the window |

### Better Auth tables (module `auth`): `user`, `session`, `account`, `verification`
The accounts (ADM-001, ADM-009, ADM-010). The `.env` accounts are created at start as approved platform
admins; organiser sign-up arrives with #1025.

| Table | Columns | What it is for |
|---|---|---|
| `user` | `id` text PK; `name` text; `email` text unique **PD**; `email_verified` boolean; `image` text null; `role` text default `organiser`; `approval_status` text default `pending`; `created_at`, `updated_at` | one row per account; `/api/admin` needs `role = platform_admin` until per-tournament access lands (#1025) |
| `session` | `id` text PK; `expires_at`; `token` text unique; `created_at`, `updated_at`; `ip_address` text null **PD**; `user_agent` text null; `user_id` → `user.id` (cascade) | admin sessions |
| `account` | `id` text PK; `account_id`; `provider_id`; `user_id` → `user.id` (cascade); `access_token`, `refresh_token`, `id_token`, `access_token_expires_at`, `refresh_token_expires_at`, `scope`; `password` (hash); `created_at`, `updated_at` | the e-mail and password credential |
| `verification` | `id` text PK; `identifier`; `value`; `expires_at`; `created_at`, `updated_at` | password-reset and e-mail verification tokens |

## Stored values
Changing one is a schema change.

| Column | Values | Kind |
|---|---|---|
| `players.status` | `active`, `withdrawn`, `waitlist`, `pending` | Postgres enum `player_status` |
| `players.source` | `qr`, `admin` | Postgres enum `player_source` |
| `players.member_state` | `off`, `club`, `sstz` | Postgres enum `member_state` |
| `divisions.pool` | `regular`, `sstz` | Postgres enum `division_pool` |
| `players.sex` | `M`, `F`, `other` | text, checked by zod |
| `players.final_placing` | 1 to 4 | integer, check constraint |
| `players.personal_token_hash` | a SHA-256 hex, or `deleted` | text |
| `player_detections.state` | `unchecked`, `waiting`, `found`, `none`, `manual_review` | Postgres enum `detection_state` |
| `player_detections.decision` | `confirmed`, `rejected` | Postgres enum `detection_decision` |
| `sponsors.category` | `main`, `catering`, `media`, `other` | Postgres enum `sponsor_category` |
| `tournaments.status` | `Draft`, `Running`, `Completed`, `Archived` | text enum (app) |
| `divisions.sex_rule` | `any`, `male`, `female` | text enum (app) |
| `divisions.stage` | `pool`, `started`, `group_stage`, `playoffs`, `completed` | text enum (app) |
| `divisions.qualifiers_mode` | `per_group`, `total` | text enum (app) |
| `divisions.bracket_mode` | `byes`, `play_in` | text enum (app) |
| `divisions.tie_decider` | `head_to_head`, `sets_diff`, `points_diff` | text enum (app) |
| `divisions.one_group_playoff` | `on`, `off` (null: automatic) | text enum (app), nullable |
| `tables.status` | `free`, `in_play`, `out_of_service` | text enum (app) |
| `matches.stage` | `group`, `playoff`, `decider` | text enum (app) |
| `matches.status` | `scheduled`, `called`, `in_play`, `completed`, `walkover`, `retired`, `cancelled` | text enum (app) |
| `matches.next_match_slot`, `matches.loser_next_match_slot` | `A`, `B` | text enum (app), nullable |
| `live_match_states.first_server` | `A`, `B` | text enum (app) |
| `issue_flags.kind` | `injury`, `dispute`, `table_problem` | text enum (app) |
| `user.role` | `organiser`, `platform_admin` (ADM-010) | text enum (app) |
| `user.approval_status` | `pending`, `approved`, `rejected` (ADM-009) | text enum (app) |

## Indexes and constraints
Besides primary keys and the foreign keys listed with each table:

| Name | On | Kind |
|---|---|---|
| `players_tournament_id_idx` | `players.tournament_id` | btree |
| `audit_entries_tournament_id_created_at_idx` | `audit_entries` (`tournament_id`, `created_at DESC`) | btree |
| `players_final_placing_range` | `players.final_placing` | check: null or 1 to 4 |
| `players_nickname_length` | `players.nickname` | check: null or at most 30 characters |
| `players_hidden_name_has_nickname` | `players` (`show_name`, `nickname`) | check: `show_name OR nickname IS NOT NULL` |
| `user_email_unique` | `user.email` | unique |
| `session_token_unique` | `session.token` | unique |
| `audit_entries_created_at_idx`, `…_match_id_idx`, `…_player_id_idx`, `…_what_idx` | `audit_entries` | btree |
| `idempotency_created_at_idx` | `idempotency_requests.created_at` | btree |
| `rate_limits_window_start_idx` | `rate_limits.window_start` | btree |
| `registry_searches_expires_at_idx` | `registry_searches.expires_at` | btree |
| `player_detections_next_attempt_at_idx` | `player_detections.next_attempt_at` | btree |

No other index exists; foreign-key columns have no index of their own.

## Personal data and when it is removed

| Where | What | When it is removed (as built) |
|---|---|---|
| `players.name` | full name (public while `show_name` is true) | on "delete this player" (PRV-004, built): a player with results keeps the row as `Anonymný hráč`; one without results loses the row. Otherwise kept for the tournament history. |
| `players.nickname` | the public name of a player who hides the full name (REG-008) | on "delete this player" (REG-008 item 9, built), from the record and every audit entry. Otherwise kept, like the name. |
| `players.age`, `sex`, `phone`, `email` | admin-only data | on "delete this player" (built). After the event, once its divisions are final (PRV-003): **not built yet (#438)**. |
| `players.personal_token_hash` | hash of the link | set to `deleted` on "delete this player" |
| `players.personal_token_encrypted` | encrypted copy of the link | set to null on "delete this player"; one left by an older version of the app goes within 10 minutes (`lib/expired-rows.ts`) |
| `matches.referee_name`, `issue_flags.referee_name` | the referee's typed name | kept; no removal is built |
| `audit_entries.who`, `before`, `after` | admin e-mail, referee name and device id, changed player fields | the deleted player's entries are anonymised on "delete this player" (built); otherwise kept |
| `idempotency_requests.response_body` | replies that may name players (encrypted) | pruned after 48 hours; replies naming a deleted or merged player are cleared at once |
| `refreshments` | each time a player received food | with the player's data (PRV-004) or the tournament |
| `registry_searches` | names, birth years and clubs of people in the SSTZ register, and the searched word | within 10 minutes after `expires_at`, by the timer of PRV-003 item 4 (`lib/expired-rows.ts`); the searches of a deleted player's name at once, and all of them with the event data (DET-009 items 5 and 6, #1659) |
| `player_detections` | the same of the people who match a player | with the player's row (cascade); with "delete this player" also when the anonymous record stays, and with the event data (DET-009 items 5 and 6, #1659) |
| `rate_limits.key` | client IP address | 24 hours after the window started, by a timer that runs every 10 minutes (PRV-003 item 4) |
| `user.email`, `user.name` | the admins' own data | kept while the admin account exists; defined by the server's environment (ADM-001) |
| `session.ip_address`, `session.user_agent`, `verification.identifier` | the admins' own data | once the session or the code has expired, by the same timer (PRV-003 item 4) |

Backups (PLT-007) hold whatever the database held when they were taken; PRV-004 asks that backups taken
after a deletion do not hold the data.

## Notes per migration

### Detections of SSTZ players (migration 0034, #1657)
The enums `detection_state` and `detection_decision`, the tables `registry_searches` and `player_detections`, and
`tournaments.detection_on` (boolean, not null, default `true`); nothing else changes (DET-010). Owner's approved schema change,
allowed after the freeze by the owner's decision of 28 December 2026 (#1655). It only adds, so the image before it works on
the migrated database, and going forward again needs no extra step.

### Sponsors (migration 0029, #1388)
The enum `sponsor_category` and the table `sponsors` (SPN-001), with no index and no check constraint; nothing else
changes.

### Public name or nickname (migration 0028, #1408)
`players.show_name` (boolean, not null, default `true`) and `players.nickname` (text, nullable), with the two check
constraints above and no index (REG-008 item 4). Existing players keep `show_name = true` and no nickname. The clash
check of REG-008 item 2 runs in the service, under the registration lock: it compares `nicknameKey` (`packages/rules`) of
every name and nickname of the tournament, which no index can hold.

### Phases (migration 0026, #1317)
- `players.phase` and `divisions.phase` (integer, not null, default `1`, no index, no new table; owner's decision
  on #1317, 2026-12-20). The default fills every existing row with phase 1. The tournament's latest phase is the
  highest phase of its divisions and players. "Vytvoriť ďalšiu fázu" (`POST /api/admin/t/<id>/divisions/next-phase`,
  DIV-012 item 3) moves every division in stage `pool` and every active player not in a started division to the next
  phase in one transaction, audited as `division.next_phase` with counts only. A player moved into a division takes its
  phase.

### Columns added for the playoffs (migration 0012, #186)
- `divisions.qualifiers_mode` (text, `per_group` default; `qualifiers_count` holds the number for either mode).
- `divisions.one_group_playoff` (text, nullable, no default, no index; `on`, `off`, or null): see [One-group playoff](#one-group-playoff-migration-0031-1498). Until migration 0031 it was `small_division_choice` (migration 0015, #206), unused since #1338.
- `divisions.bracket_draw` (jsonb, nullable, #893): unused since #1338 (owner's answer on #1321): the column stays, no migration (no migrations after the freeze), and nothing reads it; merging two players (`merge.ts`) still clears a legacy draw that names the removed record, so no stale id is left. It held the seed draw of a division that went straight to its bracket; that path is retired (DIV-005 item 4, BRK-004 items 4 to 6).
- `divisions.tie_draw` (jsonb, nullable): the recorded random draws of the division, a list: `{ version: 1, draws: [{ kind, key, position, players, seed, chosen, spots? }], departures? }`, ids only (no names). `kind` is `seed_order` (level players who all qualify: of different groups, RUL-010 Default, or of one group, RUL-010 items 4 and 5, #1525, #1533) or `tie_decider` (the admin's decider for a tie for the last spot, BRK-003, or for a tie inside one group that crosses the cut, RUL-010 item 5, where every player is of that group and a draw's `chosen` is their whole order: `decider` is `play_in`, `mini_round_robin` or `draw`; a draw keeps its `seed` and `chosen`, the other two keep their `matchIds`). `key` names the tie (finishing position plus the exact players and groups); a tie inside one group is found by its players alone, so its record stays valid when only the cut moves; any other draw is used only for a tie with that key; a draw counts only if drawing again from its `seed` gives its `chosen`. A finished decider also counts for the players left when others of it withdrew, got a club mark or moved up in their group (RUL-010 item 2, #1622). `departures` (a list of `{ decider, playerId, because }`, ids only) is written when a player withdraws or gets a club mark: who left the tie of a finished decider in use then, that player (`because`) or one who moved up behind them; `decider` is the decider's first match, or for a draw its `key`. The notes of a player go when the club mark is taken off. A decider counts for a smaller tie only when every missing player is noted, so a column without `departures` (written before #1622) uses every decider only for exactly its own players. Read entry by entry with zod; an entry that cannot be read is ignored but kept when the column is written, and a column that is not this envelope is never overwritten.
- `divisions.bracket_mode` values replaced by `byes` / `play_in`; existing rows became `byes`.
- `matches.next_match_slot`, `matches.loser_next_match_slot` (text `A`/`B`, nullable).
- `players.final_placing` (integer, nullable, 1 to 4).

### Issue flags (migration 0013, #184)
`issue_flags`: `id` uuid, `kind`, `referee_name` text, `table_id` and `match_id` (nullable, set null on delete), `created_at`, `resolved_at` (nullable; null means open). No note column (SCO-010 item 3).

### Nullable age and sex (migration 0014, #725)
`players.age` and `players.sex` are nullable so they can be removed after the event (PRV-003). A player deleted under PRV-004 who has results keeps the row with `name` = `Anonymný hráč`, `age`, `sex`, `phone`, `email` and `personal_token_encrypted` null, and `personal_token_hash` = `deleted` (no hash shape, so no link matches it; it also marks the row as deleted); a player without results loses the row. No column was added (#372). Registration, the admin forms and the import still require both; a player without them is never placed in a division by a guess.

### The group's table (migration 0016, #926)
`groups.table_id` (text, nullable, no default, no index beyond the foreign key; references `tables.id`, `ON DELETE SET NULL`). The table the whole group plays on (TAB-007 item 7, RUL-012 item 1). Empty until the division starts and the app assigns it; when the table is deleted, the field is cleared and the group is assigned again.

### The referee PIN copy (migration 0020, #1067)
`tournaments.referee_pin_encrypted` (text, nullable): the AES-256-GCM copy of the referee PIN (ADM-004 item 4). Null for a PIN set before it existed.

### The buffet PIN and refreshments (migration 0021, #1089)
`tournaments.buffet_pin_hash`, `buffet_pin_encrypted` (text, nullable) and `buffet_pin_version` (integer, not null, default 1), and the `refreshments` table (BUF-001, BUF-003).

### Diploma templates (migration 0024, #1123)
The `diploma_template` table (ADM-017). Lands after the 29 December event: no migrations after the 27 December freeze.

### Club players (migration after #1317's, #1323)
`players.club_player` (boolean, not null, default `false`, no index): ADM-018, owner's approved schema change. Set only
through `PUT /api/admin/players/:id/club-player` (request id; audited as `player.club_player` with the flag only, no
name), refused once the player's division is in `playoffs` or `completed` (409 `INVALID_STATE`, field `clubPlayer`).
A club player under 18 is counted and started only in an adult division, one whose whole range is 18 or over, never in 0–18 (DIV-001 items 6 and 7, DIV-004 item 3, ADM-018 Default); at qualification
they are passed to the rules as `ineligible` (RUL-009 item 4). Public standings rows carry `ineligible` only
(DSH-004 item 3, PRV-001 item 5); the column itself is never public or exported.

### The player's state and the category's pool (migration 0033, #1668)
`players.member_state` (enum `member_state`: `off`, `club`, `sstz`; not null, default `off`, no index; ADM-022 item 9) and
`divisions.pool` (enum `division_pool`: `regular`, `sstz`; not null, default `regular`, no index; DIV-015 item 10), owner's
approved schema change, allowed after the freeze by the owner's decision of 28 December 2026 (#1648). The migration sets
`member_state` to `club` for every row with `club_player` and changes nothing else; existing categories are `regular`. A
player's pool follows from their state and is not stored.
`players.club_player` stays until one release later. Every write sets both columns through `memberStateColumns`
(`apps/server/src/modules/registration/schema.ts`), so the image before this migration works on the migrated database and
reads the right mark after a rollback. That image writes only `club_player`, so a mark it sets on the migrated database
(after a rollback, or while a deploy has migrated but the old app still runs) is missing from `member_state`. It still
counts: `memberStateOf` (same file) reads Klub from `club_player` and only SSTZ from `member_state`. Before `club_player`
is dropped, this brings the columns back in step, once every node runs the newer image:
`UPDATE players SET member_state = CASE WHEN club_player THEN 'club' ELSE 'off' END::member_state WHERE club_player <> (member_state = 'club');`

The state is set through `PUT /api/admin/t/<id>/players/:id/state` with `{ "state": "off" | "club" | "sstz" }` (request id;
audited as `player.member_state` with ids and states only). Between Off and Klub it follows ADM-018. To or from SSTZ the
player leaves their category and group, `division_manual` is cleared and `phase` becomes the latest one of the other pool;
unplayed matches of a locked group are deleted. Refused with 409 `INVALID_STATE`, field `state` (ADM-022 item 4). The older
`PUT …/club-player` stays for screens that are still open. A category gets its pool when it is created (`pool` on
`POST …/divisions`, `regular` when left out) and `POST …/divisions/next-phase` takes the pool it moves; the latest phase is
counted within one pool. A move by hand into the other pool is 409 `INVALID_STATE`, field `pool` (DIV-015 item 7).

### Attendance (migration 0030, #1477)
`players.arrived_at` (timestamptz, nullable, no default, no index, no backfill): ADM-021, owner's approved schema change.
Set and cleared through `PUT /api/admin/players/:id/arrived` with `{ "arrived": true | false }` (request id; audited as
`player.arrived` with the flag only, no name); a player who is not `active` is refused (409 `INVALID_STATE`, field
`arrived`). A repeated tick keeps the first time. A player added by hand gets it at once unless they land on the waitlist; QR
registration and import leave it empty. Merging keeps the earlier time of the two; a withdrawal keeps it; a delete that
keeps the row clears it. `GET /api/admin/players?arrived=true|false` filters the active players by it.

### One-group playoff (migration 0031, #1498)
`divisions.one_group_playoff` (text, nullable, no default, no index; `on`, `off`, null for automatic): DIV-005 items 5 to 7,
owner's approved schema change. The migration renames the unused `small_division_choice` (`RENAME COLUMN`) and sets every
old value (`one_group`, `straight_to_bracket`) to null. An image built before it reads the old column name and does not
work on a migrated database, so a rollback past it is not possible without renaming the column back.
Set through `PATCH /api/admin/divisions/:id` with `{ "oneGroupPlayoff": "on" | "off" | null }`, also after the groups are
locked; refused once the bracket is confirmed or the division is completed (409 `INVALID_STATE`, field `oneGroupPlayoff`).
Audited as `division.update` with the division before and after. When a change gives the division a bracket, the
`players.final_placing` values fixed from its group standings are cleared in the same transaction. What it decides is one function, `skipsBracket` in
`packages/rules`: only one group can be without a bracket, always with fewer than 4 eligible players; null means no
bracket under 6 players who are not withdrawn.
