# Rules and algorithms

> Background and design, imported from the 14 December 2026 hand-over. The testable requirements are in `docs/specs/`: `rules.md` (RUL), `divisions.md` (DIV), `tables.md` (TAB) and `playoffs.md` (BRK). Where this page and a spec differ, the spec decides (ADR 0002).


## Match format
- A set is first to 11, win by 2 (so 12-10 and 15-13 are valid). Best of 3, 5 or 7, set in the tournament setup per stage and per playoff round, with an optional per-division override. Default is best of 3 (RUL-001, DIV-010).
- Serving: the referee picks the first server. The server changes every 2 points and, from 10-10, every point. The first server alternates each set. Only the first server is stored; the current server is computed from the score, so undo restores it automatically (RUL-002).
- Timeout: one per player per match, a full-screen one-minute countdown on the referee's phone and on that table's TV card, cancellable; a used timeout stays used, and the referee can take it back (SCO-009).
- Cards: the referee can give a yellow card (a warning, nothing else changes) or a red card, which ends the match as a walkover for the opponent (SCO-016, RUL-014 AC4). No automatic penalties, other warnings or time limits. No rest time; the only constraint is that nobody is in two matches at once (RUL-012 AC3).
- Walkover: recorded as 11-0 for every set needed or as a flagged win, as configured. The default is a flagged win that counts the sets needed to win (2-0, 3-0 or 4-0) and no points (RUL-014 AC1, AC3). Retirement keeps the sets played and awards the match to the opponent (RUL-014 AC2). After groups lock, a withdrawn player's remaining matches become walkovers (DIV-009).

