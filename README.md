# Table tennis tournament app

A phone-first web app that runs a one-day table tennis tournament: players register by QR code,
referees score by tapping on their phones, admins run everything, and a live dashboard with a TV
mode shows every table, the group standings and the playoff bracket. The whole UI is in Slovak.
The app name and logo are still open (`context.md` §8 item 7).

First event: **29 December 2026**, Slovakia, about 70 players. Code freeze 27 December.

- What and why: [`context.md`](context.md)
- Requirements: [`docs/specs/`](docs/specs/README.md) · Plan: [`docs/roadmap.md`](docs/roadmap.md) ·
  Decisions: [`docs/adr/`](docs/adr/README.md) · All docs: [`docs/`](docs/README.md)
- How work is done here: [`AGENTS.md`](AGENTS.md), [`docs/workflow.md`](docs/workflow.md)

## Stack
pnpm monorepo, TypeScript: React SPA (Vite, TanStack Router and Query, Tailwind, shadcn/ui,
i18next) · Hono on Node with WebSockets · PostgreSQL with Drizzle, live events by `LISTEN/NOTIFY` ·
pure rules in `packages/rules` · Docker Compose behind Cloudflare Tunnel.

## What it can do
Each delivered requirement is listed below by module and requirement ID; each feature PR keeps this
list current ([`FAC-005`](docs/specs/factory.md)). See the [user guide](docs/guide/README.md),
[roadmap](docs/roadmap.md), and [module specs](docs/specs/README.md) for usage, planned waves, and
full acceptance criteria.

### Application modules

#### Rules ([`docs/specs/rules.md`](docs/specs/rules.md))
- **Partially delivered (other requirements are listed in their specs and await their entries here):**
  - `RUL-009`: Qualifiers per group or as a division total, in seed order, with the cross-group comparison and the tie for the last spot named (`packages/rules/src/qualifiers.ts`, `packages/rules/src/matchResult.ts`).
  - `RUL-010`: A tie for the last qualifying spot is settled by the division's criterion, then a play-in, a mini round-robin or a seeded random draw (`packages/rules/src/tieDecider.ts`, `packages/rules/src/tieRoundRobin.ts`, `packages/rules/src/tieDraw.ts`).
  - `RUL-011`: The playoff bracket in byes or play-in mode with a third-place match, how many matches each player would play in each mode, and group-mates kept apart in the first match (`packages/rules/src/bracket.ts`, `packages/rules/src/bracketPlacement.ts`, `packages/rules/src/bracketCompare.ts`).
  - `RUL-012`: Matches are dealt from the Berger order into per-table queues (`packages/rules/src/masterOrder.ts`, `packages/rules/src/tableAllocation.ts`).
  - `RUL-013`: A blocked queue head is swapped for a ready match, or the queue is reported blocked (`packages/rules/src/blockedHead.ts`, `packages/rules/src/queueChange.ts`).

#### Slovak language ([`docs/specs/i18n.md`](docs/specs/i18n.md))
- **Partially delivered (remaining items await their issues):**
  - `I18N-001` (item 1): `i18next` configured with Slovak (`sk`) as the default language and typed feature namespaces in `apps/web/src/locales/sk/` (`apps/web/src/lib/i18n.ts`, `apps/web/src/types/i18next.d.ts`).
  - `I18N-005`: Names sort in Slovak order via PostgreSQL ICU `sk_sk_icu` collation and `Intl.Collator('sk')` (`apps/server/migrations/0000_overrated_scrambler.sql`, `apps/server/src/lib/i18n-db.test.ts`).
  - `I18N-006`: Name search ignores diacritics and case via PostgreSQL `unaccent` extension (`apps/server/migrations/0000_overrated_scrambler.sql`, `apps/server/src/lib/i18n-db.test.ts`).

