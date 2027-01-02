# Spec: dashboard and TV mode

- **Module:** the public live site and TV mode; `apps/web/src/features/dashboard`, `apps/web/src/features/tv`, public read endpoints in `apps/server/src/modules/public` · **Prefix:** DSH · **Epic:** #30, #28, #1018, #1396, #1482
- **Intent:** `context.md` §2, §4 item 7 · **ADRs:** 0006 · **Design:** `docs/02-flows.md` (Dashboard and TV mode)

## Purpose
One public website with no login, updated live, for spectators on their phones and for the venue
projector. Each tournament has its own site under `/t/<id>/`; the start page `/` explains the app,
`/turnaje` lists the tournaments and `/navod` walks each role through the day.

## Requirements

### DSH-001 One public site per tournament, with tabs
- **Status:** accepted
- **Delivered by:** the Matches, Groups and Player view tabs by #320, #377 and #351 (`apps/web/src/features/dashboard/`); items 5 and 6, server side (`/api/public/t/<id>/tournament`, `/tables`, `/tables/:id`, `/standings`, `/matches`, `/bracket` in `apps/server/src/modules/public/routes.ts`; an unknown id is `404`; test `apps/server/src/modules/tournament/__tests__/per-tournament-play.test.ts`): #1028; item 4, the site under `/t/<id>/` (the tabs, TV, registration and the personal link in `apps/web/src/routes/t.$tournamentId.*`, every API call scoped by `apps/web/src/lib/tournament-path.ts`; tests `apps/web/src/features/tournament-site/__tests__/tournament-site.test.tsx`, `apps/web/src/lib/tournament-path.test.ts`): #1030; the Tables and Playoffs tabs remain; item 3's public name by #1411 (server; test `apps/server/src/modules/public/__tests__/public-name.test.ts`); item 7 by #1393 (SPN-007); item 8 by #1492 (SPN-012); the Winners tab of item 1 by #1505 (DSH-017)
- **Acceptance:**
  1. The site needs no login and has the tabs Tables, Matches, Groups, Playoffs and Player view,
     and a Winners tab once a division is completed (DSH-017).
  2. Every tab updates live over WebSockets (LIV-004) with the polling fallback (LIV-006).
  3. It shows each player's public name (REG-008 item 5: the nickname when the player chose one, otherwise the full
     name) and never age or sex (PRV-001).
  4. Each tournament's site lives under `/t/<id>/` (ADM-002 item 3): the tabs (the Tables tab at
     `/t/<id>/tables`), TV mode (DSH-007), registration (REG-001) and the personal link (REG-003).
     Tables, players and matches keep their own ID routes inside it.
  5. A tournament's site and its public read endpoints show that tournament's data only.
  6. Default: the public read endpoints of a tournament live under `/api/public/t/<id>/…`.
  7. The sponsors card at the bottom of the tabs: SPN-007.
  8. While the organiser has support switched on, the site has one more tab, "Podpora", always the last: SPN-012.
- **History:** 2026-12-14: imported from Product Spec v0.3 §11. 2026-12-18: owner's decision
  (multi-tournament platform): items 4 and 5 added; the site moves under `/t/<id>/`.
  2026-12-18: item 6 settled by default, 2026-12-18 (owner's "all ★" on #1001). 2026-12-18: items 5 and 6, server side, delivered by #1028. 2026-12-18: item 4 delivered by #1030.
  2026-12-22: owner's decision (#1406, epic #1405): item 3 shows the public name (REG-008) instead of the full name.
  2026-12-22: owner's decision (#1387, epic #1386): item 7 refers to the sponsors card (SPN-007).
  2026-12-22: item 3's public name implemented via #1411. 2026-12-22: item 7 delivered by #1393.
  2026-12-24: owner's decision (#1490, epic #1489): item 8 refers to the optional support tab
  (SPN-012).
  2026-12-24: owner's decision (#1505): item 1 names the Winners tab (DSH-017).

### DSH-002 Tables tab
- **Status:** implemented
- **Delivered by:** #304 (`GET /api/public/tables`); #326 (the Tables tab, `apps/web/src/features/dashboard/TablesTab.tsx`); item 2 by #1076 (`cards` and `timeoutUsed` on the public table snapshot, `PlayerMarks.tsx` on `TablesTab.tsx`); item 3 by #1152 (the timeout view on the Tables tab card, `TablesTab.tsx`, `tables-model.ts`; the clock offset from the tables answer's `Date` header); item 1's sets and points side by side by #1250 (`table-score` rows on `TablesTab.tsx`); the public name of item 3 and of every player on the card by #1411 (server; test `apps/server/src/modules/public/__tests__/public-name.test.ts`)
- **Acceptance:**
  1. One card per table with its status (free, in play, out of service), the current match with live
     sets and points, and the next match in that table's own queue. Each player's row shows that
     player's sets won and points in the set in play side by side on the right, as a scoreboard, with
     small "Sety" and "Body" captions; there is no separate "SET n · a : b" line.
  2. The current match shows each card given (SCO-016 item 7) and each timeout used (SCO-009 item 6)
     on that player's side.
  3. While a timeout runs (`current.timeoutPlayer` is not null, SCO-009 item 8), the table's card
     switches to a timeout view showing the public name (REG-008) of the player who took the timeout, the
     countdown to `timeout_end` (server clock), and the score: the sets won and the points of the set
     in play, clearly readable, not shrunk away. When the countdown ends, is cancelled or the timeout
     is taken back, the card returns to its normal view.
  4. Default: the timeout view is composed from the card's existing prototype parts (ADR 0015), with
     no sound; it replaces only that table's card body, the other cards are unchanged, and the next
     match of the table's queue stays shown below it. A screen that was offline while a timeout's
     end passed shows the normal view when it catches up.
- **History:** 2026-12-14: imported from Product Spec v0.3 §11. 2026-12-18: implemented by #326.
  2026-12-18: owner decision on #1076 (cards and used timeouts are visible on the public table): item 2
  added. 2026-12-18: implemented by #1076.
  2026-12-18: owner's answers on #1086: the public table card (phone and the dashboard's Tables tab)
  switches to a timeout view while a timeout runs, showing who took it, the countdown and the score;
  item 3 added, status back to accepted. Item 4 settled by default, 2026-12-18.
  2026-12-18: items 3 and 4 implemented by #1152.
  2026-12-19: owner's choice on #1250 (with screenshots): item 1 shows each player's sets won and
  points side by side on their row, replacing the "SET n · a : b" line; status back to accepted.
  2026-12-19: item 1's scoreboard rows implemented (#1250).
  2026-12-22: owner's decision (#1406, epic #1405): item 3's timeout view and every player on the card show the public name
  (REG-008). Status back to accepted until the nickname build.
  2026-12-22: the public name implemented via #1411 (the card prints the name the server sends); status back to implemented.

### DSH-003 Matches tab
- **Status:** implemented
- **Delivered by:** #187 (`GET /api/public/matches`: filters, accent-insensitive search, paging); the web tab by #320 (`apps/web/src/features/dashboard/MatchesTab.tsx`); item 2's public-name search by #1411 (server; test `apps/server/src/modules/public/__tests__/public-name.test.ts`)
- **Acceptance:**
  1. A list of matches filterable by now playing, upcoming and finished, and by division.
  2. Search by player name ignores diacritics and case ("Kovac" finds "Kováčová") (I18N-006). It matches the public
     name only (REG-008 item 7): a nicknamed player is found by the nickname ("kubo" finds "Kubo"), never by the real
     name.
- **Default:** cancelled matches appear only in the unfiltered list, never under now playing, upcoming or finished.
- **History:** 2026-12-14: imported from Product Spec v0.3 §11. 2026-12-17: cancelled-match default settled by default.
  2026-12-22: owner's decision (#1406, epic #1405): item 2 matches the public name only (REG-008 item 7, settled by
  default, 2026-12-22). Status back to accepted until the nickname build.
  2026-12-22: item 2's public-name search implemented via #1411; status back to implemented.

