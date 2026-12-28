# Spec: rules engine

- **Module:** pure tournament rules in `packages/rules`, shared by the phone and the server · **Prefix:** RUL · **Epic:** #9, #10, #11, #12, #13
- **Intent:** `context.md` §4, §5 · **ADRs:** 0005, 0011 · **Design:** `docs/01-rules.md`

## Purpose
Every rule of play and every scheduling algorithm, as pure functions: no I/O, no clock, and
randomness only through an injected generator, so the same inputs always give the same output. The
server is the authority; the phone uses the same functions for prompts and offline taps.

## Requirements

### RUL-001 Sets and matches complete by the table tennis rules
- **Status:** implemented
- **Delivered by:** #131 (item 1), #156 (item 2), #157 (item 4)
- **Acceptance:**
  1. A set is finished when a player has at least 11 points and leads by at least 2: 11-7, 11-9,
     12-10 and 15-13 are finished; 11-10 and 10-8 are not.
  2. A match is best of 3, 5 or 7; it is won by the first player to win 2, 3 or 4 sets.
  3. A score that cannot occur is rejected with a reason: a set that should already have ended
     (12-9, 13-10), negative points, a set added after the match is won, more sets than best-of
     allows.
  4. Points cannot be added to a set that is finished and confirmed; the next set must be opened.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.3, §7.1. 2026-12-15: item 4 implemented via #157, item 2 implemented via #156.

### RUL-002 The current server is computed from the first server and the score
- **Status:** implemented
- **Delivered by:** #132
- **Acceptance:**
  1. Only the first server of the match is stored; the current server is a function of it, the set
     index and the score.
  2. The server changes every 2 points; from 10-10 it changes every point.
  3. The first server alternates each set (set 2 is served first by the player who received first
     in set 1).
  4. After an undo the computed server is the one for the restored score, with nothing else stored.
- **History:** 2026-12-14: imported from Product Spec v0.3 §7.1. 2026-12-15: implemented via #132.

