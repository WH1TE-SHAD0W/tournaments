# Spec: divisions and groups

- **Module:** divisions, the group stage set-up and match formats; `apps/server/src/modules/divisions`, `apps/web/src/features/divisions` · **Prefix:** DIV · **Epic:** #19, #20, #14, #1107, #1496, #1475, #1648
- **Intent:** `context.md` §4 items 2–3 · **ADRs:** 0011 · **Design:** `docs/01-rules.md` (Divisions, Groups)

## Purpose
The admin splits the shared pool into divisions, starts each division on its own, builds balanced
groups by draw with pinning and manual swaps, and locks them to generate the fixtures.

## Requirements

### DIV-001 Default divisions with editable rules
- **Status:** implemented
- **Delivered by:** item 1 by the server's defaults (`createDefaultDivisions`, reached from `getOrCreateTournament`; #272), since #1317 one division `Deti` 0–18 in phase 1 (`divisions.test.ts`); items 6 and 7 within one phase on the server by #1317 (`reassignByAge` and `startSet` take the phase; `__tests__/phases.test.ts`), and on the screen by #1333 (`placeByRange` and `countByRange` per phase in `apps/web/src/features/divisions/timeline-model.ts`, one timeline per phase in `DivisionsScreen.tsx`; `__tests__/timeline-model.test.ts`, `__tests__/DivisionsScreen.test.tsx`, `e2e/admin-division-counts.spec.ts`, `e2e/admin-division-phases.spec.ts`); item 11 by #1333 (the floating bar in `AgeTimeline.tsx` and `age-timeline.css`; `__tests__/AgeTimelineNarrow.test.tsx`, `e2e/admin-division-phases.spec.ts`); item 1's create only on the timeline by #1333 (the create form is removed); item 2 by #272 (the divisions screen edits the age range and sex rule; `PATCH /api/admin/divisions/:id`), since #1116 in the division's rules pop-up; item 3 by the test that an age is stored as typed (`apps/server/src/modules/divisions/__tests__/division-edit-lock.test.ts`); item 4, the timeline itself (ranges per sex, hatched gaps), by #1111, the save of an overlapping range by #1110 (`__tests__/overlapping-divisions.test.ts`), and linked-mode editing on it (dragged and typed edges, gap → create, seam merges, quick splits) by #1112; free mode and the overlap warning by #1114 (`freeEdgeMove`, `AgeTimeline.tsx`); item 5 ("Opraviť medzery") by #1112; item 6 by #1273 (`reassignByAge` in the divisions service, run by the range, sex-rule, create, merge and split saves; `__tests__/reassign-by-age.test.ts`, `e2e/admin-division-reassign.spec.ts`); items 7 to 10 by #1296 (`countByRange` in `apps/web/src/features/divisions/timeline-model.ts`, the drag preview from `AgeTimeline.tsx` to `DivisionsScreen.tsx`, `sortDivisionsByAge` in `divisions-model.ts`, the card foot in `DivisionCard.tsx` and `divisions.css`; `e2e/admin-division-counts.spec.ts`); items 6 and 7's club-player rule by #1323 (`divisionAge` in `computeDivisionSuggestion` and `countByRange`; on the screen `placeByRange` passes `clubPlayer` to `suggestSplit`); item 11 on a touch screen (a tap anywhere inside a narrow block reaches it) by #1339 (`AgeTimeline.tsx`, `age-timeline.css`; `e2e/admin-division-timeline-edit.spec.ts`); item 7's present players by #1478 (`startSet` in the divisions service; `placeByRange`, `countByRange` and `sharePool` in `timeline-model.ts`; `__tests__/present-players-start.test.ts`, `__tests__/timeline-model.test.ts`, `e2e/admin-division-present.spec.ts`); item 7's players who did not state their sex by #1527 (`placeByRange` in `timeline-model.ts`; `__tests__/timeline-model.test.ts`); item 12 on the server by #1669 (DIV-015; test `apps/server/src/modules/divisions/__tests__/pools.test.ts`); item 12's screen by #1670 (`DivisionsScreen.tsx`; test `DivisionsPools.test.tsx`)
- **Acceptance:**
  1. A new tournament starts with phase 1 (DIV-012) holding one division covering ages 0–18, any
     sex. Every other division is created on the timeline ("+ Nová kategória", DIV-003 item 1).
     Each division has an age range and a sex rule.
  2. Every age boundary and sex rule is editable per tournament.
  3. Age is taken as typed; there is no cut-off date and no birth date.
  4. The divisions screen shows the age ranges per sex on a timeline. In linked mode (the default)
     moving one division's edge moves its neighbour's edge with it, so they stay edge to edge. In free
     mode the admin may set two divisions of the same sex to overlapping age ranges; the save is
     accepted and the timeline shows the overlap hatched with a warning.
  5. Default: the timeline shows every age of a sex that no division covers as a gap, and one
     "close gaps" action gives each gap to the division just below it (its upper age is raised);
     a gap below the lowest division goes to the division just above it.
  6. When the admin releases a dragged edge or saves an edit on the timeline (a typed edge, a seam
     merge, a quick split or "Opraviť medzery"), the players whose age and sex now fit another
     division are moved there in the same save, and the cards' counts and percentages update. Only
     divisions in stage `pool` of the edited division's phase (DIV-012) and that phase's players take part: a started division and its players are not changed
     (DIV-003). A player the admin moved by hand (DIV-002 item 3) keeps their division. A player who
     fits more than one division goes to the one with the narrowest age range (tie: the one listed
     first, as DIV-002 item 5). A player who fits no division (an age in a gap) stays where they are.
     The reassignment is one audit entry ("divisions reassigned by age") with the counts and no names.
     A club player under 18 (ADM-018) is placed as if their age were 18, never in the 0–18 division.
  7. On the divisions screen (timeline blocks and division cards), a division in stage `pool` shows
     the number of active, present players (ADM-021) of its phase (DIV-012) whose age and sex fit its range, wherever
     they are stored (in no division or in another division in stage `pool`); a player who fits two
     divisions counts in the one with the narrowest age range, tie by name (the rule of item 6). A
     started division shows the players it holds, and they are not counted in any other division. A
     player without an age or a sex, a player the admin moved by hand, and a stored player who fits no
     division in stage `pool` of the phase count in the division they are in. This is the set of
     players a start takes (DIV-004 item 3). A division with fewer than 3 players by this count is
     flagged so the admin can merge it into another, and the share percentage uses the same count.
     A club player under 18 (ADM-018) counts as if their age were 18: in the narrowest adult range
     that fits their sex, never in the 0–18 division; with no such division they count as a player
     who fits no division. A club player aged 18 or over counts by their age as anyone else.
     A player who is not present counts in no division in stage `pool`, also when stored, moved or placed there by
     hand; once ticked they count by the rules above.
     A player who did not state their sex ("Neuvádzať") has a sex that fits only a division for any sex, on the screen and
     at the start alike; they are not a player without a sex.
  8. While an edge is dragged on the timeline, the blocks, the cards' counts, captions and age fields
     follow the dragged ranges (a live preview), and keep them until the save answers.
  9. The division cards are listed by lower age, then by sex rule (any sex, men, women), then by name
     (Slovak collation), so they follow the timeline. The server's "listed first" tie-break (DIV-002
     item 5, item 6) stays by name.
  10. Every division card has the same height; the actions, the age fields, the stage strip and the
     start button sit at the card's foot, so a card without the too-small warning keeps that space
     empty and the feet of the cards in a row line up.
  11. A timeline block too narrow to show its split buttons (sex split "M / Ž" and age split) shows
     them on hover, outside the block, in a small floating bar above or below it, so a narrow
     division (for example 13–16) can still be split. The same bar appears when the block has
     keyboard focus, and its buttons are reachable by keyboard. A block too narrow for its name and
     count shows them in the same bar.
  12. The timeline, the ranges and the counts work within one pool of players: DIV-015.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.1. 2026-12-14: owner's answer to
  `context.md` §8 item 1 (#39, option a): kids are everyone under 18, women are one division.
  2026-12-17: men 65+ starts at 66 (settled by default, #272), so that 65 belongs only to men 36–65 and the two do not overlap.
  2026-12-17: the default divisions are named in Slovak (#272).
  2026-12-18: owner's decision on #1104, 2026-12-18: divisions of the same sex may overlap when the
  admin sets them in free mode (item 4); the defaults still do not overlap. Item 5 settled by
  default, 2026-12-18, #1104. Status back to accepted so items 4 and 5 are built and tested. 2026-12-19: items 4 and 5 implemented via #1111, #1112, #1114; status implemented. 2026-12-19: owner's decision on #1273, 2026-12-19: the timeline reassigns players on release
  (item 6); manual moves kept, pool-stage only, narrowest range, gap stays put, one audit entry with
  counts, and all timeline edits included settled by default, 2026-12-19, #1273. Status back to accepted. 2026-12-19: a player placed or pinned in a group by hand keeps their division (settled by default, #1273). Item 6 implemented via #1273; status implemented.
  2026-12-20: items 7 to 10 added (the screen's count by age range, the live preview while dragging,
  the card order and the card layout), #1295. Saving a timeline edit does not place active players
  who are in no division yet (settled by default, 2026-12-20, #1295). Status back to accepted. 2026-12-20: items 7 to 10 implemented via #1296; status implemented.
  2026-12-20: owner's decisions on #1317, 2026-12-20: phases (DIV-012); a new tournament starts with
  one division 0–18 in phase 1 (item 1; replaces the five defaults, so `context.md` §4 item 2 and §8
  item 1 are out of date for the defaults and the owner updates them); divisions are created only on
  the timeline; the suggestion card is gone (DIV-002 retired), so items 6 and 7 work within one phase
  and item 7 is the set a start takes; item 11 (split buttons of a narrow block on hover and focus,
  outside the block). Item 7's handling of manual moves and of stored players who fit nothing, and
  item 11's name and count in the bar, settled by default, 2026-12-20, #1317. Status back to accepted.
  2026-12-20: owner's decision on #1323, 2026-12-20 (club players, edge case 42): items 6 and 7 count and place a club player under 18 as if aged 18 (ADM-018).
  2026-12-20: items 1, 6, 7 (per phase) and 11 implemented via #1317 (server) and #1333 (screen); the club-player change of
  items 6 and 7 delivered by #1323; status implemented.
  2026-12-21: item 11 on a touch screen: the age seam button sits outside the block, so a tap inside a narrow block opens its bar (settled by default, 2026-12-21, #1339).
  2026-12-24: owner's decision (#1476, epic #1475): item 7 counts present players only. Status back
  to accepted until #1478's build. 2026-12-24: implemented via #1478; status implemented. The players the
  share is of settled by default, 2026-12-24, #1478. 2026-12-24: item 7's players who did not state their sex implemented
  via #1527; status implemented.
  2026-12-28: owner's decision (#1648, spec #1666): item 12 refers to the two pools. Status back to accepted until its
  build, after the event.
  2026-12-28: item 12 on the server by #1669; its screen waits for #1670.
  2026-12-28: item 12's screen delivered by #1670; status implemented.
- **Default:** Item 1: the division of a new tournament is named "Deti" (settled by default, 2026-12-20, #1317). Item 6: a player placed or pinned in a group by hand (DIV-006) keeps their division like a manual move, and a division whose groups are drawn neither gives nor takes players; only active players move (settled by default, 2026-12-19, #1273). Items 6 and 7: saving a timeline edit (range, sex rule, create, merge, split) does not store active players who are in no division yet; they count in the division they fit (item 7) and are stored in it when it starts (DIV-004 item 3) (settled by default, 2026-12-20, #1295, #1317). Item 7: a player the admin moved by hand, and a stored player who fits no division in stage `pool` of the phase, count in the division they are in, so the card's count is exactly the set its start takes (settled by default, 2026-12-20, #1317). Item 11: a block shows its split buttons inside it when it is at least 8 % of the timeline wide and its name and count when at least 5.2 % wide; below that, they move to the floating bar (settled by default, 2026-12-20, #1317). Item 11: on a touch screen the age seam button sits on the seam edge just above the block (below it on the Ženy lane) with its tap area outside the block, so a tap anywhere inside a narrow block opens it (settled by default, 2026-12-21, #1339).
  Item 7: the timeline's density line and age bars keep showing every active player of the phase, present or not, so the
  age ranges can be planned before the players arrive; only the numbers count present players (settled by default,
  2026-12-24, #1476). Item 7: a card's share is of the phase's players who are present or already play in a started
  division (settled by default, 2026-12-24, #1478).
  2026-12-24: item 7 says how a player who did not state their sex counts (#1527): the start already did this, while the
  screen counted them where stored, so the two could disagree. Settled by default, 2026-12-24. Status back to accepted
  until #1527's build.

### DIV-002 The app suggests how to split the pool
- **Status:** retired
- **Delivered by:** #113 (suggestion), #289 (review screen), #1110 (item 5 on the server: `suggestSplit` returns `fitsTwo`, ties broken by name as the divisions screen lists them); the "fits two divisions" mark on the review screen by #1114 (`SplitReviewDialog.tsx`); item 4's flag on the divisions screen with the count by age range by #1296
- **Acceptance:**
  1. For the players in the pool, the app suggests a division for each from the age and sex rules and
     shows the count per division.
  2. The admin accepts, edits or ignores the suggestion; nothing is assigned until accepted, except
     the reassignment when a timeline edit is saved (DIV-001 item 6).
  3. A later suggestion never overwrites a manual move.
  4. A division with too few players for a group stage (fewer than 3) is flagged so the admin can
     merge it into another. On the divisions screen the flag uses the count of DIV-001 item 7.
  5. Default: a player who fits more than one division (overlapping ranges, DIV-001 item 4) is
     suggested to the one with the narrowest age range (tie: the one listed first) and is flagged
     "fits two divisions" so the admin can change it; as in item 2, nothing is assigned until accepted.
- **History:** 2026-12-14: imported from Product Spec v0.3 §4.4, §6.1. Threshold in item 4 settled by
  default from RUL-005. 2026-12-15: implemented via #113. 2026-12-18: item 5 added for overlapping
  divisions (owner's decision on #1104, 2026-12-18); the narrowest-range rule settled by default,
  2026-12-18, #1104. Status back to accepted. 2026-12-19: item 5 implemented via #1110 and #1114; status implemented. 2026-12-19: item 2 names the
  exception for timeline edits (owner's decision on #1273, 2026-12-19, DIV-001 item 6).
  2026-12-20: item 4's flag on the divisions screen uses the count by age range (DIV-001 item 7,
  #1295). Status back to accepted. 2026-12-20: implemented via #1296; status implemented.
  2026-12-20: retired on the owner's decision on #1317, 2026-12-20: the suggestion card ("Návrh
  rozdelenia") and its review flow are removed. A division takes its fitting players when it starts
  (DIV-004 item 3) and the too-small flag lives in DIV-001 item 7.
  2026-12-21: its routes `GET /divisions/suggestion` and `POST /divisions/suggestion/accept` removed by #1338.

### DIV-003 The admin reshapes divisions until groups lock
- **Status:** accepted
- **Delivered by:** item 2 by #283 (server) and #795 (the locked-group move control on the board, to a locked group of any division or to a division without locked groups); item 1 for create, rename, split and merge by #247, and bulk moving of players by #271 (one player at a time: tick only that player, also into a group of a started division by #1527), while the groups are not locked; a split takes the moved players out of their old groups by #793; item 3 not claimed here. In stage `started` (groups generated, not yet locked) the server and the screen refuse create, split and merge (owner's answer on #794, 18 Dec 2026); rename in stage `started` is allowed by #794; the bulk move works until the lock; the age timeline draws a started division locked by #1111, and its edits (split, merge, create, edges) refuse a started division by #1112; the card's quick row (typed ages, "Zlúčiť M+Ž", deleting an empty division) by #1115; item 1's create only on the timeline, in the phase of that timeline, by #1333 (the create form is removed from `DivisionsScreen.tsx`; a gap create sends `phase`; `__tests__/DivisionsScreen.test.tsx`, `e2e/admin-divisions.spec.ts`); items 1 and 2, a move of players takes its locks before it reads, by #1575 (`movePlayersDivision`; `__tests__/move-players-locks.test.ts`); item 4 by #1669 (DIV-015 items 1 and 7; test `apps/server/src/modules/divisions/__tests__/pools.test.ts`)
- **Acceptance:**
  1. The admin can create a division (only on the timeline, "+ Nová kategória"; there is no create
     form), and split and merge a division while it is in stage `pool`; the
     admin can rename a division while its groups are not locked (stage `pool` or `started`); the admin
     can move players one by one or in bulk while that division's groups are not locked.
  2. After groups lock, a player who has not played a match can still be moved to another division
     or group; a player who has played cannot.
  3. Every change writes an audit entry.
  4. A category belongs to one pool, and a move by hand stays within it: DIV-015 items 1 and 7.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.1. 2026-12-17: moving after the lock settled by default (#283, #735). 2026-12-18: owner's answer on #794: a started division is not split or merged, like its drawn groups. Rename stays allowed until the lock, as item 1 already said. 2026-12-18: owner's decision on #1104, 2026-12-18: the age timeline (DIV-001 item 4) shows a started division locked, so its edges cannot be dragged; no change to the rule. 2026-12-18: deleting an empty division settled by default (#1115). 2026-12-20: owner's decision on #1317, 2026-12-20: a division is created only on the timeline; the create form row is removed. A division created on the timeline belongs to the phase of that timeline (DIV-012). 2026-12-20: item 1's create on the timeline only implemented via #1317 (server) and #1333 (the form removed); status stays accepted (one-by-one moving is still not delivered). 2026-12-24: the Default asks for a target group in a division in stage `started` too, not only a locked one (DIV-014, #1527); settled by default, 2026-12-24, on the owner's answer on #1527. 2026-12-24: that Default implemented via #1527 (`movePlayersDivision`, `BulkMoveBar.tsx`, `LockedMovePanel.tsx`); one player at a time is one ticked player in the players list; status stays accepted (item 3 is not claimed). 2026-12-24: moving players locks every division of the tournament before it reads who is where (#1575); no change to the rule.
  2026-12-28: owner's decision (#1648, spec #1666): item 4 refers to the two pools.
  2026-12-28: item 4 implemented via #1669.
- **Default:** After the lock, a player whose match is only `called` can still move (a called match is not played); a walkover win counts as played and stops the move. The source group keeps at least 2 players. Only an active player can be moved into a group, and a player who is not active (withdrawn, waitlist, pending) cannot be moved out of a locked group; a target group is refused when the target division is in stage `pool`. When the target division is in stage `started` or `group_stage` a target group is required and used, also from the pool or an unlocked division; one in `playoffs` or `completed` takes nobody (DIV-014). Only the moved player's unplayed matches are deleted and, when the target group is locked, only his new matches against it are created; each new match takes the lowest round in which neither player has a match, otherwise a new round after the last (in an odd group these are the byes); every other match keeps its id, table, status, round and best-of. A division is deleted (the card's bin, #1115) only while it is in stage `pool` and has no players at all, withdrawn ones included; otherwise the server refuses it (409 `CONFLICT`, field `players`) and the admin merges it instead (settled by default, 2026-12-18, #1115).

### DIV-004 Each division moves through its stages independently
- **Status:** implemented
- **Delivered by:** #273, items 1 and 2 (the stage moves with confirmation); the start confirmation's group plan (groups, matches, qualifiers, warnings) by #1113; item 3 on the server by #1317 (`startSet` and `takeStartSet` in the divisions service, the count of `GET …/divisions/:id/group-sizes`; `__tests__/phases.test.ts`), and its confirmation by #1333 (the real count from `group-sizes` before Confirm, no closing-registration line, the seed list is the start set: `StageDialog.tsx`, `StartPreview.tsx`, `stage-model.ts`, `use-start-preview.ts`; `__tests__/DivisionStages.test.tsx`, `__tests__/stage-model.test.ts`, `e2e/admin-division-stages.spec.ts`, `e2e/admin-division-start-preview.spec.ts`). the moves to the playoffs and to completed by the bracket's confirmation and completion (BRK-001, #412; BRK-006, #936; `stage-completed.test.ts`); item 3's club-player rule by #1323 (`divisionAge` in `startSet`); item 5 by #1326 (ADM-019 item 3); item 3's present players and item 6 by #1478 (`startSet`, `takeStartSet`, `movePlayersDivision` and the names in `GET …/divisions/:id/group-sizes`; `StartLeftOut` in `StartPreview.tsx`, `StageDialog.tsx`; `__tests__/present-players-start.test.ts`, `__tests__/DivisionStages.test.tsx`, `e2e/admin-division-present.spec.ts`); item 7 by #1669 (`startSet`; test `apps/server/src/modules/divisions/__tests__/pools.test.ts`)
- **Acceptance:**
  1. A division's stage is one of `pool`, `started`, `group_stage`, `playoffs`, `completed`, and moves
     forward only by an explicit admin action.
  2. Each move shows a confirmation screen listing what will be locked.
  3. Starting a division (generating its groups) records its start time and, in the same
     transaction, stores in it every player DIV-001 item 7 counts for it: the active, present (ADM-021) players of its
     phase whose age and sex fit it best (the narrowest range, DIV-001 item 6), in no division, in
     another division in stage `pool` or already in it, unless they were moved by hand or placed in a
     group elsewhere; and the players it holds who have no age or sex, were moved there by hand, are
     placed in one of its groups, or fit no division in stage `pool` of the phase. A player it holds
     who was not moved by hand, is in none of its groups and fits another division in stage `pool`
     best is released to that division in the same transaction. The start confirmation shows that
     real count before the admin confirms.
     Starting a division does not close registration: the window stays as the admin set it
     (REG-001), and the confirmation does not say that it closes registration. A club player under
     18 (ADM-018) is taken by the adult division their age would fit if it were 18, never by the 0–18
     division (item 7 of DIV-001).
  4. One division can be in the playoffs while another is still in the pool.
  5. The start confirmation warns when club players (ADM-018) would be more than a quarter of a
     group's players, from the planned group sizes and the players already placed; it is a warning only, the admin may start anyway or regroup by
     hand (ADM-019 item 3).
  6. A player who is not present is left out of the start automatically: an active player the division holds who is not
     present is released to no division in the same transaction, losing a manual mark and a place in its groups. They are
     not withdrawn. The start confirmation says how many players start and lists the names of those left out (the active
     players who are not present and would count for this division if they were). Default: a start with no present player
     is refused (409 `INVALID_STATE`, field `arrived`) and the confirmation says why. Someone who arrives later is ticked
     and then moved by hand (DIV-003) or by "Vytvoriť ďalšiu fázu" (DIV-012). Default: moving a player who is not present
     into a started division is refused the same way until they are ticked. The rule holds for every way a start runs.
  7. A start takes only players of the category's own pool: DIV-015 item 3.
- **History:** 2026-12-14: imported from Product Spec v0.3 §5 and `docs/01-rules.md`. 2026-12-20:
  owner's decision on #1317, 2026-12-20: item 3 changed: starting no longer closes registration, and
  the start takes the division's fitting players of its phase, with the real count in the confirmation.
  2026-12-20: owner's decision on #1323, 2026-12-20 (club players, edge case 42): item 3 takes a club player under 18 into an adult division (ADM-018).
  2026-12-20: owner's review of the club-player user stories, 2026-12-20 (#1326): item 5 added (ADM-019 item 3).
  2026-12-20: item 5 delivered by #1326.
  2026-12-20: item 3 implemented via #1317 (server) and #1333 (confirmation); status stays accepted until the bracket moves.
  2026-12-21: item 3 reworded to match DIV-001 item 7: a held player who was not moved by hand and fits another division in stage `pool` is released, not kept; the server already does this (settled by default, 2026-12-21, #1339).
  2026-12-24: owner's decision (#1476, epic #1475): item 3 takes present players only and item 6
  added (missing players left out automatically, not only warned about). The refusals settled by default, 2026-12-24.
  2026-12-24: item 3's change and item 6 implemented via #1478; with the bracket's moves delivered since, status
  implemented. The Default below settled by default, 2026-12-24, #1478.
  2026-12-28: owner's decision (#1648, spec #1666): item 7 refers to the two pools. Status back to accepted until its
  build, after the event.
  2026-12-28: item 7 implemented via #1669; status implemented.
- **Default:** Item 6: a division that no player at all counts for is refused as before (400 `VALIDATION_ERROR`, field
  `divisionId`), on every way a start runs. A draw before the start takes present players only, too, and is refused the same way
  (409) with nobody present; a draw after the start keeps everyone the division holds. A player it holds who is not present
  and would count for another division is released but not named in the confirmation. Moving someone inside the started
  division they are already in is never refused for the mark (settled by default, 2026-12-24, #1478).

### DIV-005 Groups are generated with balanced sizes
- **Status:** implemented
- **Delivered by:** item 1 by #1116 (the division's rules pop-up, `apps/web/src/features/divisions/RulesDialog.tsx`: a target size or a group count, with the plan from `groupSizes`); item 3 partly by #206 and #279: storage, audit and the one-group layout; going straight to the bracket by #1150, retired by #1321 (its code removed by #1338). Items 3 and 4 as changed on 2026-12-20 by #1321 (`effectiveGroupCount` in `apps/server/src/modules/divisions/service.ts`; `skipsBracket` in `packages/rules/src/groupPlacings.ts`; the bracket refusals and the placings from the group in `apps/server/src/modules/playoffs/service.ts`; tests `apps/server/src/modules/playoffs/small-division.test.ts`, `e2e/small-division-groups.spec.ts`). Items 4 to 7 server side by #1498 (`skipsBracket` in `packages/rules/src/groupPlacings.ts`; `updateDivision` in `apps/server/src/modules/divisions/service.ts`; `applyOneGroupPlayoff` in `apps/server/src/modules/playoffs/service.ts`; migration 0031; tests `apps/server/src/modules/playoffs/one-group-playoff.test.ts`, `apps/server/src/modules/divisions/one-group-playoff.test.ts`); the switch in the rules window and the start confirmation by #1499 (`RulesDialog.tsx`, `start-preview-model.ts`, `StartPreview.tsx`; tests `OneGroupPlayoff.test.tsx`, `e2e/admin-division-rules-popup.spec.ts`).
- **Acceptance:**
  1. Per division, the admin sets a target group size (default 4) or a group count; sizes follow
     RUL-005.
  2. Sizes are recalculated when players join, leave or move, until the groups lock.
  3. A division with fewer than 6 players always plays one group, whatever target size or group count is set. Default: the
     count is the players the start stores in the division (DIV-004 item 3, the count of DIV-001 item 7).
  4. Whether **one group** is followed by a bracket is the organiser's choice, per division (item 5). Without a bracket its
     preview is closed and the division never enters `playoffs`: when its group stage is complete (all group matches
     decided, or forced as BRK-001 item 2 says), its group standings (RUL-007, RUL-008) are its final placings (BRK-006
     item 4) and the admin moves it from `group_stage` to `completed`. With a bracket it goes on as any other division, with
     the qualifiers of BRK-002 item 4. A division of two or more groups always has a bracket, whatever is chosen, also when
     withdrawals leave it under 6 players, since the standings of several groups make no single order of places.
  5. The division's rules window has the switch **"Play-off aj pri jednej skupine"**. Until the organiser changes it, it is
     automatic: off with fewer than 6 players in the group, on with 6 or more. It can be changed, on or off, until the
     bracket is confirmed or the division is completed, also after the groups are locked, when the division's other rules
     are closed; after that a change is refused (409 `INVALID_STATE`, field `oneGroupPlayoff`). Each change writes an audit
     entry (DIV-003 item 3). The start confirmation says whether a bracket follows and how many players advance.
     Default: the count is the players in the group who are not withdrawn, taken when it is asked for. For a division planned
     with two or more groups the window says that the switch applies to one group only. Switching a bracket on after the
     group stage is complete clears the placings fixed from the standings (settled by default, 2026-12-24).
  6. A bracket from one group needs at least 4 eligible players (not withdrawn, and not club players, ADM-018). With fewer
     there is none, whatever is chosen: the switch is off and says why, and the division completes from its standings.
  7. The choice is stored in the column `divisions.one_group_playoff` (text, nullable: `on`, `off`, empty for automatic). It
     is the former, unused `small_division_choice`, renamed by a migration that also clears its old values; merged before
     the 27 December freeze.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.2. 2026-12-18: item 3 partly delivered by #206 and #279 on the owner's answer (option a): the choice is stored in the new nullable column `divisions.small_division_choice`. Going straight to the bracket refuses group generation until #893; the web choice is disabled until #893 builds the bracket without groups (seed order by random draw, owner's answer on #893).
  2026-12-18: item 4 added on the owner's answer on #893 (issue body and comments, 18 Dec 2026): a division of 2 to 5 players with `straight_to_bracket` starts straight into the bracket, with no groups and no group matches. 2026-12-18: Default under item 4: every active player is in the bracket; the start goes to the bracket preview without `group_stage`; a start with fewer than 2 active players is refused; from 6 on the choice no longer applies and the start clears it. (settled by default, 2026-12-18) 2026-12-18: item 1's input limits settled by default (#1116).
- **Default:** (item 1) The rules pop-up takes a target group size from 2 to 16 or a group count from 1 to 24 (the server's minimums, the design's maximums); the group count, once set, decides until the admin switches back to the target size. (settled by default, 2026-12-18)
  2026-12-18: item 3 (straight to the bracket) and item 4 implemented by #1150.
  2026-12-20: owner's decision on #1321, 2026-12-20: items 3 and 4 replaced: a division under 6 players always plays one group and skips the bracket; its group standings are its final placings. The "Malá kategória" card and going straight to the bracket are removed (item 4 of 2026-12-18 superseded). The unused `small_division_choice` column and the counts settled by default, 2026-12-20, #1321. 2026-12-20: item 4's one-group condition settled by default (#1321, from the build's review).
  2026-12-21: Delivered by no longer names the straight-bracket code as delivered (retired per the owner's answer on #1321, 2026-12-20).
  2026-12-24: owner's decision (#1497, epic #1496): items 3 and 4 changed and items 5 to 7
  added: the organiser chooses whether one group is followed by a bracket. This replaces the part of the decision of
  2026-12-20 on #1321 by which a division under 6 players never has a bracket; one group under 6 players and no way
  straight to a bracket stay. The rename of `small_division_choice` is the owner's approved schema change. Status stays
  accepted until the builds of #1498 and #1499.
  2026-12-24: items 4 to 7 implemented on the server via #1498; the screens of item 5 and 6 wait for #1499.
  2026-12-24: the screens of items 5 and 6 implemented via #1499.

### DIV-006 Shuffle, pre-assign and pin
- **Status:** implemented
- **Delivered by:** item 1 by #276 (the draw at the start); item 2 by #230 and #277 (the server keeps stored pins; item 3 retired); items 1 and 4 on the groups page by #1321 (the draw, place and pin controls removed from `apps/web/src/features/groups/`)
- **Acceptance:**
  1. The groups come from the random draw (RUL-006) run when the division starts (DIV-004 item 3,
     DIV-011). The groups page offers no re-draw ("Automaticky rozdeliť do skupín" is gone);
     after the start the groups change only by moves and swaps (DIV-007) and by placing a player by hand from the players
     list (DIV-014).
  2. A player or a group pinned before (stored pins, DIV-011 seeds) stays put when the server draws.
     The admin no longer places or pins players on the groups page.
  3. Retired: there are no seeds. Only the players placed or pinned in item 2 stay put; everyone
     else is shuffled.
  4. The groups page has no "Vopred priradení hráči" card (the pre-assign and pin form) and no pin
     buttons; on that page a player is placed in another group only by drag and drop or the move and swap
     controls (DIV-007).
     Default: the pin and unpin buttons on the group cards go with the card, since without a re-draw
     a pin has no effect; the server's pin and place routes stay, unused by the page.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.2. 2026-12-14: owner's answer to
  `context.md` §8 item 13 (#48, option b): no seeds; pre-assigned players stay locked in their group
  and only the others are shuffled. Item 1 is random only; item 3 retired. 2026-12-17: pinned-group fill, tiny-group warning and
  placing before the draw settled by default (#230). 2026-12-18: owner's decision on #1104, 2026-12-18:
  DIV-011 brings seeds back for the players the admin picks when starting a division; item 3 stays
  retired. `context.md` §8 item 13 is now out of date for the group draw; the owner updates it.
  2026-12-20: owner's decision on #1321, 2026-12-20: no re-draw on the groups page (item 1), the pre-assign and pin card removed (items 2 and 4); moving is by drag and drop. The pin buttons going with it settled by default, 2026-12-20, #1321. Status back to accepted. 2026-12-20: item 4 implemented via #1321; status implemented.
  2026-12-24: items 1 and 4 name the placing from the players list (DIV-014, #1527); the groups page itself does not change, so the status stays.
- **Default:** A pinned group keeps its members and is then filled to its normal size (RUL-006 AC3: the draw fills only the remaining places); it does not stay closed to new players. If pins still force a group under 3 players (RUL-005 AC2), the draw goes through and returns the uneven-groups warning code. Placing players before the first draw does not count as a draw: the division stays open to the suggested split until a draw has run.

### DIV-007 Manual swaps and moves with a preview
- **Status:** implemented
- **Delivered by:** item 1 by #254; items 2 and 3 by #278; item 4 is delivered by the server's swap and move audit (#254), tested in divisions-crud.test.ts "DIV-007 AC1, AC2, AC4"; item 1, a swap takes its locks before it reads, by #1601 (`swapPlayers`; `__tests__/move-players-locks.test.ts`)
- **Acceptance:**
  1. The admin swaps two players between groups by tap or drag, or moves one player to another group.
  2. Uneven sizes after a move show a warning but are allowed.
  3. The preview shows every change since the last saved state before it is saved.
  4. Every manual change writes an audit entry.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.2. 2026-12-17: moving a pinned or pre-assigned player by hand settled by default (#254).
  2026-12-24: a swap locks every division of the tournament before it reads who is where (#1601); no change to the rule.
- **Default:** A pinned or pre-assigned player can be moved by hand; the pin protects only from a re-shuffle (DIV-006) and travels with the player.

### DIV-008 Locking the groups generates the fixtures
- **Status:** implemented
- **Delivered by:** item 1 by the lock service and #284 (the groups screen locks the groups and shows each group's schedule); item 2 by #285; item 3 by #283
- **Acceptance:**
  1. Locking a division's groups numbers each group's players by draw or seed position and creates
     its matches in Berger order (RUL-004), status `scheduled`, stage `group`, with the round.
  2. The new matches enter the dealing order for table queues (TAB-002).
  3. After the lock, group membership changes only as DIV-003 item 2 allows.
- **History:** 2026-12-14: imported from `docs/01-rules.md` and `docs/03-data-and-api.md`. 2026-12-18: a group of 0 or 1 players at the lock settled by default (#821).
- **Default:** (item 1) The lock is refused (409 `INVALID_STATE`, field `groupSize`) while any group of the division holds 0 or 1 players: such a group has no match to play. Nothing is locked and no match is created; the admin moves players or draws again, then locks. There is no confirmation that locks anyway. (settled by default, 2026-12-18)

### DIV-009 Withdrawals before and after the lock
- **Status:** implemented
- **Delivered by:** item 1 (server #291, screen #290); item 2 (server #292)
- **Acceptance:**
  1. A player withdrawn before groups lock is taken out of their group and division.
  2. After groups lock, a withdrawn player's remaining matches become walkovers to the opponents
     (RUL-014), and their played matches stand.
- **Default:** (item 2) The remaining matches are the scheduled and called matches of the player; the
  opponent wins each as a flagged walkover (RUL-014 AC3). A match in play is left alone and counted, as is
  a playoff match whose opponent is not known yet. After the lock the player keeps his division and group,
  so the standings show his played matches. The unplayed matches count as losses: a withdrawn player keeps a
  qualifying place if the standings still give it to him, with no special rule (owner's decision).
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.5.
  2026-12-17: item 2's defaults settled by default (#292): remaining matches walked over, matches in play
  and playoff slots without an opponent left alone and counted, division and group kept after the lock.
  2026-12-17: owner: a withdrawn player keeps a qualifying place if the standings still give it to him (#292).

### DIV-010 Match format per stage and round
- **Status:** implemented
- **Delivered by:** #266 (items 1 and 2: the setup screen; item 3: the server stamps the best-of when a match is created, `resolveMatchBestOf` and `createMatch`); item 2 also in the division's rules pop-up by #1116; items 1, 2, 4 and 5 as changed on 2026-12-19, and the three Defaults, by #1279 (`packages/rules/src/matchFormat.ts`; `resolveMatchBestOf` in `apps/server/src/modules/scoring/service.ts` and `confirmBracket` in `playoffs/service.ts`; `BestOfTable.tsx`, `MatchFormatPanel.tsx`, `DivisionFormatPanel.tsx`, `setup-model.ts`, `divisions/RulesDialog.tsx`)
- **Acceptance:**
  1. In the tournament setup the admin sets best of 3, 5 or 7 for the group stage and for each playoff
     row (item 4); the default is best of 3. The setting is a table: one row per stage, columns
     **Najlepší z 3**, **Najlepší z 5** and **Najlepší z 7**, one checkpoint per cell, exactly one selected per
     row, styled like the console's buttons with the selected one highlighted. The rows, in order: **Skupinová fáza**,
     **Predkolo**, **1/32 a 1/64 finále**, **Osemfinále a šestnásťfinále**, **Semifinále a
     štvrťfinále**, **Finále a zápas o 3. miesto**. The line under the panel says the rows count from the
     final.
  2. A division can override any of these, in the division's rules pop-up and in the setup screen's
     division format panel; both use the same table with a fourth column **Ako turnaj** ("use the
     tournament value"). A row shows the division's own value (item 5's division steps, old values
     included); **Ako turnaj** is selected when the division has none for that row.
  3. Each match stores its best-of when it is created; a later settings change does not alter a
     match already started.
  4. The playoff rows count from the final, for every bracket size. A main-bracket or third-place
     match's distance from the final is the bracket's number of rounds minus its round (RUL-011; the
     third-place match has the final's round): distance 0 is
     **Finále a zápas o 3. miesto** (the final and the third-place match share it), 1 and 2 are
     **Semifinále a štvrťfinále**, 3 and 4 **Osemfinále a šestnásťfinále**, 5 and 6 **1/32 a 1/64
     finále**. The preliminary round of a play-in bracket is **Predkolo**, whatever the bracket's size.
     In a smaller bracket the outer rows do not occur (a 16-player bracket uses only the three rows
     nearest the final: **Osemfinále a šestnásťfinále** (its first round), **Semifinále a
     štvrťfinále** and **Finále a zápas o 3. miesto**).
  5. A match's best-of is, in order: the division's value for its row, the division's playoff-wide
     value, the tournament's value for its row, the tournament's playoff-wide value, then best of 3.
     The playoff-wide values are read only from settings saved before; no screen sets them.
- **Default:** (item 4, storage) the row keys replace the per-round keys in the JSON of
  `tournaments.settings` (`matchFormats.playoffRows`) and `divisions.best_of_overrides`
  (`playoffRows`): `preliminary`, `final`, `semiFinal`, `roundOf16`, `roundOf64`; `group` stays. No SQL
  migration: both columns are JSON text. (settled by default, 2026-12-19, #1279)
- **Default:** (item 4, old values) a per-round value saved before this change (`playoffRounds`, rounds
  numbered from the bracket's first round, 0 the preliminary round) is read under its row, counted as in
  a bracket of 7 rounds (128 places, the largest DIV-010 offers: old round 7 is the final, 6 and 5
  Semifinále a štvrťfinále, and so on; old round 0 is Predkolo), the same on the screens and on the
  server: the screens do not know a bracket's size, and the screens show what the server will use. With
  no event held yet, a value saved before may land on another row than the round it meant in a small
  bracket (old round 4, the final of a 16-player bracket, reads as Osemfinále a šestnásťfinále), so the
  admin checks the panel once. A row's own value wins over old ones; if two old rounds of one row differ, the one nearer the
  final wins. Saving a row writes its row key and removes the old keys read under it.
  (settled by default, 2026-12-19, #1279)
- **Default:** (item 1, phone) on the 390×844 phone the table keeps its three (or, in the pop-up, four)
  checkpoint columns and the row labels wrap; if a row does not fit, its label goes above its
  checkpoints. (settled by default, 2026-12-19, #1279)
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.3. Item 3 settled by default.
  2026-12-19: owner request on #1279 (annotated screenshot): items 1 and 2 changed from one dropdown per
  round to the table of checkpoints, the playoff rounds joined in pairs and named from the final.
  Item 4 added from the owner's answer on #1279, 2026-12-19: the rows count from the final for every
  bracket size (this changes the meaning of a round key, which counted from the first round). Item 2's
  pop-up uses the same table with an **Ako turnaj** column, the owner's answer on #1279, 2026-12-19.
  Item 5 states the order the server already used. Item 3 unchanged: matches already created keep
  their best-of. Storage, old values and phone layout settled by default, 2026-12-19, #1279. Back to
  `accepted` until #1279 is built.
  2026-12-19: items 1, 2, 4 and 5 and the Defaults delivered by #1279; status implemented.

### DIV-011 Seeds picked when a division starts
- **Status:** implemented
- **Delivered by:** #1109, items 2 to 8 on the server (`seedPlayerIds` on `POST /api/admin/divisions/:id/start`, `startDivision` and `generateDivisionGroupsAndDraw` in `apps/server/src/modules/divisions/service.ts`) with #1108 (the seeded draw); item 1 by #1113 (the seed picker in the start confirmation, `StartPreview.tsx`).
- **Acceptance:**
  1. The start confirmation of a division (DIV-004 items 2 and 3) lists the division's players, and
     the admin may pick some of them, in order, as seeds. Picking none starts the division as before.
  2. Only picked players are seeded; everyone else is drawn at random (RUL-006).
  3. Default: seeds are spread in snake order (seed 1 to group A, 2 to B, … to the last group, then
     back), so each group gets at most one seed per round of the snake.
  4. Default: a pinned or pre-assigned player cannot be picked as a seed; the pin wins and the start
     request naming one is refused (400 `VALIDATION_ERROR`, field `seeds`).
  5. Default: the seed order is not stored in a column; it travels with the start request, is used
     once for the first draw, and is written to the start's audit entry.
  6. Default: a later re-shuffle (DIV-006 item 1) keeps the seeded players in their groups, like
     pinned players.
  7. Default: within its group, a seeded player takes position 1, 2, … in the Berger numbering
     (RUL-004 item 1) by seed order; the other players follow in draw order.
  8. A start with seeds draws the groups again, also when they were drawn before: pinned, pre-assigned
     and pinned-group players stay, the seeds go first in snake order and everyone else is drawn
     again around them; the start confirmation warns that the earlier draw is replaced. A start
     without seeds keeps every place (DIV-004 item 3).
- **History:** 2026-12-18: added on the owner's decision on #1104, 2026-12-18: seeds for the group
  draw, for picked players only. This reverses `context.md` §8 item 13 (#48) for the group draw only;
  `context.md` §8 item 13 is now out of date and the owner updates it. Bracket seeds still come only
  from group results (BRK-004 unchanged). Items 3–7 settled by default, 2026-12-18, #1104.
  2026-12-18: item 8 is the owner's answer of 2026-12-18 (asked from #1109, option a): a seeded start
  redraws around the seeds and pins, an exception to DIV-004 item 3 for seeded starts only. 2026-12-18: items 2 to 8 built on the server by #1109. 2026-12-19: item 1 implemented via #1113; status implemented.

### DIV-012 Phases and the stats block
- **Status:** implemented
- **Delivered by:** items 1, 3 and 5 on the server by #1317 (`phase` on `players` and `divisions`, migration 0026; `latestPhase` in `apps/server/src/modules/registration/service.ts`; `createNextPhase` and `POST /api/admin/t/<id>/divisions/next-phase` in `apps/server/src/modules/divisions/`; test `apps/server/src/modules/divisions/__tests__/phases.test.ts`); items 2 and 4 and item 3's confirmation by #1333 (`PhaseStatsBlock.tsx`, `phaseStats`, `nextPhaseMoves`, `phasesOf` and `playersOfPhase` in `timeline-model.ts`, `createNextPhase` in `divisions-api.ts`, the stacked phases in `DivisionsScreen.tsx`; `__tests__/timeline-model.test.ts`, `__tests__/DivisionsScreen.test.tsx`, `e2e/admin-division-phases.spec.ts`); item 2's Neprítomní by #1478 (`phaseStats`, `PhaseStatsBlock.tsx`; `__tests__/timeline-model.test.ts`, `e2e/admin-division-present.spec.ts`); item 6 on the server by #1669 (`latestPhase`, `createNextPhase`; test `apps/server/src/modules/divisions/__tests__/pools.test.ts`); item 6's screen by #1670 (`DivisionsScreen.tsx`; test `DivisionsPools.test.tsx`)
- **Acceptance:**
  1. Every player and every division belongs to a phase ("Fáza"), stored as an integer phase number
     on the player and on the division (no separate table). Existing players and divisions are in
     phase 1. A new player (QR or admin add) is in the tournament's latest phase.
  2. At the top of the divisions screen a stats block shows five counts of the tournament's active
     players: **Registrovaní** (all), **Priradení** (counted in a division in stage `pool` by DIV-001
     item 7), **Hrajú** (in a started division, any stage after `pool`), **Nepriradení** (present,
     counted in no division) and, on its own, **Neprítomní** (not present, ADM-021, and in no started division).
     Priradení + Hrajú + Nepriradení + Neprítomní = Registrovaní. Under Nepriradení is the button
     **"Vytvoriť ďalšiu fázu"**.
  3. "Vytvoriť ďalšiu fázu" opens a confirmation pop-up that shows how many players and divisions
     move. On confirm, in one transaction and one audit entry (the new phase number and the counts
     moved, no names):
     a. a new phase N+1 is created (N is the latest phase);
     b. every active player who is not in a started division (in no division, or in a division in
        stage `pool`) moves to phase N+1;
     c. every division in stage `pool` moves to phase N+1 with its players; started divisions and
        their players stay in their phase;
     d. if no division moved, phase N+1 gets one division covering ages 0 to the median age of its
        players, any sex, so its timeline shows a block at once.
  4. The divisions screen shows the phases stacked, phase 1 first ("Fáza 1", "Fáza 2", …), each
     with its own timeline and division cards. A phase's timeline and its counts (DIV-001 item 7)
     use only that phase's players and divisions.
  5. A late registrant is never stored in a started division by the system (REG-006 item 3); they
     are counted in a division in stage `pool` of the latest phase that they fit, or as
     Nepriradení until the next phase is created or the admin moves them by hand.
  6. Each pool has its own phases and its own stats block: DIV-015 items 2 and 5.
- **History:** 2026-12-20: added on the owner's decisions on #1317, 2026-12-20 (the owner's "stage";
  named phase here so it is not confused with a division's stage, DIV-004): integer phase numbers on
  players and divisions with no new table and a backfill to 1, the four counts, "Vytvoriť ďalšiu
  fázu" with a confirmation, the moves of item 3, the median division, stacked phases with their own
  timelines. The migration is approved by the owner before the 27 December freeze. The counts in the
  pop-up, a new player in the latest phase, the median and the empty case of item 3 d, and the
  refusal of a phase with nothing to move settled by default, 2026-12-20, #1317. 2026-12-20: implemented via #1317
  (server) and #1333 (screen); status implemented.
  2026-12-24: owner's decision (#1476, epic #1475): item 2 gets the separate count "Neprítomní";
  players who are not present are not in any other count but Registrovaní. Item 3 is unchanged: players who are not present
  move to the new phase too. Status back to accepted until #1478's build. 2026-12-24: implemented via
  #1478; status implemented.
  2026-12-28: owner's decision (#1648, spec #1666): item 6 refers to the two pools. Status back to accepted until its
  build, after the event.
  2026-12-28: item 6 on the server by #1669; its screen waits for #1670.
  2026-12-28: item 6's screen delivered by #1670; status implemented.
- **Default:** Item 3 d: the median is the lower middle age of the phase's players with an age (for
  an even count the smaller of the two middle ages); with no player with an age, the division covers
  0–18; the division is named "Fáza N+1" (settled by default, 2026-12-20, #1317). Item 3: the
  request is refused (409 `CONFLICT`) when no player and no division would move, and the button is
  disabled then; only active players move, other players keep their phase (settled by default,
  2026-12-20, #1317). A player the admin moves by hand into a division takes that division's phase
  (settled by default, 2026-12-20, #1317).

### DIV-013 The groups page shows the chosen divisions' groups live
- **Status:** implemented
- **Delivered by:** #1321: items 1 to 3 by `apps/web/src/features/groups/GroupsScreen.tsx` and `DivisionBoard.tsx` with the shared toggle `apps/web/src/components/PickToggle.tsx` (also used by `TablesPanel.tsx`), the URL query in `apps/web/src/routes/admin.t.$tournamentId.groups.tsx`; item 4 by the standings table in `GroupCard.tsx`, kept live by `GroupsLive` (`usePublicLive`); tests `apps/web/src/features/groups/__tests__/GroupsToggles.test.tsx`, `e2e/small-division-groups.spec.ts`; the played, won, lost order by #1614; "Body v setoch" and the small tables by #1650 (`apps/web/src/components/SmallTables.tsx`); item 5 by #1670 (`byPool` in `apps/web/src/features/groups/pool-names.ts`, `GroupsScreen.tsx`; test `GroupsToggles.test.tsx`)
- **Acceptance:**
  1. At the top of the groups page ("Náhľad skupín") a row of division toggles replaces the division
     dropdown. They look and work like the tables picker's toggle buttons in the settings
     (`TablesPanel`), one per division, in the order of the divisions screen. They are multi-select:
     any number can be on.
  2. The groups of every division that is on are shown stacked, each division's groups under its
     name, in the order of the toggles. Moving and swapping players (DIV-007) and locking (DIV-008)
     work per division as before.
  3. The page has no "Obnoviť" and no "Automaticky rozdeliť do skupín" button, no "Malá kategória"
     card (DIV-005 item 3) and no "Vopred priradení hráči" card (DIV-006 item 4).
  4. Once a division is in stage `group_stage`, each of its group cards shows the group's standings:
     position, matches played, won and lost (in this order, DSH-004 item 5), sets, and points in the sets ("Body v setoch"), ranked as RUL-008 says
     (the same table as the public Groups tab, DSH-004 item 1), with the small tables that decided a tie under it (DSH-004
     item 6). The standings update from the live
     system without a reload (LIV-004, about 2 seconds, LIV-008), and while the socket is down they
     are read again every 3 seconds (LIV-006).
  5. The toggles list the categories of both pools, named and ordered as DIV-015 item 8 says.
- **Default:** (item 1) A toggle is shown for every division; a division whose groups do not exist
  yet (stage `pool`) is shown off and cannot be turned on. With no choice in the URL, the first
  division in the divisions screen's order whose groups exist is on. The toggles' state lives in the
  URL query (`?divisions=<id>,<id>`), so a reload or a shared link keeps it. (settled by default,
  2026-12-20, #1321)
- **Default:** (item 4) The standings come from the same server ranking as the public standings
  read the page already uses for the schedule (`GET /api/public/standings`, RUL-008, public
  fields only); no new route. The live update follows the tables' channels (LIV-004, one channel per table) the
  way the public tabs do and reads the standings again when a match on them ends or changes; there
  is no per-division channel. Before `group_stage` the cards show the members as today. (settled
  by default, 2026-12-20, #1321)
- **History:** 2026-12-20: added on the owner's decision on #1321, 2026-12-20 (annotated screenshot
  of the groups page): multi-select division toggles in the tables-picker style, divisions stacked,
  live standings per group during `group_stage`; "Obnoviť", "Automaticky rozdeliť do skupín", the
  small-division card and the pre-assign card removed. Defaults settled by default, 2026-12-20, #1321. 2026-12-20: implemented via #1321.
  2026-12-24: owner's decision (#1501): item 4's columns are played, lost, won (they were played, won, lost), as on the public
  tab. Status back to accepted until #1501's build.
  2026-12-24: item 4's column order delivered by #1501.
  2026-12-24: the owner corrected the order to Z, V, P (#1614). Status back to accepted until #1614's build.
  2026-12-24: item 4's column order delivered by #1614.
  2026-12-28: owner's decision (#1650): item 4 shows the small tables of a tie (DSH-004 item 6), and "Body v setoch"
  replaces the standings points (DSH-004 item 5). Status back to accepted until
  #1650's build.
  2026-12-28: item 4's small tables and "Body v setoch" delivered by #1650. Status stays accepted until item 5's build.
  2026-12-28: owner's decision (#1648, spec #1666): item 5 refers to the two pools.
  2026-12-28: item 5 delivered by #1670; status implemented.

### DIV-014 The organiser places a present player by hand
- **Status:** implemented
- **Delivered by:** #1527: items 1 to 7 on the server by `movePlayersDivision` (`apps/server/src/modules/divisions/service.ts`) and `relocate.ts`; item 2 on the screen by `PlayersScreen.tsx`, `placement-filter.ts` and `BulkMoveBar.tsx` (`apps/web/src/features/players/`); item 4 also by `LockedMovePanel.tsx`; item 8 by the refusal text in `divisions.json`; item 9 by `keepEveryoneAdvancing` in `apps/server/src/modules/playoffs/service.ts`; tests `apps/server/src/modules/divisions/__tests__/manual-placement.test.ts`, `Placement.test.tsx`, `BulkMove.test.tsx`, `GroupsLockedMove.test.tsx`, `e2e/admin-manual-placement.spec.ts`; item 10 by #1669 (DIV-015 item 7; test `apps/server/src/modules/divisions/__tests__/pools.test.ts`)
- **Acceptance:**
  1. A player who is here but was left out (came late, fits no division, was missed) can be put into a division and a group
     by hand, past the draw. The app never puts anyone into a started division by itself (REG-006 item 3). "Vytvoriť
     ďalšiu fázu" (DIV-012 item 3) stays the normal way for late players and does not change.
  2. The organiser finds the players with the filter of ADM-003 item 8, ticks one or more, picks the division and, when it
     has started, one of its groups, and confirms with "Presunúť vybraných" (DIV-003 item 1). For a division in stage `pool`
     there is no group to pick: the player is kept in it as moved by hand and is drawn at its start.
  3. In a division in stage `started` (groups drawn, matches not begun) the chosen group is required (400
     `VALIDATION_ERROR`, field `targetGroupId`, without it). In one transaction the player is stored in the division, as moved
     by hand and in its phase, and added as the last of the group. No draw runs and no other player changes place. "Začať
     zápasy v skupinách" (DIV-008) then counts them like anyone else; no match is created before it. A player who comes
     from a locked group follows DIV-003 item 2 and its Default: one who has played is refused, their unplayed matches are
     deleted and the source group keeps at least 2 players.
  4. The same works for an active player who is already in the started division, whether in no group or in another of its
     groups. Picking the group they are already in is refused (400 `VALIDATION_ERROR`, field `targetGroupId`).
  5. In a division in stage `group_stage` the rules of DIV-003 item 2 and its Default stay: only a player who has not played,
     a group is required, and the new matches against the group's members are created. A division in `playoffs` or
     `completed` takes nobody (409 `MATCH_LOCKED`, field `targetGroupId`, when one of its groups is named).
  6. Into a division that has started only an active player is placed (400 `VALIDATION_ERROR`, field `playerId`), and one
     who is not in it yet must be present (409 `INVALID_STATE`, field `arrived`, DIV-004 item 6). A move into a division in
     stage `pool` stays as it was. When one of several ticked players is refused, none is moved.
  7. Every player placed into a group gets an own audit entry with the division and group before and after, by id and
     without a name (ADM-005). A move into a division in stage `pool` keeps its one entry for the whole move.
  8. "Začať zápasy v skupinách" is still refused while an active player of the division has no group (409 `INVALID_STATE`,
     field `playerId`). Its message sends the organiser to the filter "Bez skupiny" on **Hráči**.
  9. Placing a player by hand into a division of one group keeps "Všetci" (BRK-002 item 4): when every eligible player
     advanced before it, every eligible player, the placed one included, advances after it, also when "Všetci" was chosen
     after a smaller number and whether the group is locked or not. It is counted when the qualifiers are worked out, until
     the bracket is confirmed. A smaller number the organiser set stays as it is, and so does the number set for a division
     of several groups. This takes the place of any Default under BRK-002 item 4 by which a player moved in later is not covered.
  10. Placing by hand stays within the player's pool: DIV-015 item 7.
- **Default:** the division's age range and sex rule do not stop a placing by hand, as for every move by hand (DIV-003). Uneven groups
  after it show the warning of DIV-007 item 2 and are allowed. The move out of a locked group on the groups page offers the
  groups of a division in stage `started`, never the division alone (settled by default, 2026-12-24, #1527).
- **History:** 2026-12-24: owner's answer (#1527): "Make it manual input available so that it's not done automatically but
  that the organizer knows whats happening", past the automatic draw, with the next phase as the normal way.
  Until now a player moved into a started division before its group matches got no group, and the matches could not start.
  Items 3 to 9 and the Default settled by default, 2026-12-24, on that answer.
  2026-12-24: implemented via #1527; status implemented.
  2026-12-28: owner's decision (#1648, spec #1666): item 10 refers to the two pools. Status back to accepted until its
  build, after the event.
  2026-12-28: item 10 implemented via #1669; status implemented.

### DIV-015 The categories screen works with two separate pools of players
- **Status:** implemented
- **Delivered by:** item 10 by #1668 (`pool` in `apps/server/src/modules/divisions/schema.ts`, migration 0033; test `apps/server/src/db/__tests__/member-state-migration.test.ts`); items 1, 3 to 7 and 9 on the server by #1669 (`pool` in `suggestSplit` and `poolOfState` in `packages/rules/src/divisions.ts`; `startSet`, `reassignByAge`, `createNextPhase` and `movePlayersDivision` in `apps/server/src/modules/divisions/service.ts`; tests `packages/rules/src/clubPlayer.test.ts`, `apps/server/src/modules/divisions/__tests__/pools.test.ts`); items 2 and 7's text on the groups page, item 8 on the groups page and the Default on an empty SSTZ pool by #1670 (`DivisionsScreen.tsx`, `pool-search.ts`, `LockedMovePanel.tsx`; tests `DivisionsPools.test.tsx`, `GroupsLockedMove.test.tsx`, `e2e/admin-division-pools.spec.ts`); item 7's text in the players list and item 6 in its filter "Bez kategórie" by #1671 (`BulkMoveBar.tsx`, `placement-filter.ts`); item 8 in the other places it names, and the settings' format panel, by #1672 (`packages/rules/src/divisionNames.ts`; tests `divisionNames.test.ts`, `apps/server/src/modules/public/__tests__/pool-names.test.ts`); the Default's line about players waiting for a check by #1662 (`WaitingForCheck.tsx`; test `WaitingForCheck.test.tsx`)
- **Acceptance:**
  1. A player whose state is "SSTZ" (ADM-022) is in the SSTZ pool; everyone else, club players included, is in the normal
     pool. Every category belongs to exactly one pool, the one in which it was created, and never changes it.
  2. At the top of **Kategórie** stands the toggle **"Bežní / SSTZ"**, each side with its number of active players. It
     switches everything below it: the stats block, the phases, the timelines and the category cards show only the chosen
     pool. The choice is in the address (`?pool=sstz`), so a reload keeps it; without it the screen opens on "Bežní".
  3. Categories work in both pools as they do today: creating, splitting, merging and the age ranges (DIV-001, DIV-003), the
     start and its count (DIV-004), groups (DIV-005 to DIV-008), formats and seeds (DIV-010, DIV-011), placing by hand
     (DIV-014), the play-off, placings and diplomas. Each rule uses only the players and the categories of its own pool. The
     same age range may exist in both pools without being an overlap.
  4. An SSTZ player is placed by their real age and sex. The rule that puts a child among adults is for "Klub" only
     (ADM-018). SSTZ players advance, get placings and get diplomas like anyone else.
  5. Each pool has its own phases (DIV-012): "Vytvoriť ďalšiu fázu" moves only the players and categories of the pool on
     screen, and the phase numbers of the two pools are independent.
  6. When no SSTZ category is started, the SSTZ players do not play. The app never puts them into a normal category by
     itself; they are counted under "Nepriradení" of their pool. The organiser can set them back to "Off" by hand (ADM-022).
  7. A player cannot be moved by hand into a category of the other pool: the move is refused (409 `INVALID_STATE`, field
     `pool`) and the screen says to change the player's state first.
  8. Wherever categories of both pools are listed (the groups page, the bracket, the control room, the referee's match list,
     the public page, the TV, exports and diplomas), an SSTZ category is named with its pool first, for example
     **"SSTZ · Muži"**. The normal ones come first, then the SSTZ ones, each in the order of DIV-001 item 9.
  9. Tables, queues, the referee PIN, the attendance mark and the public number of players are shared by both pools.
  10. The pool is stored in `divisions.pool`, enum `regular`, `sstz`, not null, default `regular`; existing categories become
      `regular`. A player's pool follows from their state and is not stored twice.
- **Default:** the SSTZ pool starts with no category, so a tournament without SSTZ players shows nothing new except the
  toggle; the first one is made with "+ Nová kategória" as today.
- **Default:** only a person's decision puts a player into the SSTZ pool. A player with the red flag, found automatically but
  not verified (DET-007), stays in "Bežní". While the toggle is on "SSTZ" and such players exist, a line above the timeline
  says how many are waiting for a check and links to "Detekcie".
- **History:** 2026-12-28: new, owner's decision (#1648): "a completely different pool of people filtered by a toggle in the
  categories section", "the categories work as before but with different pool of people"; earlier the same day: SSTZ players
  do not play when there is no category for them. The owner approved this text, its Defaults and the column of item 10 as a
  draft, 2026-12-28 (#1666).
  2026-12-28: owner's decision (#1648): built before the 29 December event, the migration included. 2026-12-28: item 10
  delivered by #1668.
  2026-12-28: items 1, 3 to 7 and 9 on the server by #1669. Settled by default, 2026-12-28, #1669: merging two records of one
  person is refused when it would give the kept player a place in the other pool (`DIVISIONS_DIFFER`).
  2026-12-28: item 2 and, on the groups page, item 7's text delivered by #1670.
  2026-12-28: item 8 delivered by #1672.
  2026-12-28: the Default's line about players waiting for a check delivered via #1662; status implemented.