#### Admin console ([`docs/specs/admin.md`](docs/specs/admin.md))
- **Implemented:**
  - `ADM-001`: Admins sign in with email and password under `/api/auth` (no public sign-up). The server creates the accounts from `ADMIN_1_*` and `ADMIN_2_*` in `.env` when it starts, and `pnpm --filter server admin:create` adds or resets one by hand (`apps/server/src/modules/auth/`). The screens are in `apps/web/src/features/admin/`: sign-in at `/admin/sign-in`, forgotten password, reset and email verification, and a session guard that sends every other `/admin` path to the sign-in screen.
  - `ADM-005` (item 2): The admin sees the audit log at `/admin/audit`, newest first, a page of 50 at a time, filtered by match, player and kind (`apps/web/src/features/audit/`; the server answer is `listAuditEntries` in `apps/server/src/modules/audit/service.ts`). The prototype's text search is left out: the server answers only those three exact filters.
  - `ADM-004`: The admin sets and changes the shared referee PIN on the setup screen (4 to 8 digits, leading zeros kept; the confirmation and warning before a change). The server stores only a hash, answers whether one is set, bumps the PIN version so every referee cookie is refused, and writes an audit entry without the PIN (`apps/web/src/features/setup/RefereePinPanel.tsx`, `apps/server/src/modules/tournament/`).
- **Partially delivered (ADM-002 item 2 only; the other items await their issues):**
  - `ADM-002` item 2: The admin starts the tournament (Koncept to Prebieha) and completes it (Prebieha to Ukončený) on the setup screen. Each step is asked first in a dialog that names what changes and lists what is still missing (a warning only). A lost answer is sent again with the same request id; a refused step reads the record again and says so (`apps/web/src/features/setup/LifecyclePanel.tsx`, `lifecycle-api.ts`; server: `apps/server/src/modules/tournament/routes.ts`, `service.ts`).

#### Registration ([`docs/specs/registration.md`](docs/specs/registration.md))
- **Implemented:**
  - `REG-001`: The admin opens and closes registration on the setup screen: a new key for each opening, the QR code and the full address to print or project, copy, and a full-screen view. A closed window and an old key are refused (`apps/web/src/features/setup/RegistrationPanel.tsx`, `registration-api.ts`; server: `apps/server/src/modules/tournament/service.ts`, `apps/server/src/modules/registration/routes.ts`).
  - `REG-007` (items 1, 2, 3): the admin adds, edits and withdraws players, and imports them from a pasted list or a CSV or text file: a preview of every row (valid, invalid with the reason, or a possible duplicate), the confirmed save with the parent or guardian confirmation for the whole import, and the counts of the answer (`apps/web/src/features/players/ImportDialog.tsx`, `import-api.ts`, `import-model.ts`; server: `apps/server/src/modules/registration/service.ts` `previewBulkImport`, `executeBulkImport`).
  - `REG-003` (items 1 to 4): the personal link opens `/player?token=`. A working link shows the player page (item 3, `apps/web/src/features/player/`); an unknown or deleted link shows the neutral "link not valid" page (item 4). A stored link is forgotten only when the server answers 404 with the code NOT_FOUND for that very token; any other failure keeps it (`apps/web/src/features/registration/PlayerPlaceholder.tsx`, `apps/server/src/modules/public/player-routes.ts`).
- **Partially delivered (other requirements are listed in their specs and await their entries here):**
  - `REG-005` (items 1, 2, 3): The player cap and the waitlist, the approval mode with accept and refuse in the review of the waiting players on the admin players screen (`apps/server/src/modules/registration/service.ts` `acceptPlayer`, `apps/web/src/features/players/PendingReview.tsx`), and the status on the confirmation page. The admin raises the cap on its own screen, which awaits #245.
  - `REG-004` (item 3): the admin is warned about players who share a name (ignoring case, diacritics and extra spaces), whatever their age and sex, on the admin players screen: a closed summary with the count, each player's age, sex, division and registration time, and an edit button that opens the edit form. Withdrawn players do not count (`apps/web/src/features/players/SharedNames.tsx`, `shared-names-model.ts`).
  - `REG-004` (item 2, the merge part): the possible duplicates on the admin players screen (same name, age and sex): the count, both records side by side, one merge button per pair, and a confirmation that shows both records with the earlier registration preset to stay (the admin can swap them). A refusal names its reason, and the match count only where matches are in the way (`apps/server/src/modules/registration/merge.ts`, `apps/web/src/features/players/DuplicatePairs.tsx`, `MergeDialog.tsx`, `duplicates-model.ts`, `duplicates-api.ts`). Deleting a player (PRV-004) waits for #372.

