# The public dashboard and the TV

**What it is for.** Letting up to 250 spectators and players follow the tournament live on their phones, and showing
the tables and standings on the venue's projector. No login. Public screens show names and results only (the full name, or the nickname of a player who hides it),
never age or sex.

## The public site
Open the tournament from the list on `<event-address>/turnaje` (**Turnaje** in the header of the start page); its address
is `/t/<id>/…`. The tabs at the top are **Stoly**, **Zápasy**, **Skupiny**, **Play-off** and **Hráč**, and **Víťazi** once a division is completed (DSH-017). The other links in the headers are in
[public-dashboard.md](public-dashboard.md).

| Tab | What it shows | Page |
|---|---|---|
| **Stoly** | One card per table: free, in play with the live score, or out of service. The site opens on this tab. | [public-dashboard.md](public-dashboard.md) |
| **Zápasy** | Every match, with filters (now playing, upcoming, finished), a division picker and a name search that ignores accents. Live points. | [public-dashboard.md](public-dashboard.md) |
| **Skupiny** | Each locked group's table and matches, and who goes through (green, **POSTUPUJE**). | [public-dashboard.md](public-dashboard.md) |
| **Play-off** | Each confirmed bracket as a tournament sheet: a box per player, numbered draw positions, the final placings and the third-place match under the final. | [public-dashboard.md](public-dashboard.md) |
| **Hráč** | The player's own view on the phone that opened their personal link. | [player-page.md](player-page.md) |

## The TV on the projector
1. On the computer connected to the projector, open the tournament's TV address, `/t/<id>/tv`, in a plain browser. A signed-in
   organiser can use **TV režim** in the console (ADM-020).
2. Press **Na celú obrazovku** at the bottom right, or F11, for full screen. The screen is made for 1920×1080 and runs by
   itself all day. To pause it, open a page or leave one out, move the mouse: the controls appear at the bottom (DSH-007).
3. It shows one card per table under **Práve pri stole** (players, points, sets, the referee once the match has started, **VYHLÁSENÝ** when the
   next match is called, each finished set with its time, the running set and match time, **ODDYCHOVÝ ČAS** with a one-minute countdown during a time-out), and every 2 minutes the group tables (**Tabuľky skupín**) of the divisions still in their groups for 20 seconds a page, then, once playoffs exist, the
   bracket (**Pavúk play-off**) for 40 seconds, then the sponsors (**Partneri turnaja**), when there are any, for 20 seconds, and the support page (**Podpor nás**), while
   support is on, for 20 seconds.

If the projector shows the TV too dark or too small, move the mouse and press **Režim pre projektor** at the top right.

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
  At the desk, **Odkaz a QR** in the players list shows the link again ([how](admin-players.md#show-a-players-link-odkaz-a-qr)).
- **A player's link says it is not valid.** The desk replaced it with a new one, or their registration was removed or
  merged; ask them to come to the desk.

## Not built yet
- Highlighting the live match and the finalists' paths on the bracket (#440).
