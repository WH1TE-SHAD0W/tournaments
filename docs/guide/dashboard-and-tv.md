# The public dashboard and the TV

**What it is for.** Letting up to 250 spectators and players follow the tournament live on their phones, and showing
the tables and standings on the venue's projector. No login. Public screens show full names and results only,
never age or sex.

## The public site
Open `<event-address>/`. The tabs at the top are **Stoly**, **Zápasy**, **Skupiny**, **Play-off** and **Hráč**.

| Tab | What it shows | Page |
|---|---|---|
| **Stoly** | Not built yet (#326): the tab says **Pripravujeme**. The site opens on this tab, so send spectators to **Zápasy** or **Skupiny**. | |
| **Zápasy** | Every match, with filters (now playing, upcoming, finished), a division picker and a name search that ignores accents. Live points. | [public-dashboard.md](public-dashboard.md) |
| **Skupiny** | Each locked group's table and matches, and who goes through (green, **POSTUPUJE**). | [public-dashboard.md](public-dashboard.md) |
| **Play-off** | Each confirmed bracket as a diagram, with the third-place match under the final. | [public-dashboard.md](public-dashboard.md) |
| **Hráč** | The player's own view on the phone that opened their personal link. | [player-page.md](player-page.md) |

## The TV on the projector
1. On the computer connected to the projector, open `<event-address>/tv` in a plain browser.
2. Press F11 for full screen. The screen is made for 1920×1080 and has no buttons: leave it alone for the day.
3. It shows one card per table under **Práve pri stole** (players, points, sets, **VYHLÁSENÝ** when the next match is
   called), and every 2 minutes the group tables (**Tabuľky skupín**) for 20 seconds, then, once playoffs exist, the
   bracket (**Pavúk play-off**) for 20 seconds.

Details: [tv-mode.md](tv-mode.md).

## For the players
Each player gets a personal link when they register. It opens their page: name, division, group place, matches, next
match and table, and a banner **VYHLÁSENÝ** when they are called to a table ([player-page.md](player-page.md)).

## When something goes wrong
- **A tab or the TV shows old data.** The screens follow the live feed. While it is down they ask again every 3 seconds
  by themselves; a reload also helps.
- **BEZ SPOJENIA** in the TV's top right corner: the live connection is down. The TV keeps the last data and tries
  again every 3 seconds; the badge goes by itself when the connection is back.
- **Stoly sa nepodarilo načítať. Skúšame to znova.** on the TV: it keeps trying every 3 seconds. Check the venue
  computer's network.
- **A list says it could not be loaded**, with **Skúsiť znova**: press it. A failed list is never shown as empty.
- **Pavúk zatiaľ nie je** on **Play-off**: no bracket is confirmed yet ([playoffs.md](playoffs.md)).
- **A player lost their personal link.** The phone they registered on keeps it, so the **Hráč** tab there still works.
  The desk cannot show the link again: only its hash is stored, and issuing a new one is not in the spec (REG-003). The
  player can follow everything on the public tabs.
- **A player's link says it is not valid.** Their registration was removed or merged; ask them to come to the desk.

## Not built yet
- The **Stoly** tab (#326).
- On the TV: the finished sets with their times and the running timers (#409), the time-out countdown (#384), the next games of
  each table (#357), two alternating pages for more than 6 tables (#359), the bracket (#439), and the offline badge.
- Highlighting the live match and the finalists' paths on the bracket (#440).