#### Dashboard and player view ([`docs/specs/dashboard.md`](docs/specs/dashboard.md))
- **Implemented:**
  - `DSH-006` (items 1, 2): The player page from the personal link (`/player?token=`) shows the name, the division, the place in the group with the group table, the matches with their results from the player's side, the next match with its table, and the banner "TVOJ ZÁPAS JE VYHLÁSENÝ" with the table and the opponent while the match is called (`apps/web/src/features/player/`; server: `apps/server/src/modules/public/player-page.ts`, which gives each match its `tableId`). The page follows the live feed of its open matches' tables: a call, a start or a queue move asks it again at once, a score tap does not. It also asks on a timer: every 30 s, every 10 s while an open match has no table yet, every 3 s while the socket is down. Data older than two minutes, or a failed refresh, is said to be possibly old inside the banner. The banner is announced once per call and table.
- **Partially delivered:**
  - `DSH-002` (item 1, server part): `GET /api/public/tables` gives every table with its status, current match with live sets and points, and its own queue, with its sequence number; the Tables tab waits for its web issue (`apps/server/src/modules/live/tables-snapshot.ts`, `public/routes.ts`).
  - `TAB-006` (item 1): The control room board at `/admin/control` shows every table with its status, the match in play with its sets and points, the next match, and every table's queue, kept live (`apps/web/src/features/control-room/`; the server answer is `GET /api/admin/tables/board`, admin session only, in `apps/server/src/modules/tables/routes.ts`). A score tap updates its card at once; any other change of a table reads the board again; while the live socket is down the board is read every 3 s. Items 2 (issue flags) and 3 (the board's actions) wait for their issues.
  - `TAB-003` (item 4, server side): With the tournament setting `tapToConfirm` on, refilling a queue and swapping a blocked head wait for the admin; the queue still moves up and calls its next match. `GET /api/admin/tables/pending-moves` lists the waiting refills and swaps with a version; `POST /api/admin/tables/pending-moves/confirm` applies them all when that version is still current (else 409 `STALE_VERSION`); switching the setting off applies them at once (`apps/server/src/modules/tables/service.ts`, `routes.ts`). The admin's screen is #395.
  - `TAB-005` (item 2): the banner on the player page, see `DSH-006` above; item 1 on the dashboard and the TV card waits for its issues (`docs/specs/tables.md`).

