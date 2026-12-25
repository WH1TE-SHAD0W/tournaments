# Spec: playoffs

- **Module:** qualification, the bracket and its progression; `apps/server/src/modules/playoffs`, `apps/web/src/features/playoffs` · **Prefix:** BRK · **Epic:** #29
- **Intent:** `context.md` §4 item 4 · **ADRs:** 0005 · **Design:** `docs/01-rules.md` (Qualification and brackets)

## Purpose
When a division's group stage ends, the admin previews a fair bracket, settles any tie for the last
spot, confirms, and the winners advance round by round to a final and a third-place match.

## Requirements

### BRK-001 Advancing to the playoffs
- **Status:** implemented
- **Delivered by:** item 3 server side by #412 (`confirmBracket` in `apps/server/src/modules/playoffs/service.ts`, through `updateDivisionStage` of the divisions service); item 1 server side by #406 (`groupStageState` in `packages/rules/src/groupStage.ts`; `GET /api/admin/playoffs/:divisionId/group-stage`, the bracket preview closed (blocker `group_stage_incomplete`) and the confirmation refused (409 `INVALID_STATE`, field `group_stage_incomplete`) in `apps/server/src/modules/playoffs/groupStage.ts`); forcing (item 1's other half, item 2) server side by #416 (`GET /api/admin/playoffs/:divisionId/unplayed-matches`, `POST …/unplayed-matches/:matchId/walkover` and `…/cancel` in `apps/server/src/modules/playoffs/forceGroupStage.ts`); its admin screen by #428 (`apps/web/src/features/playoffs/UnplayedMatchesPanel.tsx` in the bracket preview); the preview and the confirmation screen by #413 (`apps/web/src/features/playoffs/BracketPreviewScreen.tsx`, `ConfirmBracketDialog.tsx`); item 4 by #1321 (`skipsBracketOf` and the blocker `small_division` in `apps/server/src/modules/playoffs/service.ts`, the stage route's refusal in the divisions service, the notice in `BracketPreviewScreen.tsx`), as changed by #1498 (the organiser's choice, `skipsBracketOf` in `apps/server/src/modules/playoffs/compute.ts`)
- **Acceptance:**
  1. When all group matches of a division are complete, or the admin forces completion, the admin can
     open the bracket preview.
  2. Forcing completion lists the unplayed matches; the admin chooses to record them as walkovers or
     cancel them before continuing.
     Default: the list holds every group match still scheduled, called or in play. Only a match that has not started
     (scheduled or called) can be forced, one at a time, each with its version; a match in play is ended by its referee
     or an admin takeover first. A walkover is the flagged one (RUL-014); a cancelled match counts for neither player.
     Nothing can be forced once the bracket is confirmed.
  3. Confirming the bracket moves the division to `playoffs` (DIV-004).
  4. A division of one group that has no bracket (DIV-005 items 4 to 6) keeps its bracket preview closed and confirming a
     bracket is refused (409 `INVALID_STATE`); it completes from its group standings (BRK-006 item 4).
     Default: the preview answers with the blocker `small_division`; the stage route refuses
     `playoffs` for it (409 `INVALID_STATE`, field `stage`). (settled by default, 2026-12-20, #1321)
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.4a. Item 2 settled by default.
  2026-12-18: Default under item 2: only a match that has not started is forced, one at a time; a match in play is ended first. (settled by default, 2026-12-18)
  2026-12-20: item 4 added on the owner's decision on #1321, 2026-12-20: a division under 6 players skips the bracket. Its blocker and refusal settled by default, 2026-12-20, #1321. Status back to accepted. 2026-12-20: item 4 implemented via #1321; status implemented.
  2026-12-24: owner's decision (#1497, epic #1496): item 4 follows the organiser's choice (DIV-005 item 5)
  instead of the number of players alone. Status back to accepted until #1498's build.
  2026-12-24: item 4 as changed implemented via #1498; status implemented.

### BRK-002 Qualifiers and the cut line
- **Status:** accepted
- **Delivered by:** server side of item 1: #353 (`apps/server/src/modules/playoffs`: the result, the rule and the recorded seed draw); item 1 admin screen by #934 (`apps/web/src/features/playoffs/QualifierRuleForm.tsx`, per group or a total on the bracket preview); the suggested power-of-two total under item 1 by #899 (`suggestedTotal` in `apps/web/src/features/playoffs/playoffs-model.ts`); item 2 on the public Groups tab by #895 (`GET /api/public/standings` carries the qualifiers); item 2 in the admin preview by #413 (`apps/web/src/features/playoffs/QualifiersPanel.tsx`); item 2 in TV mode waits for its issue; item 3 by #1323 (club players passed as `ineligible` in `apps/server/src/modules/playoffs/compute.ts`); item 4 server side and on the public Groups tab by #1498 (`oneGroupAdvancing` in `packages/rules/src/groupPlacings.ts`, `advancingRule` in `compute.ts`, `setQualifiersRule`); its "Všetci" on the admin screen by #1499 (`OneGroupRuleForm` in `QualifierRuleForm.tsx`)
- **Acceptance:**
  1. The admin sets how many advance per group (default 2) or a total for the division; qualifiers
     follow RUL-009.
     Default: a player who is withdrawn before the bracket is confirmed takes no qualifying place; the next
     player in the same ranking moves up (within the group for "per group", in the cross-group comparison
     for a total). A withdrawn player still counts for the size of the group and for who is last-placed (RUL-009
     item 2), and every result played against him, walkovers included, stands (DIV-009 item 2). After the
     confirmation the bracket decides: the place stands and the opponent advances by walkover.
     Default: for a total the admin screen suggests the largest power of two (2, 4, 8, 16, 32, …) not above the
     players in the division's groups, and fills it in when the admin switches to a total that is not already the
     saved rule (15 players in 3 groups of 5 get 8: 3, 3 and 2). It is a suggestion, not a rule: the admin may save any
     other total, with no warning, and the bracket modes (BRK-004, RUL-011) handle it.
  3. A club player (ADM-018) takes no qualifying place; the cut line is drawn among the eligible
     players, and the next eligible player in the ranking takes the spot (RUL-009 item 4). If a group
     has fewer eligible players than spots, the spots stay empty and the bracket is built as BRK-004
     builds it for missing qualifiers.
  2. The qualifying places are highlighted with a cut line on the public Groups tab, in TV mode and in
     the admin preview.
     Default: players who go through are marked green (`--success`) with a green cut line after the last of them;
     players tied for the last spot are marked orange (`--primary`) below it, a block waiting for the admin (BRK-003).
     Colour is never the only signal: the line and each mark also carry a text label or icon.
  4. In a division of **one group** with a bracket (DIV-005 item 5) every eligible player advances, unless the organiser
     sets a smaller number, which is at least 4 (a smaller one is `400` `VALIDATION_ERROR`, field `count`). So such a bracket
     always has semi-finals and a third-place match.
     Default: a stored number under 4, the usual 2 per group included, counts as everyone; the screen shows it as "Všetci";
     a number above the eligible players counts as everyone too. When everyone advances there is no cut line and no tie for
     the last spot (settled by default, 2026-12-24).
     Default: choosing "Všetci" after a smaller number stores the number of the division's active players. A player
     placed by hand into the group afterwards is covered too: everyone still advances (DIV-014 item 9; settled by default,
     2026-12-24).
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.3, §6.4.
  2026-12-17: Default under item 1: a withdrawn player takes no qualifying place before the confirmation. (settled by default, 2026-12-17)
  2026-12-18: Default under item 2: green for those who go through and the cut line, orange for a tie for the last spot, each with a text label or icon. (owner's answer, 2026-12-18 (#413))
  2026-12-18: Default under item 1: a power-of-two total is suggested, not required. (owner's answer, 2026-12-18 (#899))
  2026-12-20: owner's decision on #1323, 2026-12-20 (club players, edge case 42): item 3 added; empty spots stay empty settled by default, 2026-12-20, #1323.
  2026-12-24: owner's decision (#1497, epic #1496): item 4 added: one group sends everyone on, at least 4. Until
  now it sent the usual 2.
  2026-12-24: item 4 implemented on the server and the public Groups tab via #1498.
  2026-12-24: item 4's admin screen implemented via #1499.
  2026-12-24: item 4's last Default follows DIV-014 item 9 (#1527): "Všetci" covers a player placed later.

### BRK-003 A tie for the last spot is decided before the bracket
- **Status:** implemented
- **Delivered by:** server side of items 1 to 3: #398 (`apps/server/src/modules/playoffs`: the admin's decider choice, the play-in or mini round-robin matches, the draw and the bracket gate `bracketCanBeConfirmed`); the admin screen for item 1: #413 (`apps/web/src/features/playoffs/TieResolution.tsx`, the notice and the decider choice); dealing the matches into the table queues (item 2) by #1557 (`chooseTieDecider` in `apps/server/src/modules/playoffs/service.ts`, through `refillTableQueues`); item 4 by #1323 (the same `ineligible` list keeps club players out of every tie); a tie inside a group (item 1) by #1533; item 2 when a mini round-robin leaves only losers, or only winners, level by #1577, and when it places only some players clear by #1597; a finished decider that stands (item 2), and item 4 while a decider is chosen or waits, by #1622
- **Acceptance:**
  1. When RUL-009 reports a tie for the last spot and the division's criterion does not break it
     (RUL-010 item 4), the preview shows it and the admin chooses the decider (RUL-010 item 1). A tie
     inside one group that crosses the cut is shown and decided the same way (RUL-010 item 5).
     Default: while such a tie is open the admin sees a flashing notice (it stops pulsing when the device asks for reduced motion); clicking it opens
     the tie's resolution, the choice of decider (play-in, mini round-robin or draw). The bracket cannot be confirmed
     until the tie is settled (item 2).
     Default: for a tie inside a group the notice and the resolution name the group. With several open ties the
     resolution lists each with its own choice; the tie for the last spot between groups offers its choice after them.
     The tied players carry the orange mark of BRK-002 item 2 until their tie is settled (settled by default, 2026-12-24).
  2. A play-in match or mini round-robin is created and dealt into the table queues like any match;
     the bracket cannot be confirmed until it is decided.
     Default: the matches are dealt as RUL-012 item 7 says, ahead of the bracket matches and group matches still
     waiting for a queue, lower rounds first; a match already in a queue keeps its place. When the tie changes (a withdrawal, a club
     player, a corrected result, another decider), the matches of the old tie that have not started leave the queues.
     The result of a finished decider stands when one of its players withdraws or gets a club mark (RUL-010 item 2).
  3. A random draw is shown with its result and written to the audit log.
  4. The tie and its decider are among eligible players only; a club player (ADM-018) is never in it.
     So a club player never starts a decider: no decider match with one is dealt into a queue, also when the mark is set
     while the decider is being chosen or waits to be played (owner's answer, 2026-12-25).
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.4. 2026-12-16: item 1 follows the
  owner's change to RUL-010 (#186).
  2026-12-18: Default under item 1: a flashing notice while the tie is open opens its resolution, the choice of decider. (owner's answer, 2026-12-18 (#413))
  2026-12-20: owner's decision on #1323, 2026-12-20 (club players, edge case 42): item 4 added.
  2026-12-24: owner asked for the fix (#1533): item 1 also covers a tie inside a group that crosses the cut (RUL-010
  item 5), with a Default for how several ties are shown.
  2026-12-24: that part of item 1 implemented via #1533.
  2026-12-24: item 2's dealing implemented via #1557. Default under item 2: decider matches are dealt ahead of the bracket
  and group matches still waiting, because their division's bracket waits for them, and leave the queues when their tie is no longer open. (settled by default, 2026-12-24)
  2026-12-24: fix (#1577): a mini round-robin with a clear winner but level losers decides the tie (item 2, RUL-010 item 2).
  2026-12-24: fix (#1597): after a mini round-robin that places some players clear, the open tie is only the players still
  level and the spots left (item 1, RUL-010 item 2).
  2026-12-25: owner's answer, 2026-12-25 (#1622): a finished decider's result stands after a withdrawal or a club mark (item
  2, RUL-010 item 2), and a club player never starts a decider (item 4). Status back to accepted until #1622's build.
  2026-12-25: implemented via #1622; status implemented.

### BRK-004 The bracket preview compares the modes
- **Status:** accepted
- **Delivered by:** server side of item 1 by #401 (`GET /api/admin/playoffs/:divisionId/bracket-preview`, `previewBracket` in `packages/rules/src/bracketPreview.ts`); item 3 by #412 (`POST /api/admin/playoffs/:divisionId/bracket`, `planBracketMatches`); the preview screen (items 1 and 3) by #413 (`apps/web/src/features/playoffs/BracketPreviewScreen.tsx`); the preview's bracket drawn as the public tournament sheet by #1054 (`BracketBoard.tsx` on the shared `BracketSheet`); items 4 to 6 by #1150 until their retirement (2026-12-20, #1321; the straight-bracket code is removed by #1338); item 7 by #1326 (ADM-019 item 4)
- **Acceptance:**
  1. The preview shows the bracket in mode **byes** (default) or **play-in** (RUL-011), and how many
     matches each player would play under each.
     Default: the counts are the same in both modes, so the preview hides them at first behind a toggle; when shown they
     appear once, with a note that they are the same in both modes.
  2. Retired: there are no seed swaps. The bracket's seeds come only from the group results
     (RUL-010, RUL-011).
  3. Confirming creates the bracket's matches with their links (winner goes to match X, slot A or B),
     each with its round's best-of (DIV-010).
     Default: every bracket match is created `scheduled`; a match whose player is not known yet keeps that slot
     empty and waits in the pool. The matches whose two players are known are dealt into the table queues at once,
     ahead of the group matches other divisions still wait for, lower rounds first.
  4. Retired: no division goes straight to the bracket. A division with fewer than 6 players always
     plays one group first (DIV-005 item 3), also when a bracket follows (DIV-005 item 5), so every bracket is seeded from
     group results (RUL-010, RUL-011).
  5. Retired: a bracket is seeded from group results only and has no manual change (item 2 stays
     retired); there is no route to move or swap its players.
  6. Retired: with no drawn bracket (item 4) there is no manual change to lock.
  7. A "Preskočení" row for each group lists its skipped club players (ADM-018, BRK-002 item 3) and
     the eligible player who moved up in their place (ADM-019 item 4).
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.4 and `docs/02-flows.md`. 2026-12-14:
  owner's answer to `context.md` §8 item 13 (#48, option b): no seeds; item 2 retired.
  2026-12-18: Default under item 3: bracket matches are created `scheduled` and the known pairings are dealt ahead of waiting group matches. (settled by default, 2026-12-18)
  2026-12-18: Default under item 1: the match counts are hidden at first behind a toggle and shown once, with a note. (owner's answer, 2026-12-17 (#413))
  2026-12-18: items 4 to 6 added on the owner's answer on #893 (issue body and comments, 18 Dec 2026): with no group stage the seed order is an audited random draw placed by RUL-011, the admin chooses only the mode, the third-place match exists as for any bracket; after the draw the admin may move or swap players by hand, each change audited, while no bracket match is started or finished (409 `MATCH_LOCKED`), the lock lifting by itself; item 2 stays retired for brackets seeded from group results. The reset action is an **Open:** line. Status back to accepted so items 4 to 6 are built and tested.
  2026-12-18: owner's answer (#893): the drawn order is stored in a new nullable column `divisions.bracket_draw` (jsonb, seed and player ids in seed order, ids only), with its own migration; item 4 changed.
  2026-12-18: Default under items 4 and 5: the preview opens at the start, the draw re-runs until the confirmation, a move fills an empty slot or a swap exchanges two, byes and play-in pairings follow the slots with no re-seeding, a manual change on a bracket seeded from group results is refused; a move into an empty (bye) slot is a swap with the seed whose slot it is. (settled by default, 2026-12-18)
  2026-12-18: items 4 to 6 implemented by #1150 (the reset action of item 6 stays **Open:**).
  2026-12-20: owner's review of the club-player user stories, 2026-12-20 (#1326): item 7 added (ADM-019 item 4).
  2026-12-20: item 7 delivered by #1326.
  2026-12-21: items 4 and 6 retired, per the owner's answer on #1321, 2026-12-20 (a division under 6 players plays one group and skips the bracket; going straight to the bracket is no longer offered). The **Open:** line on resetting a started match is dropped with item 6.
  2026-12-21: item 5 retired: with no drawn bracket there is no manual change, so no refusing route is kept; a bracket seeded from group results stays unchangeable because nothing can change it (settled by default, 2026-12-21). The nullable column `divisions.bracket_draw` stays in the database, unused (no migration).
  2026-12-21: the retirement of items 4 to 6 delivered by #1338: the straight bracket's draw and swap routes, `straight.ts`, `bracketDraw` in the rules package and the web preview are removed; `divisions.bracket_draw` stays, unused.
  2026-12-24: owner's decision (#1497, epic #1496): the retired item 4 names the choice of
  DIV-005 item 5; no change to the retirement.

### BRK-005 Winners advance
- **Status:** accepted
- **Delivered by:** the rules part of items 1 and 2 by #379 (`packages/rules/src/bracketAdvance.ts`); the rules part of item 3 by #402 (`packages/rules/src/bracketKnockOn.ts`, the effect of a changed winner); the server part of items 1 and 2 by #422 (`apps/server/src/modules/playoffs/advance.ts`, run in the finishing transaction; since #903 called by the scoring end paths before the bracket refresh, `apps/server/src/modules/scoring/advance-bracket.ts`); the preview and the confirm of item 3 by #415 (`previewResultChange` in `apps/server/src/modules/playoffs/knock-on.ts`: the matches a new winner affects are listed before confirming; `confirm` on the admin edit and the referee correction); the reset step of item 3 by #429 (`resetAfterWinnerChange` in `apps/server/src/modules/playoffs/reset.ts`, run in the confirming transaction: the later matches get the new players, those that started or finished are played again, each reset audited as `playoffs.reset`; a referee is refused when a replay is needed; a group or decider change that would need the bracket drawn again stays refused); tests: `knock-on.test.ts`, `reset.test.ts`
- **Acceptance:**
  1. When a bracket match completes, its winner fills the linked slot of the next match; a match whose
     two players are known becomes `scheduled` and enters the dealing order.
  2. The semi-final losers fill the third-place match.
  3. A correction that changes a winner (SCO-012) shows the matches it affects before confirming, and
     resets those not yet started.
     Default: later matches that have already started or finished are shown too. If the admin
     confirms, they are played again: a finished match keeps its row, its stored sets are removed and
     its status is set back (it is not cancelled). Only the admin can confirm when matches that
     started or finished would be replayed; a referee's correction is refused then. If the admin
     does not confirm, the correction is not made.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.4, §7.
  2026-12-17: Default on item 3: matches that have started or finished are shown too and replayed on confirm. (settled by default, 2026-12-17)

### BRK-006 Final placings
- **Status:** accepted
- **Delivered by:** server side of items 1 and 2 by #430 (`finalPlacings` in `packages/rules/src/finalPlacings.ts`; `apps/server/src/modules/playoffs/placings.ts`, run with the advance in the finishing transaction (#903), stored in `players.final_placing`; `GET /api/admin/playoffs/:divisionId/placings` and `POST /api/admin/playoffs/:divisionId/complete`); the admin screen of item 1 by #434 (`apps/web/src/features/playoffs/FinalPlacingsPanel.tsx`); the export and diplomas that read the places for their issues (ADM-007, ADM-008); the stage-route guard on `completed` by #936 (`placingsFixed` in `apps/server/src/modules/playoffs/service.ts`); item 4 by #1321 (`groupPlacings` in `packages/rules/src/groupPlacings.ts`, `groupPlacingsOf` and `completeDivision` from `group_stage` in `apps/server/src/modules/playoffs/service.ts`, `FinalPlacingsPanel` with `fromGroup`); item 3's first sentence by #1323 (a club player never qualifies, so never enters a bracket); item 3's one-group case with item 4 by #1321 (club and withdrawn players take no place); item 4 for one group of any size by #1498
- **Acceptance:**
  1. When the final and the third-place match are complete, the division's placings 1 to 4 are fixed
     and the admin can move the division to `completed`.
     Default: a bracket without a third-place match (fewer than four qualifiers) places the loser of the
     match before the final 3rd and nobody 4th; with only a final there are places 1 and 2.
  2. The placings feed the CSV export (ADM-007) and the diplomas (ADM-008).
  3. A club player (ADM-018) never enters a bracket and gets no final placing. In a division that
     takes its placings from one group with no bracket, the placings go to the eligible players only.
  4. A division without a bracket (DIV-005 item 4) takes its final placings from its one group's
     standings (RUL-007, RUL-008) once its group stage is complete (BRK-001 item 1 or item 2), and the
     admin can then move it to `completed`. The top three get diplomas as usual (ADM-008).
     Default: the eligible players (item 3: club players are skipped) take places 1 to 4 in the
     group's standings order, as a bracket's places 1 to 4 (a fifth gets none: the stored place stays
     1 to 4, no migration); players the ranking cannot separate (RUL-008 item 4) share the place. The places are stored in the same field as a
     bracket's (`players.final_placing`) and are fixed again when a group result is corrected while
     the division is not completed. (settled by default,
     2026-12-20, #1321)
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.4 and `docs/03-data-and-api.md`.
  2026-12-18: Default under item 1: without a third-place match the loser of the match before the final is 3rd and nobody is 4th. (settled by default, 2026-12-18)
  2026-12-18: owner's choice on PR #909 (Questions item 1), delivered by #936: the divisions stage route (`PATCH /api/admin/divisions/:id/stage`) also refuses `completed` (409 `INVALID_STATE`, field `placings`) until the placings are fixed, through `placingsFixed` in the playoffs service.
  2026-12-20: owner's decision on #1323, 2026-12-20 (club players, edge case 42): item 3 added; the one-group case settled by default, 2026-12-20, #1323.
  2026-12-20: item 4 added on the owner's decision on #1321, 2026-12-20: a small division's group standings are its final placings. Places 1 to 4, shared places and correction settled by default, 2026-12-20, #1321. 2026-12-20: item 4 implemented via #1321, with item 3's one-group case (club players take no place).
  2026-12-24: owner's decision (#1497, epic #1496): item 4 applies to a division of one group whose
  organiser chose no bracket, of any size; with a bracket its places come from item 1. No change to the item's text.
  2026-12-24: item 4 for one group of any size implemented via #1498.
