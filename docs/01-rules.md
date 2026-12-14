# Rules and algorithms

> Background and design, imported from the 14 December 2026 hand-over. The testable requirements are in `docs/specs/`: `rules.md` (RUL), `divisions.md` (DIV), `tables.md` (TAB) and `playoffs.md` (BRK). Where this page and a spec differ, the spec decides (ADR 0002).


## Match format
- A set is first to 11, win by 2 (so 12-10 and 15-13 are valid). Best of 3, 5 or 7, set in the tournament setup per stage and per playoff round, with an optional per-division override. Default is best of 3.
- Serving: the referee picks the first server. The server changes every 2 points and, from 10-10, every point. The first server alternates each set. Only the first server is stored; the current server is computed from the score, so undo restores it automatically.
- Timeout: a full-screen one-minute countdown on the referee's phone and on that table's TV card, cancellable. It exists only in the live state.
- No cards, warnings or time limits. No rest time; the only constraint is that nobody is in two matches at once.
- Walkover: recorded as 11-0 per set or as a flagged win (configurable, default flagged 2-0). Retirement keeps the sets played and awards the match to the opponent. After groups lock, a withdrawn player's remaining matches become walkovers.

## Divisions
- Defaults: kids, men 18-35, men 36-65, men 65+, women. Age is taken as typed, with no cut-off date or birth date. Every boundary is editable.
- All registrants sit in one shared pool. The app suggests a split from the age and sex rules and the numbers in each; the admin accepts or edits it. The admin can create, rename, split, merge divisions and move players one by one or in bulk until that division's groups are locked. Auto-assignment never overwrites a manual move. A division with too few players is flagged for merging.
- Divisions start and finish independently. Starting a division (generating its groups) closes registration for it. The pool stays open for the others.
- The system never adds a late registrant to a started division; only the admin places them by hand. After groups lock, a player who has not played can still be moved.
- Open question: is "kids" everyone under 18, and are women split by age?

## Groups
- The admin sets a target group size (default 4) or a group count. Groups are balanced, sizes differing by at most one (14 players, target 4: 4, 4, 3, 3). No group under 3 unless the whole division is smaller; a division under 6 players can be a single group or go straight to a bracket. Sizes recalculate when players join, leave or move.
- Shuffle: random draw (or seeded draw spreading seeds across groups), re-runnable until groups lock. Pre-assigned players: the admin can place players on purpose (for example the two best together) or pin a player or a whole group. The shuffle fills the rest and pinned players never move on re-shuffle.
- Manual swap by tap or drag, and move to another group. Uneven sizes warn but are allowed. The preview shows every change and manual changes are audited.

## Fixtures: Berger tables
Players are numbered by draw or seed position and matches are listed round by round with a dummy bye for odd groups. Group of 4: round 1 is 1-4 and 2-3; round 2 is 4-3 and 1-2; round 3 is 2-4 and 3-1. Group of 3 (dummy 4): round 1: 2-3; round 2: 1-2; round 3: 3-1. Tests cover groups of 3 to 6: every pair meets once, nobody plays twice in a round, byes for odd groups.

## Standings
2 points for a win, 1 for a played loss, 0 for a walkover loss (configurable). Ranking: matches won, set difference, point difference, head-to-head, then admin decision or coin draw (order configurable). Qualifying places are highlighted with a cut line on the public Groups tab, in TV mode and in the admin preview.

## Qualification and brackets
- The admin sets how many advance per group (default 2) or a total number of qualifiers.
- When groups differ in size or numbers do not divide evenly, compare players who finished in the same position on win percentage, set difference and point difference, ignoring results against the last-placed player in larger groups.
- A tie for the last spot is settled by a play-in match (2 players), a mini round-robin (3 or more) or a random draw; the admin chooses.
- Single elimination with a third-place match. Two modes: byes for top seeds (default) or a preliminary play-in round between the lowest qualifiers so the main bracket is a full power of two. Show each player's match count under both options before confirming. Cross-group seeding keeps players from the same group apart in round 1 where possible.
- Worked examples to turn into tests: 5 groups top 2 (10 qualifiers, bracket of 16); 3 groups top 2 (6 qualifiers); 7 groups top 2 with a tie for the last spot.

## Per-table queues
- No shared queue: each table has its own (default depth 3). The master order is Berger order: round 1 of every group first, then round 2, and so on, in Berger order inside each round. The scheduler deals it into table queues, giving each match to the table that will be free soonest, as long as both players will be free by then. Assume 15 minutes per match until real durations exist.
- Tables are one shared pool across all divisions; a table freed by a finished group or division takes matches from any division.
- If the first match in a queue is blocked by a busy player, swap in a ready match from another queue. Admin can move matches between queues, reorder, swap, mark a table out of service, or switch to tap-to-confirm. Every queue change is an event.
- A no-show timer (default 5 minutes) prompts the referee to record a walkover. Open question: re-queue behind the next match, or straight to a walkover?
