# Spec: tables and queues

- **Module:** tables, per-table match queues, calling players and the live control room; `apps/server/src/modules/tables`, `apps/web/src/features/control-room` · **Prefix:** TAB · **Epic:** #26, #27
- **Intent:** `context.md` §4 item 6 · **ADRs:** 0006 · **Design:** `docs/01-rules.md` (Per-table queues), `docs/02-flows.md` (Live control room)

## Purpose
Each table has its own queue of upcoming matches, dealt automatically from the Berger order and
shared across divisions; the admin can rearrange anything at any time.

## Requirements

### TAB-001 The admin defines the tables
- **Status:** implemented
- **Delivered by:** item 1 by #269 (the tables panel on the setup screen, `apps/web/src/features/setup/TablesPanel.tsx`, `tables-api.ts`, `tables-model.ts`); items 2 and 3 (for group matches) server side by #301 (`updateTable` in `apps/server/src/modules/tables/service.ts`); item 2 on the screen by #346 (the out-of-service control on each board card, `apps/web/src/features/control-room/TableServiceControl.tsx`, `table-status-api.ts`)
- **Acceptance:**
  1. The admin defines 4 to 10 tables, each with a label (a name or number).
  2. A table's status is `free`, `in_play` or `out_of_service`; the admin can mark a table out of
     service and back at any time.
  3. A table marked out of service gets no new matches; its queued matches are dealt to other tables
     and an event is sent on every affected channel.
     Default: its waiting and called matches go back to the pool (a called match loses its call) and
     are dealt again like any other match, so they wait in the pool while the other queues are full; a
     match in play there stays and finishes. A table that is out of service with a match in play comes
     back as `in_play`, not `free`. Playoff matches are dealt by the playoff issues.
- **History:** 2026-12-14: imported from Product Spec v0.3 §8. Item 3 settled by default.
  2026-12-17: Default: a table's waiting matches return to the pool and are dealt again; a match in play stays (settled by default, 2026-12-17). 2026-12-17: Default: back in service with a match in play gives `in_play` (settled by default).

### TAB-002 Matches are dealt into per-table queues
- **Status:** accepted
- **Delivered by:** items 1 and 3 by #285 (`refillTableQueues` in `apps/server/src/modules/tables/service.ts`); item 2 waits for the UI
- **Acceptance:**
  1. Scheduled matches of every started division are dealt into the table queues as RUL-012 says;
     each queue holds the next matches up to its depth (default 3).
  2. There is no shared queue anywhere in the UI.
  3. A table freed by a finished group or division takes matches from any division.
- **History:** 2026-12-14: imported from Product Spec v0.3 §8.

### TAB-003 Queues refill and move up by themselves
- **Status:** accepted
- **Delivered by:** item 1 in part by #299 (depth setting, default 3; refill after a group lock, a depth change, a new table and a table back in service); item 2 server side by #324 (`endMatchAtTable` in `apps/server/src/modules/tables/service.ts`; the finish, walkover and retirement endpoints will call it); item 3 server side by #343 (`swapBlockedQueueHeads` in the same file, through `swapBlockedHeads` in `packages/rules`; a head with no ready match is reported blocked in the service result; showing a blocked queue to the admin waits for its issue); item 4 server side by #370 (the `tapToConfirm` setting; `refillTableQueues` holds the deal and the swaps, `listPendingMoves` and `confirmPendingMoves` in `apps/server/src/modules/tables/service.ts`; `GET /api/admin/tables/pending-moves`, `POST /api/admin/tables/pending-moves/confirm`); the admin's screen for item 4 waits for #395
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
- **Delivered by:** item 1 server side by #300 (`callCurrentMatches` in `apps/server/src/modules/tables/service.ts`; the call time is the match's `updated_at`); the called block on the player page (server) by #313; item 2, the banner on the player page, by #350; the call on the dashboard and TV card (item 1, screen side) waits for its issues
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
- **Status:** accepted
- **Delivered by:** item 1 server side by #303 (`GET /api/admin/tables/board`, `modules/tables`, the snapshot of every table with its sequence number) and the board screen by #325 (`apps/web/src/features/control-room/`); item 2 server side by #305 (`GET /api/admin/flags`, `POST /api/admin/flags/:id/resolve`, `modules/issue-flags`); the flags list with resolve on the board by #344 (`apps/web/src/features/control-room/IssueFlagsPanel.tsx`, `flags-api.ts`; the console's issues section stays a placeholder); item 3: marking a table out of service by #346 (`TableServiceControl.tsx`), moving matches (TAB-004) by #345 (`QueuePanel.tsx`); taking over a locked match (SCO-004) waits for its issue
- **Acceptance:**
  1. The admin sees a board of all tables with status, the live match and each table's queue,
     updated live.
  2. The board lists open issue flags (SCO-010) with table, match, kind and time; the admin can mark
     one resolved.
  3. From the board the admin can take over a locked match (SCO-004), move matches between queues
     (TAB-004) and mark a table out of service (TAB-001).
- **History:** 2026-12-14: imported from Product Spec v0.3 §10 and `docs/02-flows.md`.