### RUL-003 Undo steps back one point at a time to the start of the match
- **Status:** implemented
- **Delivered by:** `packages/rules/src/scoring.ts`, `packages/rules/src/scoring.test.ts` (#178, #199, #750, #363)
- **Acceptance:**
  1. Undo removes the last point of the current set.
  2. Undo at 0-0 of a set after the first reopens the previous confirmed set at its final score.
     Default: a won match at 0-0 reopens its deciding set at its final score (SCO-008 item 1, `tryReopenDecidingSet`).
  3. Undo at 0-0 of the first set does nothing and says so.
     Default: every refusal has a reason code the caller can branch on: `match_won` (points on the table in a
     won match), `at_start` (nothing to undo: 0-0 of the first set, or a won match with nothing to reopen) and
     `order_unknown` (the order of the points is not known; undo never guesses). `tryUndo` returns it, `undo`
     throws an `UndoRefusedError` carrying it. The point taken back is the last entry of the stored order of the
     open set when that order agrees with the score: a partial order is accepted, but neither player may have more
     entries than the score gives that player, and where the score forces the last point the last entry is that
     point. Otherwise the score decides: the winner of a finished set, the leader at a lead of one from 10-10 on
     (11-10, 12-11, ...), or the only player with points. When neither gives the scorer, the refusal is
     `order_unknown`. The stored last scorer is never read.
  4. Default: the score history the undo needs is held only in the live state of a match in play
     (LIV-001); it is not kept after the match finishes.
- **History:** 2026-12-14: imported from Product Spec v0.3 §7.1. Item 4 settled by default: points
  are not stored as history (AGENTS.md), so the live state carries what undo needs. 2026-12-15: implemented and verified via #178 and #199.
  2026-12-17: #750: the score state keeps who scored each point of the confirmed sets (`setPointHistory`, optional), so undo is exact back to 0-0 of the match; without a history the last point of a finished set is its winner's and anything beyond is refused. (settled by default, 2026-12-17)
  2026-12-17: #750 follow-up: refusals get reason codes (`match_won`, `at_start`, `order_unknown`); the open set's history is checked against its score. (settled by default, 2026-12-17)
  2026-12-17: #363: an order that disagrees with the score counts as missing (the score forces the last point), and a won match at 0-0 reopens its deciding set. (settled by default, 2026-12-17)

### RUL-004 Group fixtures follow the Berger tables
- **Status:** implemented
- **Delivered by:** #111 (even groups), #133 (odd groups)
- **Acceptance:**
  1. Players are numbered 1..n by draw or seed position; an odd group gets a dummy player n+1, and a
     match against the dummy is a bye (not a match).
  2. Group of 4: round 1 is 1-4 and 2-3; round 2 is 4-3 and 1-2; round 3 is 2-4 and 3-1.
  3. Group of 3 (dummy 4): round 1 is 2-3; round 2 is 1-2; round 3 is 3-1.
  4. For every group size from 3 to 6: every pair meets exactly once, nobody plays twice in a round,
     and in an odd group each player has exactly one bye.
  5. The output lists matches round by round, in Berger order within each round.
- **History:** 2026-12-14: imported from `docs/01-rules.md` (Fixtures). 2026-12-15: even group fixtures implemented via #111. Odd group dummy player and bye handling implemented via #133.

### RUL-005 Group sizes are balanced
- **Status:** implemented
- **Delivered by:** #112, #134
- **Acceptance:**
  1. Given a player count and either a target group size (default 4) or a group count, the groups'
     sizes differ by at most one: 14 players with target 4 give 4, 4, 3, 3.
  2. No group has fewer than 3 players unless the whole division has fewer than 3.
  3. A division with fewer than 6 players gets one group; there is no choice and no straight
     bracket. Whether a bracket follows is DIV-005 item 5.
  4. Sizes are recalculated from the current player count each time they are asked for.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.2. 2026-12-15: implemented via #112; items 2-3 refined via #134.
  2026-12-21: item 3's "no groups (straight to a bracket)" option retired per the owner's answer on #1321, 2026-12-20, in favour of DIV-005 item 3 (one group, skips the bracket).
  2026-12-21: item 3 as changed implemented via #1338 (`getSmallDivisionOptions` offers `one_group` only).
  2026-12-24: owner's decision (#1497, epic #1496): item 3 points to the choice of DIV-005 item 5;
  the group sizes do not change, so the status stays implemented.
  2026-12-24: `getSmallDivisionOptions`, which nothing used any more, removed via #1498.

### RUL-006 The group draw fills the places that are not pinned
- **Status:** implemented
- **Delivered by:** #110 (item 1), #135, #1108 (item 5: `drawGroups` with `seeds`, `packages/rules/src/draw.ts`)
- **Acceptance:**
  1. A random draw places every unpinned player; with the same random seed it gives the same result.
  2. Retired: there is no seeded draw.
  3. Pinned players and pinned groups are never moved by a draw; the draw fills only the remaining
     places.
  4. Pre-assigned players (placed on purpose, for example two players in the same group) stay where
     they were placed.
  5. Seeded players given to the draw are placed first, in snake order across the groups; then
     pinned and pre-assigned players stay; the draw fills the rest at random.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.2. Snake order in item 2 settled by
  default as the usual way to spread seeds. 2026-12-14: owner's answer to `context.md` §8 item 13
  (#48, option b): no seeds; pre-assigned and pinned players stay, only the others are shuffled.
  Item 2 retired. 2026-12-15: item 1 implemented via `Rng` interface and Mulberry32 PRNG in #110.
  2026-12-18: item 5 added on the owner's decision on #1104, 2026-12-18: seeds come back for the
  players picked at division start only (DIV-011), using the snake order settled on 2026-12-14;
  item 2 stays retired. `context.md` §8 item 13 is now out of date; the owner updates it.
  2026-12-18: item 5 implemented via #1108; a full group skipped by the snake settled by default, 2026-12-18, #1108.
- **Default:** In item 5 a group whose places are all taken by pinned or pre-assigned players is skipped, and the seed goes to the next group along the snake (settled by default, 2026-12-18, #1108).

### RUL-007 Standings points
- **Status:** implemented
- **Delivered by:** #223; the points settings on the setup screen: #267 (`apps/web/src/features/setup/StandingsPanel.tsx`)
- **Acceptance:**
  1. A win gives 2 points, a played loss 1, a walkover loss 0.
  2. The three values are settings of the tournament; changing them recomputes the standings.
  3. A retirement counts as a played loss for the player who retired.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.3. Item 3 settled by default: a
  retirement is a played match (its sets are kept, RUL-014). 2026-12-15: implemented via #223.

### RUL-008 Group ranking order
- **Status:** implemented
- **Delivered by:** #224; the order of the criteria on the setup screen: #267 (`apps/web/src/features/setup/StandingsPanel.tsx`); items 3 and 5: #1246; the owner's revised order (items 1 and 2): #1259 (`packages/rules/src/standings.ts`, `resolveRankingCriteria`); item 6 by #1650 (`smallTables` of `rankGroup`)
- **Acceptance:**
  1. Players are ranked by win percentage (matches won divided by matches played, counting the
     group's counted matches), then head-to-head, then set difference (sets won minus sets lost), then
     point difference (points won minus points lost), then the admin's decision or a draw.
     Default: a walkover counts as a played match for both players, and as a win for the one who
     got it; a player with no counted match has 0%. Percentages are compared exactly (no rounding).
  2. The order of these criteria is configurable per tournament.
     Default: when the stored order leaves out some criteria, they follow it in the default order of
     item 1, and the setup screen shows that full order. An order stored before 2026-12-19 names
     "matches won", which is read as win percentage; the earlier default list (matches won, set
     difference, point difference, head-to-head) is read as the default of item 1. No data is changed.
  3. Head-to-head between more than two tied players uses only the matches among them (mini-table:
     matches won, a walkover counting as a won match, then set difference, then point difference).
     While the group is being played it uses the matches among them played so far. When the
     mini-table separates some of them, the players still level are compared again on the matches
     among themselves only, until it separates no one more. Players who have not played each other
     are not separated by it.
     Every table is used down to its last step: only players level on wins, sets **and** points go into the next, smaller
     table, which counts only the matches among them and starts again from wins. A difference of one point decides. When a
     table separates nobody, the criteria after head-to-head decide from all the group's matches, then item 4.
  4. A tie the criteria cannot break is returned as a tie, flagged for the admin's decision or a draw;
     the function never breaks it silently.
  5. The same ranking gives the order of every group table (the public Groups tab, TV mode, the
     player's view and the admin preview), where the cut line falls (BRK-002 item 2) and the group
     positions passed to the qualifiers (RUL-009). Players are shown sharing a position only when it
     cannot separate them.
  6. The ranking also returns the small tables (mini-tables) of item 3 that it used, in the order they were used: the
     players, their matches played, won and lost, sets and points among themselves, which of wins, sets or points separated
     each of them, and whether the table separated nobody. Returning them changes no player's place.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.3. Item 3 settled by default (the usual
  mini-table rule). 2026-12-15: item 1 implemented via #224.
  2026-12-19: owner's request and answer (track 26, #1246): matches won stays first; after
  head-to-head, total points won breaks what is still level ("points per each won ball"); the same
  ranking updates the line in the groups (item 5).
  2026-12-19: from the gap analysis of #1246: item 3 repeats head-to-head for the players the
  mini-table leaves level and uses the matches played so far; Default under item 2 (a shorter stored
  order is completed). (settled by default, 2026-12-19)
  2026-12-19: items 1 to 5 of the order above implemented via #1246 (PR #1255).
  2026-12-19: owner's revised order (track 26), supersedes #1248's order: win percentage, then
  head-to-head, then set difference, then point difference; total points won is dropped. Defaults
  under items 1 and 2 (a walkover counts as played, no match is 0%; the stored "matches won" and the
  earlier default list are read in the new order). (settled by default, 2026-12-19)
  2026-12-19: items 1 and 2 of the revised order implemented via #1259.
  2026-12-28: owner's decision (#1650): item 6 added and item 3 says how far each small table goes. The calculation is
  unchanged. Status back to accepted until #1650's build.
  2026-12-28: item 6 implemented via #1650.

### RUL-009 Qualifiers and the cross-group ranking
- **Status:** implemented
- **Delivered by:** #316, #335, #352 (`qualifiers`, `packages/rules/src/qualifiers.ts`, `packages/rules/src/matchResult.ts`); item 4 by #1323 (`RankedGroup.ineligible`, `notEligible`)
- **Acceptance:**
  1. Qualifiers are set either per group (default 2) or as a total for the division.
  2. When groups differ in size or the total does not divide evenly, players who finished in the same
     position are compared on win percentage, then set difference, then point difference, ignoring
     their results against the last-placed player of larger groups.
     Default: for equal groups and a total that divides evenly, where this item sets no order, the same
     comparison gives the seed order, because the bracket's seeds come only from the group results
     (BRK-004); "larger" means larger among the groups that have a player at that position, and
     their last-placed players are left out until the sizes match; a player with no counted match has
     0%; a flagged walkover counts the sets needed and no points, and the unfinished set of a
     retirement counts for the one who led. A tie that remains is reported; until it is settled, the
     tied players' seeds are listed in group-id order and are provisional; for the last spot it is held
     back for the criterion and the decider of RUL-010.
  3. The result names the qualifiers in seed order and any tie for the last spot (RUL-010).
     Default: the tied players are named instead of one being chosen, with the number of open spots.
     A tie inside one group that its own ranking could not break is passed in and reported when it
     starts at or above the last position compared, or crosses the line below which a larger group's
     players are left out; when some but not all of its players qualify it is held back like the
     last-spot tie, and none of them is listed. The result says `settled` (qualifiers and seeds final),
     `seed_ties` (qualifiers final, seeds between level players of different groups, or of one group (RUL-010), are not) or
     `ties_to_settle` (not final: settle the group ties first, run the qualifiers again with the settled
     ranking, then settle the last-spot tie). Seed numbers are final only when `settled`.
  4. A player marked ineligible (a club player, ADM-018) keeps their place in the group ranking but
     takes no qualifying spot: the next eligible player in the same ranking takes it, within the group
     for "per group" and in the cross-group comparison for a total. Ineligible players are left out
     of the tie for the last spot and of its decider (RUL-010). A group with fewer eligible players
     than its spots leaves the rest empty; they are not filled from other groups.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.4.
  2026-12-17: Default under item 2: the same comparison gives the seed order for equal groups and an even total; larger groups lose their last-placed players down to the smallest at that position; no counted match is 0%; an unfinished retirement set counts for its leader; remaining ties reported, the last-spot tie held back for RUL-010. (settled by default, 2026-12-17)
  2026-12-17: Default under item 3: tied players are named with the open spots; group ties are reported when they start at or above the last position compared or cross the left-out line, held back when they decide who qualifies; the result says settled, seed ties or ties to settle; seeds are final only when settled. (settled by default, 2026-12-17)
  2026-12-19: owner's answer (track 26, #1246): qualifiers stay position first (group winners above runners-up); players in the same position and the extra places of a total are compared on win percentage, then set difference, then point difference, as in item 2. Head-to-head does not apply between players of different groups, who have not met. No change to the behaviour.
  2026-12-20: owner's decision on #1323, 2026-12-20 (club players, edge case 42): item 4 added (ineligible players are skipped; empty spots stay empty, settled by default, 2026-12-20, #1323). Status back to accepted until #1323's build.
  2026-12-20: item 4 implemented via #1323; status implemented.
  2026-12-24: wording of `seed_ties` under item 3 follows RUL-010 (#1525, #1533): the level players can be of one group.

### RUL-010 A tie for the last qualifying spot is settled by a decider
- **Status:** implemented
- **Delivered by:** #374 (item 4 and the play-in; `applyTieCriterion`, `playInMatch`, `settlePlayIn`, `packages/rules/src/tieDecider.ts`), #375 (`miniRoundRobinMatches`, `settleMiniRoundRobin`, `packages/rules/src/tieRoundRobin.ts`), #376 (`drawTie`, `packages/rules/src/tieDraw.ts`), #1525 (item 4, seed order inside one group). Item 5 by #1533 (`applyDecidedOrders`, `groupTieSide`, `packages/rules/src/groupTies.ts`; `groupTieOutcome` in `apps/server/src/modules/playoffs/compute.ts`; the group table's order by `recordedOrder`; the admin screen in `apps/web/src/features/playoffs/TieResolution.tsx`). Item 2 for the last spot when level players are all in or all out: #1577; when only some are placed clear: #1597 (`lastSpotOutcome` in `apps/server/src/modules/playoffs/compute.ts`). A finished decider stands (items 2 and 5): #1622 (`settleDecided`, `packages/rules/src/decidedTie.ts`; `standingEntry` in `apps/server/src/modules/playoffs/drawStore.ts`; `noteTieDepartures` in `apps/server/src/modules/playoffs/service.ts`)
- **Acceptance:**
  1. When the criterion in item 4 leaves players tied, the admin chooses the decider: a play-in match
     (2 players), a mini round-robin (3 or more, with Berger fixtures and the group ranking order) or
     a random draw.
  2. A play-in or mini round-robin produces matches to schedule; its result settles the spot.
     Default: only the spots matter. When the players still level after a mini round-robin are all out, the tie is settled;
     when they are all in, they take their spots and a recorded random draw orders their seeds (item 4), with no extra
     matches (settled by default, 2026-12-24).
     Default: when a spot is still open, the players it placed clear within the spots keep them and their seeds, those
     below the level ones are out, and only the players still level go to the next decider, for the spots left (settled by default, 2026-12-24).
     **The result of a finished decider stands.** A player who withdraws or gets a club mark afterwards is taken out of its
     order. Their played matches still count in it, the others keep their order and fill the spots open then, and only
     players still level across the cut play another decider (owner's answer, 2026-12-25).
     Default: what counts is whether every match of the decider had a result when the player left. The walkovers the
     withdrawal itself gives, or a match that ends later, do not finish it. A random draw is finished at once, and its
     whole drawn order counts, so the next one drawn takes a place that becomes free (settled by default, 2026-12-25).
     Default: the result also stands when a player leaves the tie because someone ahead of them in their group withdrew or got
     a club mark and they moved up. When everyone who is left goes through, the order gives their seeds; players still level
     get the recorded draw (item 4) (settled by default, 2026-12-25).
     Default: with several deciders in a row each finished one stands, and a later one orders the players the earlier one left
     level. When more than one finished decider or a decider for exactly these players fits the tie, the one chosen last counts
     (settled by default, 2026-12-25).
     Default: a departure counts only while the decider is in use. When a player leaves while the tie is open again (another
     player had joined it, or a result was corrected), the older decider is not used for the players left: the criterion
     (item 4), then a new decider, settles their tie (settled by default, 2026-12-25).
     Default: when the decider was not finished, a corrected result changes who is level, or a player who was not in it joins
     the tie, the old decider is not used and the new tie gets its own (settled by default, 2026-12-25).
  3. A random draw with the same seed gives the same result.
  4. The division's tie-break criterion is tried first: head-to-head (default), set difference or
     point difference. Head-to-head applies only when the tied players have all played each other; the
     differences are counted as in RUL-009 item 2. Players it does not separate stay tied.
     Default: head-to-head among three or more tied players uses the matches among them (matches won,
     then set and point difference, as the mini-table of RUL-008 item 3); between players of different
     groups it separates nothing, because they have not played each other; the set and point
     differences leave out the last-placed players of larger groups as in RUL-009 item 2; a play-in
     counts a walkover as a result and refuses any other number than two players; with one spot it
     decides who takes it, with none or all it decides only their order. A walkover counts as played for
     head-to-head. Players who are level are never listed in an order; they stay one rank, or tied.
     The mini round-robin numbers the tied players by group, then id (fixtures only), is ranked on its own
     matches alone and, if it ends level again, reports who is still tied with the open spots for the
     admin to choose another decider; the draw puts the players in that fixed order and shuffles them
     with the seed, and the seed and the chosen ids are what is stored. Every decider returns the same
     result, with a status: settled, order open (level players are all in or all out) or still tied.
     Default (seed order): when everyone in a tie qualifies and only the seed order between players of
     different groups is open, and no finished decider already ordered them (item 2), the division's criterion is tried first (it separates nothing here: they are
     already level on sets and points, and head-to-head does not apply because they have not met); what it
     leaves level is ordered by a random draw, with no extra matches. Each such tie gets its own seed, made by the server, and each draw is recorded
     (`drawTie`). The admin's choice of decider stays for the last spot only. The seed is a whole number from
     0 to 2^32 - 1, and a draw never chooses more spots than there are players.
     Seed order inside one group (owner's decision, #1525): in a division of one group with a bracket where every eligible
     player advances (BRK-002 item 4), players of that group whom the group ranking (RUL-008) and then the division's criterion leave
     level are ordered the same way: a random draw, with no extra matches, one seed made by the server for each such tie,
     recorded in `divisions.tie_draw`. Until the admin has it drawn the qualifiers are `seed_draw_pending`, not
     `ties_to_settle`; after it the bracket can be confirmed, in the drawn order. A recorded draw is not made again for the
     same tie. It decides the seeds only: the group table still shows the players level.
     Default: the same holds when the organiser sends a smaller number on and every player of the tie is above the cut, because only their
     seeds are open there too. A tie across the cut goes to the admin's decider (item 5). In a division of several groups a
     tie inside a group is settled first (#353), as item 5 says.
  5. A tie **inside one group** that crosses the cut (some but not all of its players go through) is settled like the
     tie for the last spot, in a division of one group or of several: the group ranking (RUL-008) and the division's
     criterion are tried first (item 4), then the admin chooses the decider for the players still level (items 1 to 3).
     Default: the decider orders the tied players inside their group, and the qualifiers are computed again from that
     order, so the first of them takes the best of the places they shared. That order gives the places that go through and
     the seeds. The players still share their position in the group table, which lists them in the decided order so that
     the cut line falls between them; no standings number changes, and the decider's matches do not count in the group
     (settled by default, 2026-12-24).
     Default: every such tie has its own decider. Ties in different groups can be decided and played at the same time;
     one that waits for its matches does not hold up another (settled by default, 2026-12-24).
     Default: when a mini round-robin separates only some of the players, the ones it separated keep their order. Players
     still level across the cut are a new, smaller tie and the admin chooses again; players level but all below the cut
     need nothing more; players level but all above it are ordered by a recorded random draw. When it separates nobody, the
     admin chooses again for the same tie (settled by default, 2026-12-24).
     Default: in a division of several groups, players of one group who are level and all go through are ordered by a
     recorded random draw, as in a division of one group (item 4): one seed for each tie, no extra matches. The same
     holds for a tie wholly below the cut when RUL-009 item 3 reports it because the comparison between groups needs
     its order (settled by default, 2026-12-24).
     Default: with a total for the division, a tie is above the cut only when all its players go through whatever their
     order, and below it only when none of them can; any other tie is the admin's to decide (settled by default,
     2026-12-24).
     Default: ties inside groups come before the tie for the last spot between groups, which depends on their order. Their
     draws and deciders can be made while other ties are open; the qualifiers are then computed again, which may open a
     new tie. A recorded order stays valid for the same players when only the cut moves (settled by default, 2026-12-24).
     Default: only eligible players are in the tie and in its decider (RUL-009 item 4, BRK-002 item 1). When a club player
     or a withdrawn player was level with them, the criterion is tried again among the eligible players alone (settled by
     default, 2026-12-24). A finished decider comes before that second try: when a player of it withdraws or gets a club
     mark, its result stands as in item 2 (owner's answer, 2026-12-25). The criterion is then tried again only among the players
     the decider left level (settled by default, 2026-12-25). When a corrected result changes who is level, or the
     decider was not finished, the old decider is not used, its matches count for nothing, and the new tie gets its own
     (settled by default, 2026-12-24).
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.4. 2026-12-16: owner's answer to the
  schema questions (#186): the division keeps its criterion, tried first (item 4), and the admin picks
  the decider only for players still tied (item 1). How item 4 counts is settled by default.
  2026-12-17: Default under item 4 (#374): how head-to-head, the differences and a walkover in the play-in count. (settled by default, 2026-12-17)
  2026-12-17: items 1 to 3 implemented via #374, #375 and #376; Default under items 2 and 3: the mini round-robin and the draw as described under item 4. (settled by default, 2026-12-17)
  2026-12-17: Default: when everyone in a tie qualifies and only the seed order between players of different groups is open, the division's criterion is tried first, and what it leaves level is ordered by one random draw that is recorded; no extra matches. The admin's choice of decider stays for the last spot only. (settled by default, 2026-12-17)
  2026-12-17: Default (#353): a tie inside a group is settled first, also one above the last spot, because it decides the seeds; level players of different groups who all qualify are ordered by one recorded draw per tie, made by the server and stored in `divisions.tie_draw` (several draws, each keyed by the finishing position and the exact players and groups of the tie, so a draw is never used for a tie with other players and is never drawn again for the same tie). (settled by default, 2026-12-17)
  2026-12-24: owner's answer (#1525): in a one-group playoff where everyone advances, players the criterion leaves level are
  ordered by a recorded random draw, one seed per tie; the admin's decider stays for the last spot only. Until now
  nothing settled such a tie and the bracket could not be confirmed. A tie wholly above a smaller cut is treated the
  same (settled by default, 2026-12-24, #1525). Status back to accepted until #1525's build.
  2026-12-24: the seed order inside one group implemented via #1525; status implemented.
  2026-12-24: owner asked for the fix (#1533): item 5 added, a tie inside a group that crosses the cut gets the admin's
  decider. Until now nothing settled it and the bracket could not be confirmed. Its Defaults, the draw for level players of
  one group in a division of several groups included, are settled by default, 2026-12-24. Status back to accepted until
  #1533's build.
  2026-12-24: item 5 implemented via #1533; status implemented.
  2026-12-24: fix (#1577): a mini round-robin for the last spot with a clear winner but level losers asked for another
  decider. Default under item 2: level players who are all out or all in leave no spot open. (settled by default, 2026-12-24)
  2026-12-24: fix (#1597): the next decider was among all the tied players, also those already placed clear. Default under
  item 2, as item 4 already reports it: only the players still level go on. (settled by default, 2026-12-24)
  2026-12-25: owner's answer, 2026-12-25 (#1622): the result of a finished decider stands when one of its players withdraws
  or gets a club mark (items 2 and 5). Until now the tie reopened and a clear winner could lose the place. What finished
  means, the draw's order, the seeds, several deciders in a row and the second try of the criterion are Defaults under items
  2, 4 and 5 (settled by default, 2026-12-25). Status back to
  accepted until #1622's build.
  2026-12-25: implemented via #1622; status implemented. Default under item 2: of several deciders that fit the tie the one
  chosen last counts, not always the one for exactly its players, so that an older one, chosen before a club mark was taken
  off, does not replace a newer finished result; and a departure while the decider is out of use does not count for it (settled
  by default, 2026-12-25).

### RUL-011 The playoff bracket is even and keeps group-mates apart
- **Status:** implemented
- **Delivered by:** `packages/rules/src/bracket.ts`, `packages/rules/src/bracketPlacement.ts`, `packages/rules/src/bracketCompare.ts` (AC1 and AC2 by #336, #355; AC3 by #354; AC4 by #378; AC5 by #356 and #745; AC6 by #400)
- **Acceptance:**
  1. Single elimination with a third-place match between the semi-final losers.
  2. Mode **byes** (default): the bracket is the next power of two and the top seeds get the byes.
  3. Mode **play-in**: the lowest-ranked qualifiers play a preliminary round so the main bracket is a
     full power of two.
  4. For a given set of qualifiers, the function returns how many matches each player would play
     under each mode, so the admin can compare before confirming.
     Default: the result gives each player a fewest and a most. Fewest is the matches played after
     losing the first one: 1, or 2 when the first match is a semi-final and there is a third-place
     match (4 or more qualifiers), because the loser then plays it. Most is the matches played by
     winning up to the final; the final
     counts and the third-place match never adds to it. With 10 qualifiers, seeds 1 to 6 play at
     most 3 and seeds 7 to 10 at most 4. Both modes give the same numbers for every number of
     qualifiers; they can differ in the bracket size and in who plays whom.
  5. Cross-group seeding keeps players from the same group apart in round 1 wherever that is possible.
  6. Worked examples are tests: 5 groups top 2 (10 qualifiers, bracket of 16); 3 groups top 2
     (6 qualifiers); 7 groups top 2 with a tie for the last spot.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.4 and `docs/01-rules.md`.
  2026-12-17: Default on item 4: fewest and most matches per player; the third-place match counts only for the fewest. (settled by default, 2026-12-17)
  2026-12-17: all six items delivered; status implemented (#400).

### RUL-012 Matches are dealt into per-table queues: a group plays on one table, playoffs go to the table free soonest
- **Status:** accepted
- **Delivered by:** the earlier rule (one Berger master order of every group dealt across all tables) by `packages/rules/src/masterOrder.ts`, `packages/rules/src/tableAllocation.ts` (#160, #179); the group-per-table rule of 2026-12-18: items 1, 2 and 5 and the first worked example of item 9 as pure functions by #927 (`assignGroupsToTables`, `tableMatchOrder`, `nextQueueMatches` in `packages/rules/src/groupTables.ts`); item 6 and the other two worked examples of item 9 by #928 (`takeWorkForFreeTable`, same file); the server dealing by #929 (`planDeal` in `apps/server/src/modules/tables/deal-plan.ts`, called by `refillTableQueues` in `service.ts`; groups are assigned, dealt to their table, taken or shared, and playoffs dealt to the table free soonest); a table back in service (item 6's last sentence) by #930
- **Acceptance:**
  1. Group stage: every group of a started division is assigned to one in-service table, and all its
     matches are dealt to that table. The assignment spreads the groups so that every table gets
     about the same number of matches (balanced by match count, not by number of groups).
     Default: groups are assigned largest first (most matches; ties by division order, then group
     number), each to the in-service table with the lowest load (ties: the lower table id). A table's
     load is the number of matches still to play that are assigned to it: its groups' matches that
     are not finished plus the other matches in its queue. A group that already has a table keeps
     it; only groups without one are assigned (for example when a later division starts). When every
     group is assigned at once, no table's load exceeds another's by more than the largest group's
     match count.
  2. A table with several groups plays them one after another, never interleaved: every match of its
     first group in Berger order (RUL-004, round by round), then every match of the next group.
     Default: a table plays its groups in the order they were assigned to it; a group moved onto a
     table by the admin (TAB-007) goes behind the groups already there.
  3. A player is never in two matches at once (scheduled at overlapping times or both in play).
  4. Until real durations exist, a match is assumed to take 15 minutes; with durations it uses them.
  5. Each queue holds at most its depth (default 3) of upcoming matches; the rest of a table's groups
     wait behind its queue, not in it. Tables marked out of service get no groups and no matches.
  6. A table that runs out of matches (its queue is empty and its groups have nothing left to deal)
     first takes a whole group that has not started from a busier table, and that group's table
     becomes this one. If no unstarted group is waiting anywhere, it takes ready matches from a group
     already in play at another table, so that group is then played on two tables. It never takes a
     match whose player is busy.
     Default: a group has started once one of its matches is in play or finished (completed, walkover
     or retirement). The whole group taken is one that waits behind another group on its table, taken
     from the table with the highest load (ties: the lower table id), the last group in that table's
     order. Otherwise the group in play with the most matches left to deal is shared (ties: the lower
     table id of its table); the free table takes that group's next matches in Berger order, whether
     still waiting or in the other table's queue (never a called match or one in play), skipping a
     match whose player is in play, called, or will not be free by its slot (item 3), up to its depth;
     from another table's queue it takes a match only while that table keeps at least as many waiting
     matches as the free table has taken (so the two never take the same matches back and forth); a
     queue that loses a match refills. A group shared this way keeps its recorded table; from then on each of
     its remaining matches goes to whichever of the two tables will be free soonest, as item 7 says.
     The same applies to a table that is new or comes back into service.
  7. Playoffs (bracket matches, the third-place match and tie deciders, BRK-003, BRK-004) are not
     dealt by group: each next match goes to the in-service table that will be free soonest, as long
     as both players will be free by then; otherwise it waits for the next table at which they will
     be. Playoff matches are dealt ahead of the group matches still waiting (BRK-004 item 3).
  8. Tables form one pool across divisions: a table freed by a finished group or division takes
     matches from any division (items 6 and 7).
  9. Worked examples are tests:
     - 15 groups (5 of 5 players with 10 matches each, 10 of 4 players with 6 matches each, 110
       matches) on 6 tables, item 1's Default: the tables in id order get 22, 22, 16, 16, 16 and 18
       matches (each table 2 or 3 groups), and each table plays its groups one after another.
     - 3 groups of 4 players on 4 tables: tables 1 to 3 get one group each and table 4 gets none. With
       no unstarted group waiting, table 4 takes ready matches from the group on table 1 (all three
       groups have 6 matches left; the lower table id wins): while table 1 plays 1-4 of round 1,
       table 4 takes 2-3 from table 1's queue, and that group is then played on two tables.
     - A table with two unstarted groups waiting behind its current group gives the later one to a
       table that runs out; the table that runs out never takes the group a table is playing.
- **History:** 2026-12-14: imported from Product Spec v0.3 §8 and `docs/01-rules.md`. 2026-12-15: item 1 implemented via #160.
  2026-12-18: owner's decision, 2026-12-18: in the group stage a whole group plays all its matches on one table; the app assigns groups to tables balanced by match count and the admin can move a group (TAB-007); a table plays its groups one after another; a table that runs out takes an unstarted group from a busier table, otherwise ready matches from a group in play, which is then played on two tables; playoffs keep the table-free-soonest dealing. Replaces the master order of items 1, 2 and 6; items 1, 2, 5 to 9 rewritten; status back to accepted.
  2026-12-18: Defaults under items 1, 2 and 6: largest group first to the table with the lowest load; groups on a table in assignment order; "started" means a match in play or finished; which group or matches a table that runs out takes. (settled by default, 2026-12-18)
  2026-12-18: Default under item 6: a table that runs out takes from another table's queue only while that table keeps at least as many waiting matches as it has taken, found while building the server dealing (#929): otherwise the emptied table runs out in turn and takes them back. (settled by default, 2026-12-18)

### RUL-013 A blocked queue head is swapped for a ready match
- **Status:** accepted
- **Delivered by:** items 1 to 3 as they stood before 2026-12-18 by #225 (`swapBlockedHeads`, `packages/rules/src/blockedHead.ts`); item 4 as an option of `swapBlockedHeads` (`groupTables`) by #928, used by the server's `swapBlockedQueueHeads` from #929
- **Acceptance:**
  1. When the first match in a table's queue has a player who is busy, a ready match (both players
     free) takes its place, and the blocked match moves to the ready match's position: from the same
     table's queue first, otherwise from another table's queue as item 4 allows.
  2. When no ready match exists, the queue is left as it is and reported as blocked.
  3. Default: a player is busy while in a match in play; two heads that start now cannot share a player (a called match wins, otherwise the lower table id), and the other is swapped or reported blocked; a ready match is taken from another in-service table's queue, never another table's head that starts now; blocked tables are handled in table id order; the earliest slot wins (then table id, then position).
     Default: a match the admin has just placed is neither taken nor moved by the swap in that same change.
  4. Default: a swap never breaks RUL-012 item 1 (a group plays on one table). A ready match is looked
     for first in the blocked table's own queue (the earliest position wins). A swap with another
     table's queue is made only when both matches it moves are playoff matches (RUL-012 item 7) or
     matches of a group already played on both of those tables (RUL-012 item 6); otherwise the queue
     is reported blocked (item 2).
- **History:** 2026-12-14: imported from Product Spec v0.3 §8.
  2026-12-17: Default: busy means a match in play; two heads that start now cannot share a player (a called match wins, otherwise the lower table id); another table's head that starts now is never taken; tables are handled in id order; the earliest slot wins. (settled by default, 2026-12-17)
  2026-12-17: Default: a match the admin has just placed is neither taken nor moved by the swap in that same change (settled by default, #343).
  2026-12-18: Default: following the owner's decision, 2026-12-18 (a group plays on one table, RUL-012), the swap looks in the table's own queue first and swaps with another table's queue only for playoff matches or a group already shared by both tables; item 1 changed, item 4 added; status back to accepted. (settled by default, 2026-12-18)

### RUL-014 Walkovers and retirements produce a result
- **Status:** implemented
- **Delivered by:** #176, #177; item 4 (a red card ends the match as a walkover) by #1076 (`walkoverResult` from `closeLiveMatch` in `apps/server/src/modules/scoring/card.ts`)
- **Acceptance:**
  1. A walkover is recorded either as 11-0 for every set needed or as a flagged win without points,
     as configured; the default is a flagged win.
  2. A retirement keeps the sets and points played and awards the match to the opponent.
  3. Default: a flagged walkover counts the sets needed to win (2-0, 3-0 or 4-0) and no points.
  4. A red card (SCO-016 item 3) awards the match to the opponent, recorded like a flagged walkover:
     the sets needed to win and no points. The sets and points played before the red card do not
     count.
- **History:** 2026-12-14: imported from `docs/01-rules.md` (Match format). Item 3 settled by default.
  2026-12-14: owner's answer to `context.md` §8 item 14 (#49, option a): item 3 confirmed for best of
  5 and 7.
  2026-12-18: owner decision on #1076 (a red card ends the match and the opponent wins); item 4 added,
  recorded like a walkover, settled by default (2026-12-18). 2026-12-18: implemented by #1076.
