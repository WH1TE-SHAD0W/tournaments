# Tables and the control room

**What it is for.** Keeping every table busy on the day. Each table has a queue of matches. A group plays all its
matches on one table; the app deals the groups to the tables, fills each queue, calls the players of the next match
and moves the queue on when a match ends. The admin watches all of it on one board and steps in when needed.

The tables themselves are set up on **Nastavenie** ([admin-tables.md](admin-tables.md)). The board is the console
section **Živá réžia** (`/admin/t/<id>/control`).

## What happens by itself
- When a division's groups are locked, each group gets a table and its matches go into that table's queue.
- The first match of a free table's queue is called: its players see **VYHLÁSENÝ** on their player page and on the
  TV, and the referees see **VYVOLANÝ** on their list.
- When a match ends, the queue moves up and the next match is called. A table whose groups are done takes a group
  that has not started from a busier table.

## Tasks on the board
| Task | How |
|---|---|
| See what every table is doing | Read the cards: **NAŽIVO**, **NASLEDUJE**, **VOĽNÝ**, **MIMO PREVÁDZKY**. |
| Deal with a referee's issue flag | **Hlásenia rozhodcov** on the board; press **Vyriešiť** once it is dealt with. |
| A table breaks | **Mimo prevádzky** under its card, then confirm. Its groups and matches go to other tables. **Vrátiť do prevádzky** brings it back. |
| Move a match to another table, reorder, swap two | **Rad zápasov** and **Výmena zápasov**. |
| Move a whole group that has not started | The **Skupiny** panel: pick the new table in the group's row. |

Every step, label and refusal: [admin-control-room.md](admin-control-room.md).

## What the screen shows
At the top, how many matches are in play and how many wait. Below, one card per table with its groups, the live
match and its score point by point, or the next match. Then the issue flags, the groups per table, and the whole
queue table by table.

## When something goes wrong
- **Živé spojenie je prerušené. Stoly sa načítavajú každé 3 sekundy.** The live connection is down; the board still
  refreshes every 3 seconds. Nothing to do unless it stays that way; then check the network.
- **Stoly sa nepodarilo načítať.** Press **Skúsiť znova**. The board is never shown empty by mistake.
- **A change is refused** (a player would play two matches at once, the match is already being played, the table is out
  of service, or the queue changed meanwhile): the reason is shown above the list; the board is read again, so check it
  and try again.
- **A referee's phone dies mid-match.** Another referee takes the match over from their own phone with **Prevziať
  zápas** ([referee-scoring.md](referee-scoring.md)). The admin cannot take it over from the board yet (#403).
- **A score is wrong.** The referee corrects a finished match with **Opraviť skóre** while its stage is open. The admin
  sets any result with **Upraviť výsledok** in a group's schedule or in the playoffs' **Zápasy pavúka**
  ([admin-console.md](admin-console.md)).

## Not built yet
- Tap-to-confirm for the automatic refills and swaps (#395).
- The admin takeover from the board (#403).
- The console section **Hlásenia** (`/admin/t/<id>/issues`) is a placeholder; use the flags on the board.