#### Divisions and groups ([`docs/specs/divisions.md`](docs/specs/divisions.md))
- **Implemented:**
  - `DIV-001`: A new tournament gets the divisions `Deti`, `Muži 18–35`, `Muži 36–65`, `Muži 65+` and `Ženy` with their age ranges and sex rules (`createDefaultDivisions`, `apps/server/src/modules/divisions/service.ts`). On the divisions screen the admin edits a division's age range and sex rule until its groups are generated; "Bez hornej hranice" means no upper limit (`apps/web/src/features/divisions/`, `PATCH /api/admin/divisions/:id`). Ages are stored as typed.
  - `DIV-002` (items 1, 2, 3, 4): The admin sees the suggested split of the pool with the count per division, the players no division fits (with the reason) and the divisions under 3 players, and changes, leaves out or accepts single players; nothing is assigned before the accept and a manual move is never overwritten (`apps/web/src/features/divisions/SplitSuggestionCard.tsx`, `SplitReviewDialog.tsx`, `split-model.ts`, `split-api.ts`; server: `getDivisionSuggestion` and `acceptDivisionSplit` in `apps/server/src/modules/divisions/service.ts`).
  - `DIV-006` (items 1, 2; item 3 retired): The admin runs and re-runs the random draw until the groups lock, with the uneven-groups warning when the draw leaves one; before the draw the admin places a chosen player in a group on purpose and pins a player or a whole group, and the draw keeps pinned players and groups where they are and fills a pinned group to its normal size (`apps/web/src/features/groups/GroupsScreen.tsx`, `api.ts`; server: `runDivisionDraw`, `placePlayerInGroup`, `setPlayerPin`, `setGroupPin` in `apps/server/src/modules/divisions/service.ts`). No seeds.
  - `DIV-003` (item 2, the board control): On the groups board the admin moves a player who has not played out of a locked group into a locked group of any division, or into a division whose groups are not locked (joining without a group), after a confirmation that names the target and says the unplayed matches are deleted; the server's refusal reason is shown (`apps/web/src/features/groups/LockedMovePanel.tsx`; server: `movePlayersDivision` in `apps/server/src/modules/divisions/service.ts`).
  - `DIV-007` (items 1 to 4): On the groups board the admin swaps two players or moves one to another unlocked group, by tap or drag; an uneven size after a move shows a warning and is allowed; the preview lists every change since the last save, and Uložiť zmeny sends them in order after the board is read again; every swap and move writes an audit entry (`apps/web/src/features/groups/GroupsScreen.tsx`, `groups-model.ts`; server: `swapPlayers` and `movePlayer` in `apps/server/src/modules/divisions/service.ts`). Known gap: swap and move carry no version yet, so a change another admin makes between that read and the save can still be overwritten; a version field is a schema change and is not in this release.
  - `DIV-009` (items 1, 2): A player withdrawn before the groups lock leaves his group and division; after the lock his unplayed matches become walkovers to the opponents, his played matches stand and the standings follow. A match in play and a playoff slot without an opponent are left alone and counted (`apps/server/src/modules/registration/service.ts` `withdrawPlayer`, `apps/server/src/modules/scoring/walkover.ts` `recordWithdrawalWalkovers`; `POST /api/admin/players/:id/withdraw`). Item 1's screen is #290.
  - `DIV-010` (items 1, 2, 3): The admin sets best of 3, 5 or 7 for the group stage, the preliminary round and each playoff round on the setup screen, and per division; a match keeps the sets it was created with (`apps/web/src/features/setup/MatchFormatPanel.tsx`, `DivisionFormatPanel.tsx`, `BestOfField.tsx`, `format-labels.ts`, `setup-model.ts`; server: `resolveMatchBestOf` and `createMatch` in `apps/server/src/modules/scoring/service.ts`).
  - `DIV-008` (items 1, 2, 3): On the groups screen the admin locks the groups of the shown division, with the same confirmation as the divisions card (it names every group with fewer than two players, which gets no match), and reads each group's schedule by round, with the resting player of an odd group (`apps/web/src/features/groups/GroupsScreen.tsx`, `schedule-model.ts`; read: `GET /api/public/standings`).
  - `TAB-001` (item 1): The admin sets the tables on the setup screen: a label per table, 4 to 10 tables, one added or removed at a time, the removal asked first; the screen says how many are missing below 4 and why a button is off (`apps/web/src/features/setup/TablesPanel.tsx`, `TableRemoveDialog.tsx`, `tables-api.ts`, `tables-model.ts`; server: `apps/server/src/modules/tables/`). Item 2 on the screen waits for its issue.

#### Playoffs ([`docs/specs/playoffs.md`](docs/specs/playoffs.md))
- **Partially delivered (remaining items await their issues):**
  - `BRK-004` (items 1 and 3, server side): The admin's bracket preview in mode byes and play-in with how many matches each player would play under each, nothing saved (`GET /api/admin/playoffs/:divisionId/bracket-preview`); confirming it in the chosen mode creates every bracket match with its links and its round's best-of and deals the known pairings into the table queues (`POST /api/admin/playoffs/:divisionId/bracket`; `apps/server/src/modules/playoffs/service.ts`, `packages/rules/src/bracketPreview.ts`). The preview screen is #413.
  - `BRK-001` (item 3): Confirming the bracket moves the division to `playoffs` (`confirmBracket`, through the divisions service).

#### Live system ([`docs/specs/live.md`](docs/specs/live.md))
- **Implemented:**
  - `LIV-001`: A tap is one transaction that writes the live state and sends the event (`apps/server/src/modules/scoring/tap.ts`).
  - `LIV-003` (items 1 to 4): Taps are applied strictly in order, by device and sequence number (`apps/server/src/modules/scoring/tap.ts`); a device without the lock is refused with the state, and the lock runs out after 2 minutes (SCO-004: `live-guard.ts`, `takeover.ts`); the reply for a repeated request id is stored in the tap's own transaction (`runStoredMatchMutation` in `apps/server/src/modules/scoring/match-version.ts`).
  - `LIV-007` (items 1, 2): Finishing a set writes its Game row and audit entry in one transaction with its events, and does not move the queue; finishing a match writes the winner and status, moves the queue up and removes the live row, in one transaction with its events. A match is finished under the tournament's queue lock (`apps/server/src/modules/scoring/confirm-set.ts`, `finish-match.ts`).
  - `LIV-009` (items 1, 2): Two server instances deliver every event; a reconnecting screen loads the table's snapshot and continues from the next event (`apps/server/src/modules/live/`, `apps/web/src/lib/live/`).
