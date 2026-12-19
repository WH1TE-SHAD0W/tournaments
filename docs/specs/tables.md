# Spec: tables and queues

- **Module:** tables, per-table match queues, calling players and the live control room; `apps/server/src/modules/tables`, `apps/web/src/features/control-room` · **Prefix:** TAB · **Epic:** #26, #27
- **Intent:** `context.md` §4 item 6 · **ADRs:** 0006 · **Design:** `docs/01-rules.md` (Per-table queues), `docs/02-flows.md` (Live control room)

## Purpose
Each table has its own queue of upcoming matches, and the TV shows that table's queue. In the group
stage the app gives each group a table and the whole group plays there, one group after another;
playoff matches go to the table free soonest. Tables are shared across divisions, and the admin can
move a whole group before it starts and rearrange single matches at any time.

## Requirements

### TAB-001 The admin defines the tables
- **Status:** accepted
- **Delivered by:** item 1 by #269 (the tables panel on the setup screen, `apps/web/src/features/setup/TablesPanel.tsx`, `tables-api.ts`, `tables-model.ts`), and as changed on 2026-12-19 (the numbered picker, the minimum of 2, the legacy-label Default) by #1219 (`TablesPanel.tsx`, `tables-model.ts`; limits in `packages/rules/src/tableLimits.ts`, used by `createTable` and `deleteTable` in `apps/server/src/modules/tables/service.ts`); items 2 and 3 (for group matches) server side by #301 (`updateTable` in `apps/server/src/modules/tables/service.ts`; this delivered the earlier rule for group matches, back to the pool); item 2 on the screen by #346 (the out-of-service control on each board card, `apps/web/src/features/control-room/TableServiceControl.tsx`, `table-status-api.ts`); item 3 as changed on 2026-12-18 (groups move whole, a started group's remaining matches with it, one by one to the least busy table; playoff matches back to the pool; a table back in service takes work as one that runs out) by #930 (`planDeal` in `apps/server/src/modules/tables/deal-plan.ts`, through `updateTable`)
- **Acceptance:**
  1. The admin defines 2 to 12 tables, each labelled with its number. In the setup screen's tables
     section the admin picks them from a row of square, equal-size number buttons 1 to 12, each
     number centred; the rows wrap to the section's width with no sideways scroll. A selected button
     (the orange primary button style, `aria-pressed`) means table "k" exists; selecting button k adds
     the table labelled "k", deselecting it removes that table. The count line above the buttons
     counts the selected tables. A table that cannot be removed (it has a scheduled, called or
     in-play match, or the event is at the minimum of 2) keeps its button selected, marked
     `aria-disabled`, with the reason in a bubble on hover and focus. Tables are not renamed.
     Default: a table whose label is not a whole number from 1 to 12 (made before this change, or a
     second table with the same number) shows as an extra outline button after the number row, with
     its label, and can be removed under the same rules; it is never renamed automatically, so the
     TV, queues and referee list keep the name they show (settled by default, 2026-12-19, #1214).
  2. A table's status is `free`, `in_play` or `out_of_service`; the admin can mark a table out of
     service and back at any time.
  3. A table marked out of service gets no new matches, and an event is sent on every affected
     channel. Its groups that have not started move whole to the least busy in-service table; a group
     already started there moves its remaining matches with it to the least busy in-service table
     (the group's table becomes that one); a match in play there stays and finishes.
     Default: "least busy" is the lowest load (RUL-012 item 1; ties: the lower table id), worked out
     again for each group in the order the groups stood on the table, so they spread; a moved group
     goes behind the groups already on its new table, and a called match among the moved ones loses
     its call. Its playoff matches go back to the pool (a called match loses its call) and are dealt
     again like any other playoff match, so they wait in the pool while the other queues are full. A
     table that is out of service with a match in play comes back as `in_play`, not `free`. A table
     back in service gets no groups back; it takes work as a table that runs out of matches does
     (RUL-012 item 6).
- **History:** 2026-12-14: imported from Product Spec v0.3 §8. Item 3 settled by default.
  2026-12-17: Default: a table's waiting matches return to the pool and are dealt again; a match in play stays (settled by default, 2026-12-17). 2026-12-17: Default: back in service with a match in play gives `in_play` (settled by default).
  2026-12-18: owner's decision, 2026-12-18: item 3 changed: the out-of-service table's unstarted groups move whole, and a started group's remaining matches move with it, to the least busy in-service table; a match in play stays. The 2026-12-17 Default (back to the pool) now applies to playoff matches only. Status back to accepted.
  2026-12-18: Default under item 3: least busy is the lowest load, worked out per group; moved groups go last on their new table; a table back in service takes work as a table that runs out. (settled by default, 2026-12-18)
  2026-12-19: owner request 19 Dec 2026: max 12, supersedes 10 (item 1 and its Default: buttons and labels 1 to 12). 2026-12-19: owner request 19 Dec 2026 (#1214): item 1 changed: the minimum is 2 tables, not 4; tables are picked from numbered buttons and labelled with their number; renaming is removed. Default under item 1: labels that are not a number 1 to 12 show as extra removable buttons (settled by default, 2026-12-19).
  2026-12-19: item 1 as changed delivered by #1219.

### TAB-002 Matches are dealt into per-table queues
- **Status:** accepted
- **Delivered by:** items 1 and 3 for the earlier rule (one master order dealt across all tables) by #285 (`refillTableQueues` in `apps/server/src/modules/tables/service.ts`); item 1 by group per table (2026-12-18) by #929 (`planDeal` in `apps/server/src/modules/tables/deal-plan.ts`, through `refillTableQueues`); item 3 for the new rule by #929 (a table freed by a finished group takes or shares work from any division); item 2 waits for its issue
- **Acceptance:**
  1. Scheduled matches of every started division are dealt into the table queues as RUL-012 says:
     in the group stage each group is assigned to one table and its matches go only to that table's
     queue, one group after another; playoff matches go to the table free soonest. Each queue holds
     the next matches up to its depth (default 3); the rest of a table's groups wait behind it.
  2. There is no shared queue anywhere in the UI.
  3. A table freed by a finished group or division takes matches from any division.
- **History:** 2026-12-14: imported from Product Spec v0.3 §8.
  2026-12-18: owner's decision, 2026-12-18: item 1 changed: dealing is by group per table in the group stage (RUL-012, TAB-007), playoffs unchanged.

### TAB-003 Queues refill and move up by themselves
- **Status:** accepted
- **Delivered by:** item 1 in part by #299 (depth setting, default 3; refill after a group lock, a depth change, a new table and a table back in service); item 2 server side by #324 (`endMatchAtTable` in `apps/server/src/modules/tables/service.ts`; the finish, walkover and retirement endpoints will call it); item 3 server side by #343 (`swapBlockedQueueHeads` in the same file, through `swapBlockedHeads` in `packages/rules`; a head with no ready match is reported blocked in the service result; showing a blocked queue to the admin waits for its issue); item 4 server side by #370 (the `tapToConfirm` setting; `refillTableQueues` holds the deal and the swaps, `listPendingMoves` and `confirmPendingMoves` in `apps/server/src/modules/tables/service.ts`; `GET /api/admin/tables/pending-moves`, `POST /api/admin/tables/pending-moves/confirm`); the admin's list and confirm for item 4 by #395 (`apps/web/src/features/control-room/PendingMovesPanel.tsx` on the control room board); the switch for item 4 on the setup screen by #978 (`apps/web/src/features/setup/QueueSettingsPanel.tsx`); items 1 to 3 deal by the group's table from #929 (a blocked head swaps across tables only within its group's tables, RUL-013 item 4)
- **Acceptance:**
  1. By default the app keeps each queue filled to its depth.
     Default: the depth is a tournament setting, a whole number from 1 to 10 (3 when the setting is absent
     or the stored value is invalid); lowering it removes nothing already queued.
  2. When a table finishes a match, its queue moves up and the next match is called.
     Default: a match that ends at a table that is out of service leaves the table out of service; a
     table is freed only from `in_play`.
  3. If the first match in a queue is blocked by a busy player, the app swaps in a ready match as
     RUL-013 says.
     Default: a swapped blocked head and the ready match each go back to `scheduled`, and the new head is called.
  4. The admin can switch to tap-to-confirm: each refill or swap waits for the admin's confirmation.
     Default: tap-to-confirm is a tournament setting, off when absent. While it is on, the queue still moves up
     and its next match is still called (item 2); only filling a queue and swapping a blocked head wait. The
     admin sees the waiting refills and swaps as one list and confirms the whole list at once; a list that
     changed after the admin saw it is refused and shown again. Switching tap-to-confirm off applies what
     was waiting at once.
- **History:** 2026-12-14: imported from Product Spec v0.3 §8. 2026-12-17: settled by default: the queue depth range is 1 to 10, and lowering the depth removes nothing already queued. 2026-12-17: settled by default: a match that ends at a table that is out of service leaves it out of service; a swapped blocked head and the ready match each go back to `scheduled` and the new head is called.
  2026-12-18: settled by default: item 4 waits only for filling a queue and swapping a blocked head, the queue still moves up and calls its next match; the admin confirms the whole waiting list at once, a list changed since is refused; switching the mode off applies what waits.

### TAB-004 The admin rearranges queues
- **Status:** implemented
- **Delivered by:** AC2 by #226 (`checkQueueChange`, `packages/rules/src/queueChange.ts`); AC1 to AC3 server side by #302 (`changeQueue` in `apps/server/src/modules/tables/queue-service.ts`, `POST /queue-changes` in the tables routes); the match versions on the admin board by #902 (`adminBoardSchema`, `apps/server/src/modules/live/admin-board-schema.ts`); the screen by #345 (moving by drag or by table, reordering, swapping and the refusal reason on the control room board, `apps/web/src/features/control-room/QueuePanel.tsx`, `useQueueChange.ts`, `queue-model.ts`); a match with no table yet is moved server side only, as the board lists queued matches
- **Acceptance:**
  1. The admin can move a match to any table's queue (by drag), reorder a table's queue, and swap two
     matches, at any time.
     Default: a manual move may make a queue longer than its depth; the depth limits only automatic
     dealing, which adds nothing until the queue is below its depth again. A match with no table yet
     can be moved into a queue. A match in play cannot be moved. A called match keeps its call only
     as the first match of its queue (a moved one restarts its no-show timer, SCO-011 item 1); one
     that lands or is pushed behind another match, or lands first at a table with a match in play,
     becomes `scheduled` again, because only a table's current match is called (TAB-005 item 1). The
     match that becomes a table's first is called by the change. A move or swap onto an out-of-service
     table is refused.
  2. A change that would put a player in two matches at once is refused with the reason.
  3. Every queue change writes an audit entry and sends an event on each affected table's channel.
- **History:** 2026-12-14: imported from Product Spec v0.3 §8. Item 2 settled by default from RUL-012
  item 3.
  2026-12-17: Default: only an overlap the change itself creates is refused; one that already existed does not block it. (settled by default, 2026-12-17)
  2026-12-17: Default: manual moves may exceed the queue depth; a called match stays called only as the first match of its queue and otherwise becomes `scheduled` again; a move or swap onto an out-of-service table is refused. (settled by default, 2026-12-17)

### TAB-005 Players are called
- **Status:** accepted
- **Delivered by:** item 1 server side by #300 (`callCurrentMatches` in `apps/server/src/modules/tables/service.ts`; the call time is the match's `updated_at`); the called block on the player page (server) by #313; item 2, the banner on the player page, by #350; the call on the TV card (item 1, screen side) by #337 (`apps/web/src/features/tv/TvTableCard.tsx`); on the dashboard it waits for its issue
- **Acceptance:**
  1. When a match becomes its table's current match, its status becomes `called` and the call shows
     on the dashboard and TV card.
     Default: only the first queued match of an in-service table with nothing in play is called, once
     (a match that is already called keeps its timer). A first match whose player is in play at
     another table or in a match that is already called is not called until it is swapped for a ready
     match (RUL-013) or the player is free; of two such first matches that share a player, the one at
     the table with the lower table id is called (RUL-013 item 3; the label plays no part). A first
     match whose rival could not be called is not blocked by it.
  2. A player who has their personal link open sees a banner with the table and opponent.
- **History:** 2026-12-14: imported from Product Spec v0.3 §8.
  2026-12-17: Default: only a table's first queued match is called; a first match blocked by a busy player is not called (settled by default, 2026-12-17).
  2026-12-17: settled by default: of two first matches that share a player the lower table id wins, as RUL-013 item 3 says, so the swap and the call agree (replaces the label order).

### TAB-006 The live control room
- **Status:** implemented
- **Delivered by:** item 1 server side by #303 (`GET /api/admin/tables/board`, `modules/tables`, the snapshot of every table with its sequence number) and the board screen by #325 (`apps/web/src/features/control-room/`); item 2 server side by #305 (`GET /api/admin/flags`, `POST /api/admin/flags/:id/resolve`, `modules/issue-flags`); the flags list with resolve on the board by #344 (`apps/web/src/features/control-room/IssueFlagsPanel.tsx`, `flags-api.ts`; the console's issues section stays a placeholder); item 3: marking a table out of service by #346 (`TableServiceControl.tsx`), moving matches (TAB-004) by #345 (`QueuePanel.tsx`); taking over a locked match (SCO-004) by #382 and #403 (`MatchTakeoverControl.tsx`, `POST /api/admin/matches/:id/takeover`); item 1's cards and used-timeout icon by #1239 (`cards` and `timeoutUsed` kept on the admin board's live match, `admin-board-schema.ts`, `snapshot.ts`; `PlayerMarks` on the board card, `ControlRoomBoard.tsx`)
- **Acceptance:**
  1. The admin sees a board of all tables with status, the live match and each table's queue,
     updated live. On each player's side of the live match: the cards given (SCO-016) and the
     used-timeout icon once that player's timeout is used (SCO-009 item 6), the same marks as the
     public Tables tab (DSH-002 item 2); a card given or taken back shows without a reload.
  2. The board lists open issue flags (SCO-010) with table, match, kind and time; the admin can mark
     one resolved.
  3. From the board the admin can take over a locked match (SCO-004), move matches between queues
     (TAB-004) and mark a table out of service (TAB-001).
- **Default:** (item 1) the board's used-timeout icon is always on: the TV setting (ADM-002 item 1)
  governs the TV only.
- **History:** 2026-12-14: imported from Product Spec v0.3 §10 and `docs/02-flows.md`.
  2026-12-18: implemented; the admin takeover from the board (#382, #403).
  2026-12-19: owner request (#1239): item 1 adds the cards given and the used-timeout icon on each
  player's side of the live match; status back to accepted. The used-timeout icon shows on the board
  always, not bound by the TV's timeout-icon setting (ADM-002 item 1), settled by default, 2026-12-19.
  2026-12-19: item 1's marks implemented (#1239).

### TAB-007 A group plays all its matches on one table
- **Status:** accepted
- **Delivered by:** item 7 storage by #926 (`groups.table_id`, migration 0016, `apps/server/src/modules/divisions/group-schema.ts`); item 1, item 5 for moves by the app (a table that runs out takes a group: audited `group.take_table`, with a `queue` event on each affected table) and item 7's reassignment after a deleted table by #929 (`apps/server/src/modules/tables/deal-plan.ts`, `service.ts`); items 2 to 6 server side by #931 (each table's `groups` on the admin board, `readBoardGroups`; `moveGroup` and `POST /api/admin/tables/group-moves` in `apps/server/src/modules/tables/group-move.ts`, audited `group.move`; refusals `group_started` and `table_out_of_service`); the screen for items 2 to 4 by #932 (each card names its groups; the groups panel moves a group by its table select, `apps/web/src/features/control-room/GroupsPanel.tsx`, `useGroupMove.ts`)
- **Acceptance:**
  1. When a division starts, the app assigns each of its groups to an in-service table as RUL-012
     item 1 says, and stores the group's table on the group.
  2. The admin sees the assignment: on the control room board (TAB-006) each table shows the groups
     it holds, in the order it will play them.
     Default: each group is shown with its division and its number of matches left; a group shared
     with another table (RUL-012 item 6) is shown on both.
  3. The admin can move a whole group to another in-service table before the group has started
     (RUL-012 item 6 Default: none of its matches is in play or finished). Its queued matches leave
     the old table's queue (a called match loses its call), the group goes behind the groups already
     on the new table, and both queues refill.
  4. Moving a group that has started, or to a table that is out of service, is refused with the
     reason and changes nothing. A started group's single matches can still be moved, reordered and
     swapped (TAB-004).
  5. Every group move, by the admin or by the app (a table that runs out, RUL-012 item 6; a table out
     of service, TAB-001 item 3), sends an event on each affected table's channel; a move by the
     admin also writes an audit entry, as TAB-004 item 3 does.
  6. Default: a group match the admin moves to another table's queue (TAB-004) plays there; the
     group keeps its table, and the automatic dealing does not move that match back.
  7. The group's table is stored in `groups.table_id`: empty until the division starts, referencing
     `tables.id`; when a table is deleted the field is cleared and its groups are assigned again as
     RUL-012 item 1 says.
- **History:** 2026-12-18: owner's decision, 2026-12-18: a whole group plays on one table; the app
  assigns it and the admin can move it before it starts; single matches stay movable (TAB-004); the
  group's table is a new column on the group. Items 2 and 6 settled by default, 2026-12-18.
  2026-12-18: owner's answer: the column is `groups.table_id`, cleared when its table is deleted and
  the groups assigned again (item 7).