### DSH-004 Groups tab
- **Status:** implemented
- **Delivered by:** #317 (`GET /api/public/standings`: standings and fixtures per group); item 1 on the web tab by #377 (`apps/web/src/features/dashboard/GroupsTab.tsx`); item 2 by #895 (the division's `qualifiers` in the public standings, `apps/server/src/modules/public/cut-line.ts`, and the cut line on the tab); item 3 by #1323 (`ineligible` on the public standings row, "MIMO POSTUPU" in `GroupsTab.tsx`); item 4 by #1326 (`cutLineAfter`, ADM-019 item 6); item 5 by #1501 (`GroupsTab.tsx`), its Z, V, P order by #1614; "Body v setoch" (item 5) and item 6 by #1650 (`smallTables` in the public standings, `apps/web/src/components/SmallTables.tsx`); item 7 by #1672 (`poolDivisionName` and `compareDivisions` in `packages/rules/src/divisionNames.ts`; test `apps/server/src/modules/public/__tests__/pool-names.test.ts`)
- **Acceptance:**
  1. Standings (RUL-007, RUL-008) and fixtures for each group of each division.
  2. Qualifying places are highlighted with a visible cut line after the last one (BRK-002).
  3. A club player (ADM-018) is listed in the standings at their place with the mark "mimo postupu"
     and is never marked as going through; the mark itself and the word "klub" are not shown.
  4. The cut line is drawn under the last eligible qualifier, not under a fixed row, so a skipped
     club player sits above or below it by their rank (ADM-019 item 6).
  5. The table's columns are, in this order: player with position, matches played (**Z**), won (**V**), lost (**P**), sets
     and **Body v setoch**, the points won and lost in the sets of the group's matches (for example 132–120), as the sets
     are shown; the console's groups page shows the same (DIV-013 item 4). The standings points (RUL-007) are not shown in
     these tables: they decide no place (RUL-008). **Z**, **V** and **P** count matches, not sets, and played is won
     plus lost. Default: a walkover counts as played for both players (RUL-008 item 1) and a cancelled match for nobody; the
     letters carry their full names (Odohrané zápasy, Výhry, Prehry) as a title and for a screen reader; at 390 px and at
     320 px no column is cut off and the page does not scroll sideways (settled by default, 2026-12-24). The TV standings
     page (DSH-007) keeps its columns.
  6. When three or more players of a group are level and head-to-head is used for them (RUL-008 item 3), the small table
     that decided is shown as a separate table below that group's table, in the same group card, titled **Vzájomná tabuľka**.
     It has exactly the columns of the group's table (item 5), counted only from the matches among its players. It decides
     their order: the rows of the group's table, their positions and the cut line (items 2 and 4) follow it. If some stay
     level on wins, sets and in-game points, the next small table follows below it. The console's groups page shows the same
     (DIV-013 item 4).
     Default: a small table appears once every match among its players is finished or cancelled, and goes or changes when a
     correction changes the tie. Its positions are the places in the group. A line under it names what decided, with each
     player's figure, because the columns show no differences: for example "Rozhodol rozdiel
     setov: A +2, E −1, C −1. Rozhodol rozdiel bodov v setoch: E +3, C −12." It is shown also when the whole group is level.
     Two players left level by a small table get one line with their match, "Rozhodol vzájomný zápas", in place of a table; a
     tie of only two players gets nothing. When a small table separates nobody, the line says "Vzájomná tabuľka nerozhodla,
     rozhodli všetky zápasy skupiny." or, when those are level too and the tie crosses the cut (RUL-010 item 5), "Zhoda,
     rozhodne organizátor." At 390 px and at 320 px no column is cut off and the page does not scroll sideways. The public
     standings carry the tables, with public names only (PRV-001) and no new route. The TV and the player's page do not show
     them (settled by default, 2026-12-28).
     Default: a small table that follows from one still waiting for a match waits with it. When a table separates nobody
     and the tie crosses the cut, the line says "Zhoda, rozhodol organizátor." once the tie is decided; when the players
     stay level and the tie does not cross the cut, "Zhoda, hráči sa delia o miesto." When a club or withdrawn player is
     in the tie and the matches of the others alone say who goes through (RUL-010 item 5), "Zhoda, o postupe rozhodli
     zápasy hráčov, ktorí môžu postúpiť." When the other group matches separate only some of them, both lines are shown.
     Two players left level whose match was cancelled get the same line after their names. When wins decide, the line
     says "Rozhodol počet výhier" with each player's wins (settled by default, 2026-12-28).
  7. A category of the SSTZ pool is named and ordered as DIV-015 item 8 says.