## Divisions
- Defaults: kids (everyone under 18, any sex), men 18-35, men 36-65, men 65+, and women (18 and over, not split by age). Age is taken as typed, with no cut-off date and no birth date. Every boundary and sex rule is editable (DIV-001).
- All registrants sit in one shared pool. A division takes the players whose age and sex fit it when it starts (DIV-004 item 3); a manual move is kept. The suggested split (DIV-002) is retired (#1317) and its routes removed (#1338).
- The admin can create, rename, split and merge divisions, and move players one by one or in bulk, while that division's groups are not locked (DIV-003 AC1). After the lock, a player who has not played can still be moved (DIV-003 AC2). A division with fewer than 3 players is flagged for merging (DIV-002 AC4).
- Divisions start and finish independently, each moving forward by an explicit admin action. Starting a division (generating its groups) closes registration for it. The pool stays open for the others (DIV-004).
- The system never adds a late registrant to a started division; only the admin places them by hand (REG-006 AC3).

## Groups
- The admin sets a target group size (default 4) or a group count. Groups are balanced, sizes differing by at most one (14 players, target 4: 4, 4, 3, 3). No group under 3 unless the whole division is smaller; a division under 6 players always plays one group (DIV-005 item 3; going straight to a bracket was retired in #1338). Sizes recalculate when players join, leave or move (RUL-005, DIV-005).
- Shuffle: a random draw, re-runnable until the groups lock (RUL-006 AC1, DIV-006 AC1). There are no seeds: no seeded draw and no seed-spreading order (RUL-006 AC2, DIV-006 AC3; owner's answer #48).
- Pre-assigned players: the admin can place players on purpose (for example the two best together) or pin a player or a whole group before the draw. The draw fills only the remaining places, and pre-assigned and pinned players stay where they were placed on every re-draw (RUL-006 AC3, AC4; DIV-006 AC2).
- Manual swap by tap or drag, and move to another group. Uneven sizes warn but are allowed. The preview shows every change and manual changes are audited (DIV-007).

## Fixtures: Berger tables
Players are numbered by draw or seed position and matches are listed round by round with a dummy bye for odd groups (RUL-004 AC1). Group of 4: round 1 is 1-4 and 2-3; round 2 is 4-3 and 1-2; round 3 is 2-4 and 3-1. Group of 3 (dummy 4): round 1: 2-3; round 2: 1-2; round 3: 3-1. Tests cover groups of 3 to 6: every pair meets once, nobody plays twice in a round, byes for odd groups (RUL-004 AC2 to AC4).

## Standings
2 points for a win, 1 for a played loss, 0 for a walkover loss. The three values are tournament settings; changing them recomputes the standings. A retirement counts as a played loss for the player who retired (RUL-007). Ranking: win percentage (matches won ÷ matches played), then head-to-head (a mini-table among the tied players, repeated for those it leaves level), then set difference, then point difference, then the admin's decision or a draw (order configurable; RUL-008). The same ranking orders every group table and decides the cut line and the qualifiers; players share a place only when it cannot separate them. Qualifying places are highlighted with a cut line on the public Groups tab, in TV mode and in the admin preview (BRK-002 AC2).

## Qualification and brackets
- The admin sets how many advance per group (default 2) or a total number of qualifiers (RUL-009 AC1).
- A division of one group has a bracket or not, as the organiser chooses: on, off, or automatic, which is off with fewer than 6 players in the group who are not withdrawn and on from 6 (DIV-005 item 5). It needs at least 4 eligible players (not withdrawn, not club players); with fewer there is none (item 6). Without a bracket the group standings are the final placings (BRK-006 AC4). With one, every eligible player advances unless a smaller number, at least 4, is set; a stored number under 4 counts as everyone (BRK-002 AC4). Two or more groups always have a bracket (DIV-005 item 4). Worked example: one group of 5 switched on sends all 5 to a bracket of 8 places with 3 byes, so there are semi-finals and a third-place match.
- When groups differ in size or numbers do not divide evenly, compare players who finished in the same position on win percentage, set difference and point difference, ignoring results against the last-placed player in larger groups (RUL-009 AC2).
- A club player (ADM-018) is ranked in the group like anyone and keeps their place, but takes no qualifying spot: the next eligible player in the same ranking takes it, and the club player is left out of every tie for a place and its decider. A group with fewer eligible players than spots leaves the rest empty; they are not filled from other groups (RUL-009 AC4). Worked example: in a group of three where the club player A1 wins both matches and one goes through per group, A2 qualifies in first position.
- A tie for the last spot is first tried on the division's tie-break criterion: head-to-head (default), set difference or point difference (RUL-010 AC4). If players are still tied, the admin chooses a decider: a play-in match (2 players), a mini round-robin (3 or more) or a random draw (RUL-010 AC1). The bracket cannot be confirmed until the tie is decided (BRK-003 AC2).
- When everyone in a tie qualifies and only the seed order between players of different groups is open, the criterion is tried first and each such tie that is still level is settled by its own recorded random draw. No extra matches are played (RUL-010, Default).
- Single elimination with a third-place match between the semi-final losers (RUL-011 AC1). Two modes: byes for top seeds (default) or a preliminary play-in round between the lowest qualifiers so the main bracket is a full power of two (RUL-011 AC2, AC3). Show each player's match count under both options before confirming (RUL-011 AC4; BRK-004 AC1).
- Bracket seeds come only from the group results. There are no seed swaps (BRK-004 AC2; owner's answer #48). Cross-group seeding keeps players from the same group apart in round 1 where possible (RUL-011 AC5).
- Worked examples to turn into tests: 5 groups top 2 (10 qualifiers, bracket of 16); 3 groups top 2 (6 qualifiers); 7 groups top 2 with a tie for the last spot (RUL-011 AC6).

## Per-table queues
- No shared queue: each table has its own queue, filled to its depth (default 3; a tournament setting from 1 to 10) (TAB-002, TAB-003 AC1, RUL-012 AC5).
- A whole group plays all its matches on one table. When a division starts, each group gets an in-service table, largest group first, to the table with the fewest matches still to play; the table is stored on the group (RUL-012 AC1, TAB-007 AC1). A table with several groups plays them one after another, each in Berger order, round by round (RUL-012 AC2). Assume 15 minutes per match until real durations exist (RUL-012 AC4).
- A table that runs out first takes a whole group that has not started from a busier table; if none is waiting, it shares a group in play, which is then played on two tables (RUL-012 AC6). Tables are one shared pool across all divisions (RUL-012 AC8, TAB-002 AC3).
- Playoff matches are not dealt by group: each goes to the table that will be free soonest, as long as both players will be free by then (RUL-012 AC7).
- If the first match in a queue is blocked by a busy player, swap in a ready match from its own queue, or from another table only when both matches are playoff matches or both belong to groups played on both tables (RUL-013).
- Admin can move matches between queues, reorder, swap, mark a table out of service, or switch to tap-to-confirm (TAB-004, TAB-001, TAB-003 AC4). Every queue change writes an audit entry and sends an event (TAB-004 AC3).
- No-show: when a match is called, a no-show timer starts. The default is 10 minutes, set in the tournament from 1 to 60 minutes. When it runs out with the match not started, the referee is prompted straight to a walkover (SCO-011; owner's answer #43). The timer counts from the match's last change, so moving a called match restarts it; no call time is stored.