- **Partially delivered (remaining items await their issues):**
  - `LIV-005` (items 1, 2): `GET /api/public/tables/:id` gives one table's state with the sequence number it reflects; the screen loads it after `subscribed` and reloads it after a gap or a resync (`apps/server/src/modules/live/snapshot.ts`, `apps/web/src/lib/live/snapshot-loader.ts`); item 3, the referee device, awaits its issue.

#### Referee scoring ([`docs/specs/scoring.md`](docs/specs/scoring.md))
- **Implemented:**
  - `SCO-005` (items 1 to 4): the scoring screen has two panels, one point per tap through the queue, the score and the sets, the serve marker PODÁVA (`apps/web/src/features/referee/serve.ts`, `ScoringScreen.tsx`, which uses `currentServer` from `packages/rules`), Undo (#387) and the 44 px tap targets; the taps are applied by the server (`apps/server/src/modules/scoring/tap.ts`).
  - `SCO-002`: The referee's list (`apps/web/src/features/referee/MatchList.tsx`, `list-model.ts`) is grouped by table, each table's next matches first, with the lock shown as own, other or expired and live through `lib/live` (`live-list.ts`); the server side is `listRefereeMatches` in `apps/server/src/modules/scoring/service.ts`.
  - `SCO-006` (items 1 to 3): the question that finishes a set opens by itself for a finished confirmed score (not for a waiting point), Confirm stores the set through the same sender as a tap and opens the next one at 0:0 (or stores a won set), Cancel keeps the set open with the panels off and Undo on, and the question comes back only from its button or for the next finished set (`apps/web/src/features/referee/FinishSetDialog.tsx`, `ScoringScreen.tsx`, `tap-queue.ts`; server `confirm-set.ts`).
  - `SCO-008` (items 1, 2): undo takes back the last point, or reopens the last confirmed set (the deciding set too), with one audit entry per undo (`apps/server/src/modules/scoring/undo.ts`, `POST /api/referee/matches/:id/undo`); the referee's Undo button is on the scoring screen (#387, `apps/web/src/features/referee/`).
  - `SCO-007` (items 1 to 3): `POST /api/referee/matches/:id/finish` finishes a match that its confirmed sets have won: the winner and status `completed`, the table freed and its queue moved up, the live row removed, one audit entry, and the match and standings events in one transaction (`apps/server/src/modules/scoring/finish-match.ts`). The question that asks the result opens for a stored won match (on a reload too), with the sets and the points of every set, the deciding one included (the referee list carries the finished sets as `score.games`; `FinishMatchDialog.tsx`, `tap-queue.ts`). Confirm sends the finish with the same request id on a retry, and a stored finish goes back to the list with its notice once (`MatchList.tsx`, #408). Playoff progression is not part of it.
- **Partially delivered (remaining items await their issues):**
  - `SCO-003` (items 1, 2): The start sheet (name, first server, "Začať zápas") and the refusals (`StartSheet.tsx`, `MatchList.tsx`); item 3, the referee name shown on TV, awaits the TV screen. The scoring screen itself (#368, with Undo from #387 and the serve marker from #386) is built, and so is the finish of a won match (SCO-007, #408).
  - `SCO-004` (items 1, 2, 4): a match lock runs out 2 minutes after the database's clock and every accepted action extends it; a takeover after confirmation (or of an expired lock) moves the lock and is audited; the old device is refused with `MATCH_LOCKED` and the state (`apps/server/src/modules/scoring/live-guard.ts`, `takeover.ts`). Item 3, the admin takeover, is mounted under `/api/admin/matches` (`createAdminMatchRoutes`); the confirmation screen awaits its web issue.
  - `SCO-009` (items 2, 3, server part): `POST /api/referee/matches/:id/timeout/start` starts the one-minute timeout and `/timeout/cancel` cancels it early; the end time is set from the server clock and kept only in the live row, each action sends a score event and writes one audit entry (`apps/server/src/modules/scoring/timeout.ts`); the countdown on the referee's phone and the TV card (item 1) awaits its web issue.
  - `SCO-010` (item 1, server part): `POST /api/referee/matches/:id/walkover` records a walkover for either player on a match that has not started: status `walkover`, the flagged default (sets needed, no points), the table freed and its queue moved on, one audit entry (`apps/server/src/modules/scoring/walkover.ts`); the referee's confirmation is on the list's start sheet (`apps/web/src/features/referee/WalkoverSheet.tsx`, #369); item 3 (flag an issue: injury, dispute, table problem, with the referee's name) is `POST /api/referee/matches/:id/flag` with its sheet on the scoring screen (`IssueSheet.tsx`, #391); a retirement is item 2 and awaits its issue, and playoff progression is not part of it yet.
  - `SCO-010` (item 2, server part): `POST /api/referee/matches/:id/retire` records a retirement mid-match (`in_play`, the lock holder, the version and `seq` checked): the opponent of the retiring side wins, status `retired`, the sets and points played are kept (RUL-014 AC2), the table freed and its queue moved on, one audit entry `match.retire` (`apps/server/src/modules/scoring/retire.ts`); the confirmation and the referee screen await their web issue.
  - `SCO-011` (items 1, 2): the no-show timer runs to the server's `noShowAt` on the start sheet, without a start button; when it runs out the referee is prompted to record a walkover (`apps/web/src/features/referee/NoShowTimer.tsx`, #394).
  - `SCO-012` (items 1, 2, server part): `POST /api/referee/matches/:id/correct` replaces the set scores of a completed match while its stage is open (a group match while the division is at `group_stage`, a playoff match while it is at `playoffs`); the sets are checked with the rules (RUL-001), a winner change of a playoff match waits for the knock-on preview (item 3, #415); each correction writes one audit entry `match.correct` with the typed referee name, the old and new sets (`apps/server/src/modules/scoring/correct.ts`).

#### Platform ([`docs/specs/platform.md`](docs/specs/platform.md))
- **Partially delivered (remaining items await their issues):**
  - `PLT-009` (item 2): Playwright WebKit e2e setup at phone (`390×844`) and TV (`1920×1080`) viewports (`e2e/`).
  - `PLT-011` (item 1): Tournament seed script with synthetic Slovak names (`apps/server/src/modules/tournament/seed.ts`).
  - `PLT-005` (item 1): `GET /health` answers `200` when Postgres, the migrations and the LISTEN connection are up, otherwise `503`, with no personal data (`apps/server/src/modules/health/`). The Compose check still asks `GET /`; the uptime monitor (item 2) awaits its issue.

The remaining application modules (`SCO` beyond the items listed, `LIV` beyond the items listed, `TAB` beyond `TAB-001` and `TAB-005` item 2, `BRK`, `DSH` beyond `DSH-006`, `PRV`, `DIV` beyond `DIV-001`, `DIV-002`, `DIV-006`, `DIV-007`, `DIV-008`, `DIV-009` and `DIV-010`, and `ADM` beyond `ADM-001`, `ADM-004` and `ADM-005`) await Wave 1+.

### Factory ([`docs/specs/factory.md`](docs/specs/factory.md))
- **Implemented:**
  - `FAC-008`: The whole factory is described in one place (`factory/scripts/check-factory-docs.mjs`, `.github/workflows/factory.yml`).
  - `FAC-014`: The factory files describe this repository (`factory/scripts/check-factory-drift.mjs`, `.github/workflows/factory.yml`).
- **Partially delivered (remaining items await their issues):**
  - `FAC-003` (item 2): PR template requires test-to-requirement mapping (`.github/pull_request_template.md`).
  - `FAC-005` (items 1, 4 — README capability list): this list in `README.md`, kept current by each feature PR; guide pages, roadmap updates, and the README CI check await their issues.
  - `FAC-006` (item 1): PR template includes a **Lessons** section (`.github/pull_request_template.md`).
  - `FAC-013` (items 1, 3, 4, 5): ticket gatherer script (`factory/scripts/gather-ticket.mjs`) and automated `status:*` issue labels (`.github/workflows/issue-status.yml`, `factory/scripts/issue-status-labels.mjs`); PR-body CI check (item 2) awaits its issue.
  - `FAC-016` (item 1): secrets guard blocks committing, printing, or copying `.env` files or real secrets (`factory/guards/secrets-guard.mjs`); tracked-`.env` CI check (item 2) awaits its issue.

## Quick start
Arrives with the scaffold: [`docs/guide/quick-start.md`](docs/guide/README.md).