- **Default:** a group is shown only once it is locked; before that its standings and fixtures stay hidden.
- **Default:** the server decides who qualifies (RUL-009, for a rule per group or a total for the division) and the tab only draws it. Players who go through are green with the mark "POSTUPUJE" and a green line after the last of them; players tied for the last spot are orange, the line goes below the whole tied block, and tapping their mark opens a popup saying the organisers decide. While group matches remain the line follows the current table and is marked "PRIEBEŽNE".
- **History:** 2026-12-14: imported from Product Spec v0.3 §11. 2026-12-17: hidden-until-locked default settled by default.
  2026-12-18: owner's answer (#895): the server marks the qualifiers; green for going through, orange for a tie for the last spot with a popup, the line below a tied block.
  2026-12-20: owner's decision on #1323, 2026-12-20 (club players, edge case 42): item 3 added. Status back to accepted until #1323's build.
  2026-12-20: owner's review of the club-player user stories, 2026-12-20 (#1326): item 4 added (ADM-019 item 6).
  2026-12-20: item 3 delivered by #1323; item 4 waits for #1326's build, so the status stays accepted.
  2026-12-20: item 4 delivered by #1326.
  2026-12-24: owner's decision (#1501): item 5 added: played, lost and won in this order, the same as in the console. Until
  now the tab showed only the wins. Status back to accepted until #1501's build.
  2026-12-24: item 5 delivered by #1501.
  2026-12-24: the owner corrected the order to Z, V, P (#1614). Status back to accepted until #1614's build.
  2026-12-24: item 5's order delivered by #1614.
  2026-12-28: owner's decision (#1650): item 6 added: the small table that decides a tie is shown under the group. Until now
  only its result was visible. Status back to accepted until #1650's build.
  2026-12-28: owner's decision (#1650): item 6: the small table is a separate table below the group's with exactly the same
  columns, and the group's rows and cut line follow it.
  2026-12-28: owner's decision (#1650): item 5: the column "Body v setoch" replaces "Body" (the standings points), so the
  small table has it too.
  2026-12-28: items 5 and 6 delivered by #1650; the second Default under item 6 settled by default,
  2026-12-28. Status stays accepted until item 7's build.
  2026-12-28: owner's decision (#1648, spec #1666): item 7 refers to the SSTZ categories' name.
  2026-12-28: the SSTZ categories' name delivered by #1672; status implemented.

### DSH-005 Playoffs tab shows a real bracket diagram
- **Status:** implemented
- **Delivered by:** the server part by #423 (`GET /api/public/bracket`: each division's rounds in drawing order with the links from each match to the next, live results and the third-place match); items 1 and 3 on the Playoffs tab by #432 (`apps/web/src/features/dashboard/playoffs/`: rounds as columns with connector lines, the third-place match under the final); item 2 by #440 (the match in play highlighted with its `NAŽIVO` label, each finalist's path to the final from `bracket-paths.ts`); the bracket on the TV is DSH-007 item 4 (#439); redrawn as a tournament sheet by #1053 (`bracket-sheet.ts`, `BracketSheet.tsx`: a box per slot, elbow lines, draw numbers, the podium from `bracket-podium.ts`), shared with the admin preview (#1054)
- **Acceptance:**
  1. One bracket per division, drawn as a diagram: rounds as columns, connector lines from each match
     to the match its winner goes to. Never a list of cards.
  2. Live results; the match in play is highlighted, and so is each finalist's path to the final.
  3. The third-place match is shown with the bracket.
- **Default:** the bracket is drawn as a tournament sheet in the app theme: one square box per player slot, an elbow line from each pair into the winner's box, draw numbers 1 to N down the left. Under the final a podium shows 1st to 3rd place, each filled once the final or the third-place match is final (completed, walkover or retired), a placeholder until then; the third-place match sits under the podium, at the bottom of the board.
- **History:** 2026-12-14: imported from Product Spec v0.3 §11 and `docs/02-flows.md`.
  2026-12-18: settled by default (#1053): the sheet layout, the podium derived from the final and third-place results, and the third place at the bottom (the defaults in the Default line above).

### DSH-006 Player view
- **Status:** implemented
- **Delivered by:** items 1 and 2 by #331 and #350 (the player page in `apps/web/src/features/player/`, reached from the personal link); the server part by #313 (`GET /api/player?token=`: group position, matches, next match, called block); the Player view tab on the public site by #351 (`apps/web/src/features/dashboard/PlayerViewTab.tsx`); item 3, the register link in the Hráč tab, by #1238 (`apps/web/src/features/dashboard/PlayerViewTab.tsx`); item 4 by #1326 (ADM-019 item 5); item 1's public name by #1411 (server; test `apps/server/src/modules/public/__tests__/public-name.test.ts`); item 5 by #1672 (`poolDivisionName` and `compareDivisions` in `packages/rules/src/divisionNames.ts`; test `apps/server/src/modules/public/__tests__/pool-names.test.ts`)
- **Acceptance:**
  1. From a personal link (REG-003), the player sees their group position, their matches with
     results, their next match and table. Every name on the page, the player's own included, is the public name
     (REG-008 item 5): a nicknamed player sees "Kubo", not "Jakub Kováč".
  2. When called (TAB-005), a banner shows the table and opponent.
  3. Without a personal link, while the tournament's registration window is open (REG-001), the Hráč tab of the
     public site shows a clear "Registrovať sa" button that opens the registration form (`/t/<id>/register`).
     Default: while the window is closed it shows the small quiet text "Registrácia uzavretá" instead; with a
     personal link it shows the player's summary as before, with neither.
  4. A club player's own player card (ADM-018) shows the note "Hráš mimo postupu"; the note is on
     that card only, other public pages and the TV show only the standings mark "mimo postupu"
     (DSH-004 item 3) (ADM-019 item 5).
  5. A category of the SSTZ pool is named as DIV-015 item 8 says.
- **Default:** a playoff match shows no round number until the server names one; the page has no share button, QR card, match times, seed or player id. The header's "Živý turnaj" link opens the player's tournament (`/t/<id>/tables`), as on the registration page.
- **History:** 2026-12-14: imported from Product Spec v0.3 §11.
  2026-12-17: settled by default (#331): the defaults in the Default line above.
  2026-12-19: owner's decision (#1226): item 3 added (a register link in the Hráč tab while registration is open);
  its closed text settled by default, 2026-12-19.
  2026-12-19: item 3 delivered by #1238.
  2026-12-20: owner's review of the club-player user stories, 2026-12-20 (#1326): item 4 added (ADM-019 item 5). Status back to accepted until #1326's build.
  2026-12-20: item 4 delivered by #1326; status back to implemented.
  2026-12-22: owner's decision (#1406, epic #1405): item 1 shows the public name only, the player's own included (answer 6b).
  Status back to accepted until the nickname build.
  2026-12-22: item 1's public name implemented via #1411; status back to implemented.
  2026-12-22: the back link's target in the Default line settled by default, 2026-12-22, #1442; delivered by #1442.
  2026-12-28: owner's decision (#1648, spec #1666): item 5 refers to the SSTZ categories' name. Status back to accepted
  until its build, after the event.
  2026-12-28: the SSTZ categories' name delivered by #1672; status implemented.

### DSH-007 TV mode
- **Status:** accepted
- **Delivered by:** items 1 and 5 by #319 (`/tv`, `apps/web/src/features/tv/`: the screen at 1920×1080 with no controls, one card per table with full names and the points, live); item 4, the rotation timing and the group standings by #319 (`rotation.ts`) and the bracket by #439 (`TvScreen.tsx`: the Playoffs tab's `DivisionBracket` scaled to the screen, one division per rotation); item 6, the last data kept with an offline badge, by #360 (`TvScreen.tsx`); of item 2, the label, status, players, sets won and points of the set in play by #337 (`TvTableCard.tsx`) the next games of the table's own queue by #357 (`TvTableCard.tsx`) and the timeout countdown by #384 (`TvTableCard.tsx`, `tv-clock.ts`); the referee name (`current.refereeName` on the public table snapshot) by #971 and on the card by #358 (`TvTableCard.tsx`, the prototype's `tv-court-footer`); item 3, two even pages that alternate, by #359 (`tvTablePages` in `rotation.ts`, `TvScreen.tsx`); the footer's exit link of item 1 by #1000 (`TvScreen.tsx`, the prototype's `tv-exit`); the rest of item 2, every finished set's score and duration and the running set and match time, by #993 (`current.games`, `setStartedAt` and `matchStartedAt` on the public table snapshot) and #409 (`TvTableCard.tsx`, on the TV's server clock from `tv-clock.ts`); the cards and the used-timeout icon of item 2 by #1076 (`TvTableCard.tsx`, `PlayerMarks.tsx`, following `tvTimeoutIcon`); the stage line of item 2 by #1137 (`stage` on `current` and each queue item of the public table snapshot from `stageColumns` in `snapshot.ts` and `playoffRoundCode` in `packages/rules`; `stage-text.ts`, `TvTableCard.tsx`); the timeout view of item 2 by #1152 (`TvTimeoutView` in `TvTableCard.tsx`, from `current.timeoutPlayer`); the scoreboard of item 2, the tennis-style overlay (the serve dot, `SETY`, one points column per set, the set in play last and highlighted), by #1308 (`tvSetColumns` in `scoreboard.ts`, `TvScoreRow` and `TvScoreHead` in `TvTableCard.tsx`), replacing the finished-set chips with their durations (#409) and the sets beside the points (#1250); the fullscreen toggle and the fit to 1920×1080 of item 1, each table page fitting of item 3, and the standings pages of whole groups (one per rotation round) and the brackets scaled to fit of item 4, by #1310 (`fullscreen.ts`, `TvFit.tsx`, `tvFitScale` and `tvStandingsPages` in `rotation.ts`, `TvScreen.tsx`); every standings page in the same round, per division under its name in the divisions screen's order, and the "STRANA x / y" pill on the standings (items 3 and 4) by #1318 (`tvSlideAt` and `tvDivisionStandingsPages` in `rotation.ts`, `TvScreen.tsx`, `order` on each division of `GET /api/public/standings`); items 2 and 5's public name by #1411 (server; test `apps/server/src/modules/public/__tests__/public-name.test.ts`); item 4's sponsors page by #1394 (SPN-008) and its support page by #1493 (SPN-013); item 4's bracket-only playoff divisions and 40 s bracket by #1503 (`rotation.ts`, `TvScreen.tsx`); item 7, the progress on every view, by #1486 (`TvProgress.tsx`, `tv-progress.css`; `__tests__/TvProgress.test.tsx`, `__tests__/TvScreen.test.tsx`, `e2e/tv-fit.spec.ts`); items 8 to 16 and the changed items 1 and 4, the rotation controls, by #1626 (`TvControls.tsx`, `tv-controls.css`, `rotation.ts`, `useTvRotation.ts`, `tv-prefs.ts`; `__tests__/rotation.test.ts`, `__tests__/TvControls.test.tsx`, `e2e/tv-fit.spec.ts`); item 17 by #1672 (`poolDivisionName` and `compareDivisions` in `packages/rules/src/divisionNames.ts`; test `apps/server/src/modules/public/__tests__/pool-names.test.ts`); item 18, the projector mode, by #1698 (`TvLookToggle.tsx`, `ProjectorHeader.tsx`, `ProjectorTableCard.tsx`, `tv-projector.css`, `table-model.ts`, `useTvAwake.ts`, `tv-prefs.ts`, the `--projector-*` colours in `theme.css`; `__tests__/TvProjector.test.tsx`, `e2e/tv-projector.spec.ts`, `e2e/tv-fit.spec.ts`); item 18's bracket page by #1703 (`playoff-parts.ts`, `ProjectorPlayoff.tsx`, `PlayoffMap.tsx`, `tv-playoff.css`, `bracketParts` in `rotation.ts`; `__tests__/ProjectorPlayoff.test.tsx`, `__tests__/rotation.test.ts`, `e2e/tv-fit.spec.ts`); item 18's type sizes for 15 m by #1726 (`ProjectorTableCard.tsx`, `useFitText.ts`, `tv-projector.css`; `__tests__/TvProjector.test.tsx`, `e2e/tv-fit.spec.ts`); item 18's look in the new design (ADR 0028) waits for its issue
- **Acceptance:**
  1. TV mode runs in a plain browser at 1920×1080, with large type and high contrast. Its controls are in
     the footer (on a smaller screen as in item 16): the "Späť na turnaj" link back to the public dashboard's Tables tab, a fullscreen toggle that enters
     and leaves the browser's fullscreen (Fullscreen API), and the rotation controls of items 8 to 16. Every TV page (the table pages with up to 12 tables, the
     group standings and the brackets, in the largest match formats) fits a 1920×1080 viewport with no scrollbars,
     clipped cards or overflowing text. Default: the toggle sits beside the exit link, styled from the footer's
     existing parts (ADR 0015); its label switches between entering and leaving fullscreen and follows the real
     fullscreen state, so leaving with Esc updates it; in a browser without fullscreen support it is not shown.
  2. One card per table: label, status, the players, the referee name once started, sets won, the
     points of every set played (one column per set), a running set timer and total match
     time (from server timestamps, SCO-014), and the next few games of that table's own queue. While a
     timeout runs (`current.timeoutPlayer` is not null, SCO-009 item 8), the card's body switches to a
     timeout view showing the public name (REG-008) of the player who took the timeout, the countdown (on the
     TV's server clock), and the score: the sets won and the points of the set in play, clearly
     readable, not shrunk away; it returns to the normal body when the countdown ends, is cancelled
     or the timeout is taken back (SCO-009 item 1). Default: the timeout view is composed from the
     card's existing prototype parts (ADR 0015), with no sound; it replaces the body of that table's
     card only, the other cards, the pages (item 3) and the rotation (item 4) are unchanged, and the
     next games of the table's queue stay below it; a TV that was offline while a timeout's end
     passed shows the normal body when it catches up. Each match, the one in play and each queued game, carries a stage line:
     a group-stage match shows its group ("Skupina B"); a playoff match shows the round being played
     ("Štvrťfinále", "Semifinále", "Finále", "O 3. miesto"). The public table snapshot
     (`GET /api/public/tables` and `/tables/:id`) gives, for `current` and each queue item, only codes
     and ids (`stage`: group or playoff, the group's id and name, the round as a code), never prose;
     the Slovak text is in `apps/web/src/locales/sk/`. The round is named from the bracket size: a
     round of 2 is the final, of 4 the semifinal, of 8 the quarterfinal, of 16 the "Osemfinále", and
     the third-place match "O 3. miesto". No sex or age is added to the snapshot. The score is a tennis-style overlay: each player's row reads name, serve dot, `SETY` (sets won), then one column per set with that set's points; there is no separate `BODY` column. Columns appear as play goes on: one per finished set plus the set in play, which is the last column, drawn bigger and highlighted (a best of 5 that ends 3–0 shows three columns); `NAJLEPŠÍ Z N` stays in the header. In a finished set's column the winner's points are in the accent colour. A small accent-coloured dot beside the serving player's row follows the live state's serve (RUL serve rules). Once the match is over there is no serve dot and no highlighted column: only the final set columns stay, with `ZÁPAS UKONČENÝ`. There is no strip of set chips under the names and no per-set duration; the footer keeps the running set time and the match time. Each row's accessible label reads like "Sety 1, 1. set 11, 2. set 0, 3. set 7, podáva". The public Tables tab (DSH-002) is unchanged. The timeout view uses the same rows. On each player's side: the cards given (SCO-016 item 7), and the timeout
     icon once that player's timeout is used, when the tournament's TV timeout-icon setting is on
     (SCO-009 item 6, ADM-002 item 1). The players stand on the sides of SCO-015 item 6.
  3. With more than 6 tables, the cards are split evenly over two pages that alternate. Each page fits 1920×1080
     (item 1). Every TV view that has more than one page (the table pages and the standings pages of item 4)
     shows the same "STRANA x / y" page pill.
  4. The screen rotates: the tables (with two pages, they alternate every 15 s); every 2 minutes the
     group standings for 20 s, then, when playoffs exist, the bracket diagram (DSH-005) for 40 s, twice the time of
     a standings page; then back to the tables. A division whose bracket is confirmed (BRK-004) shows its bracket and no
     longer its group standings, also after the division is completed; the other divisions keep their standings, and with
     every division in its playoff there is no standings page. A division that completes without a bracket (DIV-005 item 4)
     keeps its standings, which are its final placings. The standings are shown per division: a standings page holds the groups of one
     division only, headed with that division's name (e.g. "Deti — skupiny"), readable from across the hall; pages
     run in the division order of the divisions screen (DIV-001 item 9). When a division's groups do not fit on
     one 1920×1080 page, they split into several pages of whole groups (a group is never split across pages), as
     many groups per page as fit. All standings pages are shown in the same rotation round, one after another,
     before the rotation moves on to the bracket. Each division with playoffs shows its bracket in turn,
     one division per rotation round, scaled to fit the screen and never cut off.
     Default: each standings page stays on screen for the standings slot (20 s), so the standings part of a round
     lasts 20 s × the number of pages; the tables' 2 minutes are unchanged. The page pill
     counts pages within the standings view across divisions (e.g. "STRANA 3 / 5"), with the division name in
     the page heading. Below the TV layout (no fit), the standings stay one scrolling page, grouped per division
     with headings.
     After the standings and the brackets, each round ends with the sponsors page (SPN-008) and then the support page
     (SPN-013), each only when the tournament has it.
     The rotation runs by itself and needs nobody. A person at the TV can pause it, open a page, change the page times
     and leave pages out (items 8 to 16). The times in this item and those of the sponsors and support pages are the ones
     a TV starts with, and "each round" means unless the page is hidden on that TV (item 12).
  5. Each player's public name is shown (REG-008 item 5). No sound.
  6. If the connection drops, it keeps the last data and shows a small offline badge (LIV-006).
  7. Every view of the rotation shows the tournament's progress (DSH-016): the bar with its percentage, "45 / 120 zápasov",
     and the numbers "Prítomní" and "Hrajú". It stands in the free space on the right of the title row and takes no height:
     at 1920×1080 every table card, with up to 12 tables, has the same size and position as without it, and the standings
     split into the same number of pages. It covers neither the title nor the "STRANA x / y" pill, also with the longest
     titles. Default: the playoff note of DSH-016 item 4 is not shown on the TV; before the first match exists the block
     says "Zápasy ešte nezačali" with the player numbers; below the TV layout (no fit) it stands under the title; while
     offline it keeps the last numbers (item 6).
  8. Centred in the footer stand the rotation controls: a button that pauses and resumes, one dot per step of the
     rotation, the countdown to the next switch ("o 12 s"), the time of the page on screen between a "−10 s" and a "+10 s"
     button, and an eye button that takes that page out of the rotation or puts it back. Default: the steps are those of
     the current round (item 4), in its order: one for the tables (their two pages keep alternating every 15 s inside it,
     with the pill of item 3), one per standings page, one for the bracket of the division whose turn it is, one for the
     sponsors and one for support, each only when the round has it. When the steps change, the page on screen and its
     elapsed time stay; if that page is gone, the next one that is not hidden shows from zero, also while paused. When
     there is no other page to switch to, no countdown is shown, the bar of item 9 is full and the page's time starts from
     zero once another page appears.
  9. The dot of the page on screen is a bar that fills until the switch. A click on a dot opens its page, starts that
     page's time from zero, and the rotation goes on from there in its order. While the mouse is on a dot, or it was
     reached with the keyboard, a preview of its page shows above it with the page's name and time. Default: the preview is
     the real page scaled down, with live data, not a drawing; it is not read by a screen reader. The tables' dot opens and
     previews the first table page. A page is named "Stoly" or by its heading, with the division for a bracket and
     "strana x / y" when there are several standings pages. A new round, with the next division's bracket, starts only when
     the TV moves forward from the last step to the first, by itself or with a key; opening a dot or going back never
     changes the round.
  10. Pause keeps the page on screen until somebody resumes, opens another page or hides it; the page's time stands still
     and continues from the same point. Default: the page's data stays live; of two table pages the one on screen stays;
     "POZASTAVENÉ" shows under the title, beside the page pill, and the countdown says "stojí"; opening or hiding a page
     leaves the TV paused, on the new page at zero; after a reload the rotation runs.
  11. "−10 s" and "+10 s" change how long the page on screen stays, now and in later rounds. Default: the time belongs to
     the kind of page (tables, standings, bracket, sponsors, support), so every standings page has the same one; it goes
     from 10 s to 5 minutes, but with two table pages the tables stay at least 30 s, so that both are seen (a shorter
     time counts as 30 s, and the buttons step from there); at a limit its button is disabled. When the page has already
     been shown for its new time or longer, the TV switches to the next page at once, or on resuming when it is paused.
  12. The eye button hides the page on screen: the TV goes to the next page and skips the hidden one in every round until it
     is put back. Default: hiding, too, is by kind of page, so hiding the standings hides all of them. The dot of a hidden
     page is dashed and still opens it; an opened hidden page stays for its time, and the eye button puts it back. The last
     kind that is not hidden, among those the round has now, cannot be hidden: its button is disabled. A kind that goes
     away by itself (the last bracket, the sponsors) and comes back is still hidden. While every kind the round has is
     hidden, also when the others are still loading after a reload, the tables show; the TV leaves them at once when a page
     that is not hidden appears.
  13. The page times and the hidden kinds are kept on that TV only: in its browser, per tournament. They survive a reload
     and never reach the server or another screen. Default: when the browser cannot store them, they hold until the page is
     closed; a stored value that cannot be read is ignored, and a time outside the limits is brought to the nearest one.
  14. Default: the rotation controls show for 5 seconds after the last mouse move, touch or key press on the TV and then
     fade out; the exit link and the fullscreen toggle stay. While faded out they cannot be pressed: a first touch only
     shows them. They do not fade while one of them that was reached with the keyboard has the focus. They take no height,
     shown or not: at 1920×1080 the cards, the split of the standings into pages and the bracket are the same as without
     them (items 1, 3 and 7).
  15. Default: the right arrow and Page Down open the next page that is not hidden, the left arrow and Page Up the previous
     one (a presenter's clicker sends these keys), wherever the focus is. Space pauses or resumes, also after a mouse click
     on a button; on a control reached with the keyboard, Space and Enter press that control. A key pressed with Alt, Ctrl
     or Meta is left to the browser.
  16. Default: every control is a real button with a Slovak name, at least 44 × 44 px, except that with many steps the dots
     get narrower, down to 24 px, so that the row fits the footer. With reduced motion (`prefers-reduced-motion`) nothing
     slides or fades: the bar moves in steps of a second and the controls come and go at once. On a screen too narrow for
     the row beside the footer's other parts it stands just above the footer. Below the TV layout (no fit) the controls are
     a row of the scrolling page that does not fade, without previews and without the keys of item 15.
  17. A category of the SSTZ pool is named and ordered as DIV-015 item 8 says.
  18. **Projector mode.** A toggle in the TV's top panel switches between today's look and the projector mode, and
     back. The projector mode is made for projectors that show contrast and small type poorly: it shows the same pages,
     rotation, live data, offline badge, progress and controls as items 1 to 17. Both looks, today's and the projector
     mode, take their look from the hall screen of the owner's design (`design/designer-v2/2-tv/` and
     `design/designer-v2/STYLE.md`, ADR 0028), in Choppa's colours (PLT-012) with green tables; what the screen shows
     and does is what this requirement says, also where the design's demo differs. The projector mode stays apart by its
     larger figures and names, readable from far, and its own layout below.
     The toggle is a real button with a Slovak name, at least 44 × 44 px, and follows the controls' visibility of item 14.
     The choice is kept on that TV only, in its browser, per tournament, like item 13, and survives a reload; without a choice the TV
     opens in today's look. Default: the sets won and the points of the set in play are the card's large figures; the
     points of the finished sets stand small in its time line, in the order of the rows; the queue lists two games; a
     time-out is a band under the names; a card's size follows the number of tables on the page (2, 4 or 6); the bracket's
     page is headed with its division, with the podium and the third-place match beside the board.
     Default (owner, 2026-12-29, #1726: "a poor data projector, 15 m away; eliminate dead space, big numbers and names
     are important"): a table card has no empty areas; its room goes first to the figures and the names, as large as
     fit. At 1920×1080 with 6 tables on the page (larger with 2 or 4): the points of the set in play at least 110 px,
     the sets won at least 90 px, the table number at least 120 px, the names at least 56 px (a long name takes a second
     line, then shrinks, never below 44 px), "Stôl je voľný" at least 56 px; the status line, the time line and the
     queue at least 28 px, bold and in high contrast, the queue down to one game when two do not fit at that size.
     Default (2026-12-29, #1726): while a time-out runs, its band takes the room of one queue game, so with 6 tables the
     queue is hidden for that minute; two tables stand one above the other, each the screen's full width; the set's
     running time is labelled with its number ("SET 3 03:46"), which replaces the captions above the figures.
     In the projector mode the bracket page shows the bracket with a small overview map of the whole bracket that marks
     the part on screen, and the podium. A large bracket is shown in parts that rotate like the other pages; the map
     shows which part is on screen. Nothing on it can be clicked or edited (no editor, no match selection).
     Default: the page shows the round being played (the first with a match not finished): up to 4 of its matches on
     the left and the matches they lead to on the right; a longer round is split into parts of 4, and finished rounds
     show only on the map. From the semifinals on, one page shows the semifinals, the final, the third-place match and
     the podium. Each part is a step of its own in the rotation, with its own dot and the bracket's page time (40 s by
     default); all parts of the division whose turn it is show in the same round, like the standings pages. Byes and a
     play-in round are drawn from our bracket's own links and marked as on the Play-off tab. Only what the public
     bracket already gives is shown (players' public names, sets won, status, table, finished sets; live points from
     the live stream), no seed numbers and no new public fields. The map cannot be clicked; the parts open from the
     controls' dots. A match of a later round that has both its players already, as byes brought them there, is shown on
     a part of its own after these, so every match that can be played is on a page; a finished match shows no table; when
     a bracket gets fewer parts, the TV stays on it, on its last part (settled by default, 2026-12-28).
- **History:** 2026-12-14: imported from Product Spec v0.3 §11.1 and `docs/02-flows.md`. 2026-12-14:
  owner's answer to `context.md` §8 item 12 (#47, option b): tables, group standings, then the
  bracket, with the proposed timings. Item 4 changed.
  2026-12-18: owner decision (#971): the referee's typed name saved on the match is public once the match has started (`current.refereeName` on `GET /api/public/tables` and `/tables/:id`, null before the start or when no name was typed); queue items, the lock and device ids stay private.
  2026-12-18: owner decision (#1000): the TV footer keeps the prototype's "Späť na turnaj" exit link to the dashboard. Item 1 changed.
  2026-12-18: owner decisions on #1076: item 2 adds the cards and the used-timeout icon on each player's
  side; the setting that controls the icon (default on) settled by default (2026-12-18). 2026-12-18: implemented by #1076.
  2026-12-18: owner request (#1102): item 2 adds the stage line on each table card (the group, or the
  playoff round). Item 2 changed; the stage line is not yet delivered. Settled by default, 2026-12-18:
  Default: a round of more than 16 is shown as "Kolo <n>" (n counted from the first round); the
  label sits on the card for both the match in play and the queued games; the Tables tab and the
  player view are unchanged (a later issue).
  2026-12-18: settled by default (#1102, #1137): Default: a play-in round (round 0) shows "Predkolo";
  a tie decider match shows "Rozhodujúci zápas" (its stage code is `decider`, with no group). 2026-12-18:
  the stage line of item 2 implemented by #1137.
  2026-12-18: owner's answers on #1086: while a timeout runs, the table's TV card switches to a
  timeout view (who took it, the countdown, the score), replacing the countdown shown inside the
  normal card; item 2 changed, status back to accepted. The view's composition, its scope (that card
  only, pages and rotation unchanged, the queue below) and the offline catch-up settled by default,
  2026-12-18.
  2026-12-18: the timeout view of item 2 implemented by #1152.
  2026-12-19: owner's choice on #1250 (with screenshots): item 2 puts each player's sets won beside
  their points on their row and drops the separate sets total from the set-history row; status back
  to accepted.
  2026-12-19: item 2's sets beside the points implemented (#1250).
  2026-12-20: owner's design (#1308): item 2's score becomes a tennis-style overlay (name, serve dot,
  `SETY`, one points column per played set with the set in play last and highlighted, set winners'
  points in the accent, no `BODY` column); the set-chip strip and its per-set durations are removed;
  after the match no serve dot and no highlighted column. Status back to accepted.
  2026-12-20: item 2's tennis-style scoreboard implemented (#1308).
  2026-12-20: owner's request (#1310): item 1 adds a fullscreen toggle beside the exit link (its place, a label that
  follows the real fullscreen state, and hiding without fullscreen support settled by default, 2026-12-20) and requires every TV page to fit 1920×1080;
  item 3 notes that each table page fits; item 4 adds the standings pages of whole groups, one page per rotation
  round (settled by default, 2026-12-20), and the brackets of several divisions in turn, scaled to fit. The rotation
  timings are unchanged. Status back to accepted.
  2026-12-20: items 1, 3 and 4 of #1310 implemented (#1310).
  2026-12-20: owner's decisions (#1318): item 4 shows every standings page in the same round before the bracket,
  and each standings page holds one division's groups under that division's name, in the divisions screen's order;
  item 3 adds the "STRANA x / y" pill to every multi-page TV view, standings included; this replaces the
  one-page-per-round Default of #1310. The page time (20 s per standings page), the pill counting across divisions
  and the per-division scrolling page below the TV layout settled by default, 2026-12-20. Status back to accepted.
  2026-12-20: items 3 and 4 of #1318 implemented (#1318).
  2026-12-22: owner's decision (#1406, epic #1405): items 2 and 5 show the public name (REG-008) instead of the full name.
  Status back to accepted until the nickname build.
  2026-12-22: owner's decision (#1387, epic #1386): item 4 adds the sponsors page (SPN-008).
  2026-12-22: items 2 and 5's public name implemented via #1411.
  2026-12-22: item 4's sponsors page delivered by #1394, the last open part.
  2026-12-24: owner's decision (#1483, epic #1482): item 7 added (progress bar and player numbers on every view, no table
  card gets smaller). Its place and Defaults settled by default, 2026-12-24. Status back to accepted until #1486's build.
  2026-12-24: owner's decision (#1490, epic #1489): item 4 adds the support page (SPN-013) at
  the end of a round. Status back to accepted until #1493's build.
  2026-12-24: owner's decision (#1503): item 4: no group standings of a division in its playoff, and the bracket for 40 s
  (was 20 s), double a standings page. Counting this per division, and the division without a bracket, settled by default,
  2026-12-24. Status back to accepted until #1503's build.
  2026-12-24: item 4's playoff divisions without group tables and the 40 s bracket delivered by #1503.
  2026-12-24: item 7 delivered by #1486; with item 4's support page (#1493) on main, every item is delivered.
  2026-12-25: owner's request (#1626), with an approved prototype: a person at the TV can pause the rotation, open a page
  from its dot with a preview, change the page times and hide pages, all kept on that TV only. Items 1 and 4 changed, items
  8 to 16 added. The parts marked Default in them settled by default, 2026-12-25. Status back to accepted until #1626's build.
  2026-12-25: items 1, 4 and 8 to 16 delivered by #1626.
  2026-12-28: owner's decision (#1648, spec #1666): item 17 refers to the SSTZ categories' name. Status back to accepted
  until its build, after the event.
  2026-12-28: the SSTZ categories' name delivered by #1672; status implemented. 2026-12-28: owner's request (#1698): item 18, the projector mode with its own design and a toggle in
  the top panel; status back to accepted until its build; the kept choice, the default and the toggle's size and visibility settled by default.
  2026-12-28: item 18 delivered by #1698; status implemented. Settled by default, 2026-12-28: in the projector mode the
  finished sets' points stand small in the card's time line, not as columns (item 2), the queue lists two games, the
  card's size follows the number of tables on the page, a long name takes a second line, the bracket's page is headed with
  its division, and the podium and the third-place match stand beside the board. 2026-12-28: owner's request: item 18's bracket page follows the second design
  (`design/choppa-tv-mode-2-playoff/`); the parts that rotate, the map and no clicking settled by default; status back to accepted until its build.
  2026-12-28: item 18's bracket page delivered by #1703; status implemented. The parts for matches that byes bring forward,
  no table on a finished match and staying on the same bracket settled by default, 2026-12-28.
  2026-12-29: owner's request (#1726): item 18's type sizes for a poor projector seen from 15 m, settled as a Default; status back to accepted until its build.
  2026-12-29: delivered by #1726; status implemented. The queue during a time-out, two tables one above the other and the
  set's number in the time line settled by default, 2026-12-29.
  2027-01-02: owner's decision (#1748, ADR 0028): item 18's look comes from `design/designer-v2/2-tv/` and STYLE.md, no
  longer from `design/choppa-—-práve-pri-stole/` and `design/choppa-tv-mode-2-playoff/`; what the TV shows and does is
  unchanged, and nothing was settled by default. Status back to accepted until the new look is built.
  2027-01-02: owner's decision (#1759): both TV looks, today's look and the projector mode, follow
  design/designer-v2/2-tv/ and STYLE.md (ADR 0028).

### DSH-008 The start page explains the app
- **Status:** implemented
- **Delivered by:** #1031 (all items: `apps/web/src/features/start/StartPage.tsx`, `apps/web/src/routes/index.tsx`, tests `apps/web/src/features/start/__tests__/start-pages.test.tsx`, `e2e/start-and-turnaje.spec.ts`)
- **Acceptance:**
  1. `/` is a static page, with no login and no tournament data, that explains in Slovak what the app
     is.
  2. It links to the tournament list `/turnaje` (DSH-009) and has a "For organisers" button that
     opens `/admin/sign-in` (ADM-001). Default: these stay in the page's sections (DSH-013) beside the same links in
     the header (DSH-014).
  3. `/` no longer redirects to the Tables tab.
- **History:** 2026-12-18: added by owner's decision (multi-tournament platform); it settles the
  open question of #913 (what `/` shows).
  2026-12-22: item 2 points to the header's links (DSH-014, #1397); the page's own buttons are unchanged (settled by
  default, 2026-12-22), so the status stays.

### DSH-009 `/turnaje` lists the public tournaments
- **Status:** implemented
- **Delivered by:** #1026 (items 1, 3 and 4, server: `GET /api/public/tournaments`, `apps/server/src/modules/tournaments/public-routes.ts`, test `apps/server/src/modules/tournaments/__tests__/tournaments.test.ts`); the page (items 1, 2 and 4: `apps/web/src/features/start/TournamentListPage.tsx`, `apps/web/src/routes/turnaje.tsx`, tests `apps/web/src/features/start/__tests__/start-pages.test.tsx`, `e2e/start-and-turnaje.spec.ts`): #1031
- **Acceptance:**
  1. `/turnaje` needs no login and lists every tournament that is neither archived (ADM-012) nor
     deleted, whatever its state.
  2. Each row shows only the tournament's name, venue and date; tapping it opens `/t/<id>/tables`.
  3. Its endpoint returns only the ID, name, venue and date of each tournament (PRV-001 item 4);
     never the owner, state, settings or any count.
  4. Default: sorted by date, newest first, then by name with Slovak collation (I18N-005); with no
     tournament the page says there are none. It is loaded when opened, not updated live.
- **History:** 2026-12-18: added by owner's decision (multi-tournament platform). Item 4 settled by
  default, 2026-12-18.

### DSH-010 An unknown tournament shows a not-found screen
- **Status:** implemented
- **Delivered by:** #1026 (items 1 and 2, API side for the tournament itself: `GET /api/public/tournaments/:tournamentId` answers `404 NOT_FOUND` for an unknown or deleted id and keeps answering for an archived one); the per-tournament public endpoints by #1027 and #1028; the screen by #1030 (`apps/web/src/features/tournament-site/NotFoundScreen.tsx`, `TournamentGate.tsx`; tests `apps/web/src/features/tournament-site/__tests__/tournament-site.test.tsx`, `e2e/tournament-not-found.spec.ts`)
- **Acceptance:**
  1. Any `/t/<id>/…` page whose ID is unknown or belongs to a deleted tournament shows a not-found
     screen that reveals nothing else, and the public endpoints answer `404` (`NOT_FOUND`).
  2. An archived tournament is not "not found": its pages keep working (ADM-012 item 1).
  3. Default: the not-found screen links to `/turnaje`.
- **History:** 2026-12-18: added by owner's decision (multi-tournament platform). Item 3 settled by
  default, 2026-12-18. 2026-12-18: the screen delivered by #1030; implemented.

### DSH-011 `/navod` walks the organiser, the player, the referee and the buffet server through the day
- **Status:** implemented
- **Delivered by:** #914 (`/navod`, `apps/web/src/features/start/GuidePage.tsx`; the start page's link in `StartPage.tsx`); the 2026-12-22 changes to items 1, 2 and 4 by #1404; tests `e2e/navod.spec.ts`
- **Acceptance:**
  1. `/navod` is a static page for the whole site, not one tournament's: it needs no login, loads no
     tournament data and calls no endpoint except the header's organiser session check (DSH-014 item 3). It never
     shows the referee PIN, the buffet PIN or any personal data (registration has no key, REG-001).
  2. It has four walkthroughs, each a numbered list of steps in Slovak, in this order:
     - **Organiser** (the admin who runs the event): sign in to the admin console with email and
       password; set up the tournament (name, date, venue, tables, match formats); open
       registration, put the QR code up at the venue and add walk-in players by hand; check the
       shared pool, accept the suggested division splits and fix duplicates; generate the groups
       of each division (shuffle, pin, swap), then lock and start the division; share the referee
       PIN with the referees; share the buffet PIN with the buffet servers (BUF-001); run the day from the live control room (table queues, calling
       players, reassigning, resolving issue flags, score corrections); when the groups finish,
       advance the qualifiers and run the bracket through the final and the third-place match;
       export the results, print diplomas for the top three, and delete a player's data on
       request.
     - **Player:** scan the QR code at the venue and fill in the form (a parent or guardian ticks
       the box when the player is under 16); keep the personal link from the confirmation page
       (bookmark it or add it to the home screen); open Player view for the division, the group
       and the next match; watch for being called (the table and the opponent appear on the
       player's page and on the TV); show the QR code on the personal-link page at the buffet (BUF-008); play, follow the Groups tab to see who qualifies, then the
       Playoffs tab for the bracket; to change or withdraw the registration, ask at the desk.
     - **Referee:** open the referee page, enter the shared PIN and type your name; pick a match
       from the list (or the one called to your table); score by tapping the big buttons for each
       point, with the serve indicator showing who serves; undo a wrong tap and take a timeout
       when asked; confirm each set and the match when prompted; handle the exceptions (a walkover
       after the no-show timer, a retirement, handing the match over when the phone dies); return
       to the list for the next match.
     - **Buffet:** get the buffet PIN from the organiser; open the tournament and tap "Bufet" in the header (on a phone,
       in the header's menu, DSH-012); enter the PIN and type your name (BUF-002); scan the QR code on the player's personal-link page, or find the player in
       the list (BUF-004, BUF-009); confirm the serving in the popup (BUF-005); undo the latest serving if it was a
       mistake, with a confirmation (BUF-006); sign out when your shift ends. It also says that a phone holds one PIN
       role at a time: signing in to the buffet ends a referee session on it (BUF-011), so a referee using the same
       phone finishes or hands over the match and signs out first.
     Default: the wording of the Buffet walkthrough and of the two new steps (organiser, player).
  3. The start page `/` (DSH-008) links to `/navod`.
  4. Default: the top of the page has one link to each of the four walkthroughs, which jumps to
     it on the same page: "Organizátor", "Hráč", "Rozhodca" and "Bufet".
  5. Default: the page is laid out for a phone (390×844) first and needs no horizontal scrolling
     there.
- **History:** 2026-12-18: added by owner's decision on #914 ("Use the defaults"): the path is
  `/navod`, the walkthroughs follow the outline in #914 as written, and the start page links to the
  page once #1031 has merged. Items 4 and 5 settled by default, 2026-12-18.
  2026-12-19: wording follows REG-001 (#1226, #1243): registration has no key any more; no change in behaviour.
  2026-12-22: item 1 names the header's session check (DSH-014, #1397); the page itself is unchanged, so the status stays.
  2026-12-22: owner's request of 22 December 2026 (#1403, epic #1396): the Buffet walkthrough and one new step each
  for the organiser and the player (item 2), four jump links (item 4), and the buffet PIN named beside the referee PIN
  (item 1). The wording of the steps settled by default, 2026-12-22. Status back to accepted until #1404's build.
  2026-12-22: the changes delivered by #1404; status implemented.

### DSH-012 The tournament header links to the tournament list, the manual and the sign-ins, and has a register button
- **Status:** implemented
- **Delivered by:** #1093 for items 1, 2, 4 (referee and admin) and 5, and item 3's links staying after sign-in
  (`apps/web/src/features/tournament-site/SignInLinks.tsx` in the headers of the public site, the registration pages,
  the player page, the referee pages and the buffet page; tests
  `apps/web/src/features/tournament-site/__tests__/tournament-site.test.tsx`, `e2e/sign-in-links.spec.ts`); the PIN
  session's replacement is BUF-011 (server side #1089); item 4's buffet PIN screen by #1090
  (`apps/web/src/features/buffet/BuffetSignIn.tsx`); items 6 to 9, the register button in the public header, by #1238 (`apps/web/src/features/dashboard/PublicShell.tsx`, `apps/web/src/features/tournament-site/use-signed-in.ts`, `apps/web/src/lib/pin-session-marker.ts`; tests `apps/web/src/features/dashboard/__tests__/PublicShell.test.tsx`, `e2e/header-register.spec.ts`); the 2026-12-22 changes to items 1, 2 and 5 by #1398 (`HeaderMenu.tsx`, `SignInLinks.tsx`; the same tests)
- **Acceptance:**
  1. The header of each tournament page (`/t/<tournament>/…`: the public site, registration, player, referee and
     buffet pages) shows five small links, visible to everyone and visually quieter than the two main tabs: "Turnaje"
     (`/turnaje`, DSH-009), "Návod" (`/navod`, DSH-011), "Bufet", "Rozhodca" and "Admin". The last three open that
     tournament's sign-in (`/t/<tournament>/buffet`, `/referee`, `/admin`, PLT-014). The logo opens the start page `/`
     (DSH-008). Default: the links stand in that order, on the right before the live badge, and open in the same tab.
  2. At 390 px width the logo, the register button (item 6) and the theme toggle, on the pages that have them, stay
     visible, and the five links are in one "Menu" (it replaces the "Prihlásenie" menu), with the sign-out entries
     (DSH-015) below them; the header does not overflow horizontally. Default: the links fold into the menu whenever
     the header is narrower than 1200 px, so no width between a phone and a desktop overflows; below 430 px the menu
     shows its icon only, its name kept for screen readers; it closes when an entry is picked or on Escape. A page's
     own back link and live badge stay where they are. Default: nothing overflows down to 320 px: at 360 px and
     narrower the live badge shrinks to its dot (its text stays for screen readers), and at 350 px and narrower the
     logo beside the register button stands without its word; the label "REGISTRÁCIA HRÁČA" is hidden below 375 px,
     and the confirmation's mark shows its icon only below 390 px (settled by default, 2026-12-22, #1442).
  3. The links are always shown, also when a session exists; a signed-in visitor opening the matching link lands on
     that role's own page. Signing in as the other PIN role replaces the current PIN session (BUF-011); the admin
     session is separate.
  4. The sign-in entries are links only: a visitor without a session sees the PIN or password screen and no data (BUF-004
     item 4, SCO-001); the PIN or password is the lock, not the link.
  5. Slovak labels come only from `apps/web/src/locales/sk/`; the platform pages `/`,
     `/turnaje` and `/navod`, which belong to no tournament, have their own header (DSH-014), as the not-found screen (DSH-010) does. Default: the TV page
     (`/t/<id>/tv`) shows none of this (TV mode has no controls).
  6. While the tournament's registration window is open (REG-001), the public site's header shows a big, prominent
     orange "Registrácia" button in place of the live badge; it opens that tournament's registration form
     (`/t/<tournament>/register`, REG-001). At 390 px it sits beside the "Menu" and
     the theme toggle and the header does not overflow horizontally.
  7. While the window is closed, the header shows the live badge as before, plus a small quiet text
     "Registrácia uzavretá".
  8. When the visitor is signed in, the header shows the live badge only and nothing about registration (neither item 6
     nor item 7). Default: signed in means this browser holds a personal link of this tournament (REG-003), a referee
     or buffet PIN session of this tournament (SCO-001, BUF-011) or any admin session (ADM-001).
  9. Default: items 6 to 8 apply to the public site's header, the one with the live badge; the registration, player,
     referee and buffet pages keep items 1 to 5 only. The open state comes with the tournament's public summary
     (REG-001 item 6) and is at most a minute old.
- **History:** 2026-12-18: new, owner decision on epic #1088 (buttons for everyone, "Rozhodca" label, collapse on a
  phone, buttons stay after sign-in). Item 5's start-page exclusion settled by default, 2026-12-18. PR #1077 (not
  merged) changes DSH-002 and DSH-007; this requirement refers to them by ID only. 2026-12-19: items 1, 2, 4 and 5 delivered by
  #1093; the Defaults of items 2 and 5 settled by default, 2026-12-19.
  2026-12-19: owner's decision (#1226): items 6 to 8 added (the register button in place of the live badge while
  registration is open, the closed text, nothing for a signed-in visitor). The meaning of signed in (item 8) and
  item 9 settled by default, 2026-12-19.
  2026-12-19: items 6 to 9 delivered by #1238. Item 8's PIN sessions are known from a note this browser keeps on a PIN sign-in (the role only), so the header asks the server nothing that fails for a visitor without a session (settled by default, 2026-12-19).
  2026-12-22: owner's decision on #1397 (epic #1396): items 1, 2 and 5 changed ("Turnaje" and "Návod" join the links,
  the logo opens `/`, one "Menu" on a phone in place of "Prihlásenie", the platform pages get DSH-014). The order of
  the links, the same tab and the 1200 px fold settled by default, 2026-12-22. Status back to accepted until #1398's build.
  2026-12-22: the changes delivered by #1398; status implemented.
  2026-12-22: item 2's Default for the narrowest phones, and the menu's icon-only width (430 px, was 400 px), settled by default, 2026-12-22, #1442; delivered by #1442.

### DSH-013 The start page presents the platform in arrow-navigated sections
- **Status:** implemented
- **Delivered by:** #913 (all items: `apps/web/src/features/start/StartPage.tsx`, `apps/web/src/features/start/useShowcase.ts`, tests `apps/web/src/features/start/__tests__/showcase.test.tsx`, `e2e/showcase.spec.ts`)
- **Acceptance:**
  1. Default: the showcase is the start page `/` (DSH-008) itself, as a short stack of full-screen
     sections, one idea each. No new route.
  2. Default: the sections are, in this order: the hero (the app's name and logo, PLT-012, one line on
     what it is, a button to `/turnaje`); register by QR (players sign up by scanning a code and keep a
     personal link); tap-to-score (referees score on their phones with big buttons, undo and timeouts);
     live everywhere (tables, matches, standings and the bracket update live on a phone or the venue TV);
     groups to bracket (balanced round-robin groups, then a single-elimination bracket with a third-place
     match); run the day (the admin console and live control room, results export and diplomas); and the
     closing section.
  3. The visitor moves between the sections with previous and next buttons on screen, with the keyboard's
     arrow keys (Left or Up for the previous section, Right or Down for the next) and with normal scrolling or swiping on a phone. An indicator shows which section is shown.
  4. The buttons and the indicator can be reached by keyboard and are labelled for screen readers. With
     `prefers-reduced-motion` the page moves between sections without animation.
  5. Default: the closing section links to `/turnaje` (DSH-009), `/navod` (DSH-011) and the organisers'
     sign-in `/admin/sign-in` (ADM-001). It keeps DSH-008 item 1: no login, and the page calls no endpoint and
     loads no tournament data, so it has no registration button. The header's organiser session check (DSH-014
     item 3) is the only request.
  6. Pictures are compositions of the real screens' parts (ADR 0015) with synthetic names only
     (`docs/05-slovak.md`); never age or sex (PRV-001), no WTT branding. All copy comes from
     `apps/web/src/locales/sk/`.
  7. Default: the page is laid out for a phone (390×844) first with no horizontal scrolling, and the
     sections fill the viewport on a TV-sized screen (1920×1080) too.
- **History:** 2026-12-19: added for #913. The owner asked for the defaults ("do only defaults, then we may
  change it"), so its four questions took the recommended answer: the showcase is `/` with no new route
  (item 1), the seven sections of #913 (item 2), no registration button (item 5), and the spec before the
  build. Items 1, 2, 5 and 7 settled by default, 2026-12-19. 2026-12-19: all items delivered by #913.
  2026-12-22: item 5 names the header's session check (DSH-014, #1397); the sections are unchanged, so the status stays.

### DSH-014 The platform pages have a header with the tournament list, the manual and the organiser's way in
- **Status:** implemented
- **Delivered by:** #1399 (all items: `apps/web/src/features/start/StartShell.tsx`, `apps/web/src/features/admin/organiser-session.ts`, tests `apps/web/src/features/start/__tests__/platform-header.test.tsx`, `e2e/platform-header.spec.ts`)
- **Acceptance:**
  1. The header of `/`, `/turnaje`, `/navod` and, by Default, the not-found screen (DSH-010) shows the logo (opens `/`), "Turnaje" (`/turnaje`), "Návod" (`/navod`),
     one organiser link and the theme toggle. Default: the links stand in that order, in the style of the tournament
     header's links (DSH-012), and open in the same tab; the link of the page being shown is marked as current.
  2. Without an organiser session (ADM-001) the organiser link reads "Pre organizátorov" and opens `/admin/sign-in`.
     With one it reads "Konzola" and opens `/admin`, and the header also offers "Odhlásiť sa", which ends the organiser
     session (DSH-015 items 3 to 5) and stays on the page; the link then reads "Pre organizátorov" again.
  3. Default: the session is known from the check DSH-012 item 8 uses (`/api/auth/get-session`, which answers `200`
     without a session), kept for five minutes; an organiser sign-in or sign-out in this tab, the console's included,
     updates it at once. Until it answers, and when it fails, the header shows "Pre
     organizátorov". It is the only request the header makes.
  4. The header has no referee and no buffet entry: a referee picks the tournament from "Turnaje" and uses that
     tournament's "Rozhodca" (DSH-012).
  5. At 390 px width the logo and the theme toggle stay visible and everything else is in the same "Menu" as DSH-012
     item 2, with the same fold, keyboard behaviour and 44 px targets; the header does not overflow horizontally.
  6. Slovak labels come only from `apps/web/src/locales/sk/`.
- **History:** 2026-12-22: new, owner's decision on #1397 (epic #1396); it replaces DSH-012 item 5's "the start page
  and `/turnaje` show none". The Defaults of items 1 and 3 settled by default, 2026-12-22.
  2026-12-22: implemented by #1399.

### DSH-015 Each signed-in role can log out from the header
- **Status:** implemented
- **Delivered by:** #1399 for the platform header's organiser sign-out (items 3 to 5); #1400 for the tournament headers (all items: `apps/web/src/features/tournament-site/use-header-sign-out.ts`, `SignInLinks.tsx`, `HeaderMenu.tsx`, `apps/web/src/lib/pin-session-marker.ts`; tests `apps/web/src/features/tournament-site/__tests__/header-sign-out.test.tsx`, `e2e/header-sign-out.spec.ts`); #1443 for item 5's organiser sign-out counting only the server's own success (`200` with `{ "success": true }`, `apps/web/src/features/admin/auth-api.ts` `signOut`; `header-sign-out.test.tsx`)
- **Acceptance:**
  1. The tournament header (DSH-012) offers one sign-out entry per session this browser holds on this tournament:
     referee, buffet and organiser. Without a session it offers none. A browser holds at most one PIN session
     (BUF-011), so there are at most two entries.
  2. Default: the entries read "Odhlásiť sa (rozhodca)", "Odhlásiť sa (bufet)" and "Odhlásiť sa (admin)", in that
     order, after the links; they name the role only, never the typed name. The last one follows the "Admin" label
     (DSH-012 item 1). While the links are folded, the entries are in the "Menu"; otherwise they are in a small
     "Odhlásiť sa" menu of the same kind after the links, shown only while there is an entry.
  3. An entry ends only its own session: the referee session (SCO-001 item 8), the buffet
     session (BUF-002) or the organiser session (ADM-001). The other sessions, and other devices, are not affected.
     There is no "log out of everything". Default: no confirmation is asked.
  4. After a sign-out the entry disappears. From a referee page the referee sign-out opens the tournament's PIN screen
     (`/t/<id>/referee/pin`); on the buffet page the buffet sign-out shows its PIN screen. Default: on any other page
     the visitor stays where they are, and the header's registration part (DSH-012 items 6 to 8) follows at once.
  5. Default: a failed sign-out (no connection, or an answer that is not a success) changes nothing: the session and the entry
     stay, and the header shows "Odhlásenie sa nepodarilo. Skúste to znova." (the console's text, ADM-001), announced
     to screen readers.
  6. Default: a PIN session is known from the note this browser keeps on a PIN sign-in (DSH-012 item 8), and also from
     being on a referee page past the PIN screen or on the buffet page signed in; an organiser session from the check
     of DSH-014 item 3. A PIN sign-in removes this browser's notes of every other
     tournament, because the new session replaces theirs. A note left behind by a session that has already ended still shows its entry; using it clears
     the note.
  7. The buffet page's own "Odhlásiť sa" button and the console's (ADM-001) stay.
- **History:** 2026-12-22: new, owner's decision on #1397 (epic #1396). The Defaults of items 2 to 6 settled by
  default, 2026-12-22. 2026-12-22: implemented by #1399 and #1400.
  2026-12-22: item 5's "an answer that is not a success" applied to the organiser sign-out by #1443 (it counted any `2xx` before).

### DSH-016 The public page shows how far the tournament is
- **Status:** implemented
- **Delivered by:** the server part (item 2, the counting of items 1 and 3, and the note's condition of item 4) by #1484 (`GET /api/public/t/<id>/progress`, `apps/server/src/modules/public/progress.ts`, `__tests__/public-progress.test.ts`); items 1 and 3 to 6 on the public page by #1485 (`ProgressWidget.tsx` above the tabs in `PublicShell.tsx`, with the query in `progress.ts` and `ProgressBar.tsx`; `__tests__/ProgressWidget.test.tsx`, `e2e/public-live-scores.spec.ts`)
- **Acceptance:**
  1. A widget above the tabs, on every tab of the public site (DSH-001), shows four numbers and a progress bar:
     **Prítomní** (active players marked present, ADM-021), **Hrajú** (active players in a started division, any stage
     after `pool`, as in DIV-012 item 2), **Odohrané zápasy** (played) and **Zápasy spolu** (total). The bar shows played
     out of total with its percentage.
  2. The numbers come from the public read `GET /api/public/t/<id>/progress`, for that tournament only; an unknown
     tournament is `404`. It returns the four numbers and whether playoff matches are still to come, and nothing else:
     no name, no id, no arrival time and no number of missing players (PRV-001 item 7).
  3. Played counts the matches with status `completed`, `walkover` or `retired`. Total counts every match that exists
     except `cancelled` ones: group matches, tie deciders (BRK-003) and playoff matches. A bye is not a match.
  4. Matches exist only once a division's groups are locked (DIV-008) or its bracket is confirmed (BRK-004), so the total
     grows during the day and the bar may move back. While a started division that will have a bracket has not confirmed
     it, the widget says "Play-off zápasy pribudnú po skupinách". A division that skips the bracket (DIV-005 item 4) never
     causes the note.
  5. While no match exists the widget shows "Zápasy ešte nezačali" in place of the percentage and the bar, with the player
     numbers.
  6. The widget updates live with the tabs (DSH-001 item 2) when a match ends, is corrected or is created. Default: the
     player numbers are at most one minute old.
- **Default:** the look is the prototype's "PRIEBEH TURNAJA" card with its progress track (ADR 0012); the prototype's "NA
  STOLOCH" and "NASLEDUJE" cards are not built. The percentage is a whole number rounded down, so 100 % means every match
  is played. On a phone (390 px) the widget is at most 160 px tall and the page does not scroll sideways. The bar has a name
  and a value for a screen reader. A failed read keeps the last numbers; when there are none yet the widget is not shown,
  and the tabs work either way (settled by default, 2026-12-24).
- **History:** 2026-12-24: new, owner's decisions (#1483, epic #1482): the public sees the number of present players only;
  "playing" is players in a started division, not only those at a table; the total may change when playoffs start.
  2026-12-24: the server read implemented by #1484 and the public page's widget by #1485; status implemented.

### DSH-017 A Winners tab shows the winners of each completed division
- **Status:** implemented
- **Delivered by:** #1505 (`WinnersTab.tsx`, `winners.css`, the tab in `PublicShell.tsx`; `placings` in `apps/server/src/modules/public/standings.ts` and `anyCompleted` in `service.ts`; tests `public-winners.test.ts`, `WinnersTab.test.tsx`, `e2e/winners-tab.spec.ts`); item 6 by #1672 (`poolDivisionName` and `compareDivisions` in `packages/rules/src/divisionNames.ts`; test `apps/server/src/modules/public/__tests__/pool-names.test.ts`)
- **Acceptance:**
  1. The public site (DSH-001) has a tab **Víťazi** at `/t/<id>/winners`, right after Play-off, once at least one division
     is `completed` (BRK-006). Until then there is no such tab and the address leads to the Tables tab.
  2. The tab has one winners' podium per completed division, headed with its name, in the order of the divisions screen
     (DIV-001 item 9). It is drawn as a real podium, not as a table or a list: three steps side by side, the winner in the
     middle on the highest one, 2nd place on the left on a lower one and 3rd place on the right on the lowest, each step
     with its place number and the player's name above it (places from BRK-006). Divisions still being played are not shown.
  3. A division that took its placings from its one group (BRK-006 item 4) has its podium too. Players who share a
     place stand together on its step, and the step of a place nobody took is left out.
  4. The tab and a new podium appear on open pages without a reload when the admin completes a division.
  5. Names are the public names (REG-008 item 5); no public response gives a division's `placings` before it is completed.
  6. A category of the SSTZ pool is named and ordered as DIV-015 item 8 says.
- **Default:** "completed" is the admin's step in BRK-006 item 1, not the last point of the final, so a wrong score can be
  corrected before the winners are announced; the podium in the Play-off tab (DSH-005) stays and fills in at once as before.
  Open pages catch up within a minute at the latest. The steps use the
  app's colours, the winner's step in the orange accent, in both themes. At 390 px and at 320 px the three steps stay side by
  side, one podium per row, and long names wrap. A screen reader hears the places in the order 1, 2, 3. When all
  tabs do not fit a phone, the tab bar scrolls sideways with the current tab in view, and the page itself does not. The
  sponsors card (SPN-007) is on this tab. The TV has no winners page. No new route: the public standings carry the places
  and the public tournament says whether a division is completed (settled by default, 2026-12-24).
- **History:** 2026-12-24: new, owner's decision (#1505): a winners tab per category, shown only once a category is done.
  2026-12-24: owner's decision (#1505): item 2 is a winners' podium with steps, not a table. 2026-12-24: implemented by
  #1505.
  2026-12-28: owner's decision (#1648, spec #1666): item 6 refers to the SSTZ categories' name. Status back to accepted
  until its build, after the event.
  2026-12-28: the SSTZ categories' name delivered by #1672; status implemented.
