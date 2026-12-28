# Admin: the groups board

For seeing the groups of one or more divisions (DIV-013), moving and swapping players between the groups of one
division (DIV-007), locking the groups and reading the schedule (DIV-008), and following each group's standings live
while its matches are played (DIV-013 item 4). Open it from **Skupiny**.

## Choose the divisions (Kategórie)
- At the top there is one toggle per division, in the order of the divisions screen. They look and work like the
  table buttons in the settings: a division that is on is orange and pressed, one that is off is outlined.
- The toggles are multi-select: turn on as many divisions as you like. The groups of every division that is on are
  shown one below the other, each under the division's name.
- A division that has not started has no groups yet: its toggle is greyed out and cannot be turned on.
- The first division with groups is on when you open the page. The choice is kept in the address
  (`?divisions=<id>,<id>`), so a reload or a shared link shows the same divisions. The last division that is on stays
  on: the page never shows nothing.
- **Otvoriť skupiny** on a division card of the **Pavúk** section opens the page with that division on.

The toggles list the categories of both pools: the normal ones first, then the SSTZ ones, named **SSTZ · …** (for example
**SSTZ · Muži**). A player moves only between categories of their own pool; to move them to the other one, change their
state on the players page first.

## Where the groups come from
- The groups are drawn when the division starts (**Spustiť kategóriu** on the divisions screen). There is no draw,
  reload, placing or pinning on this page any more: change the groups by dragging players or with the move and swap
  controls below. The page reads its data again by itself.
- A division with fewer than 6 players always plays one group. Unless a bracket is switched on in its rules, it has none: when its
  group matches are done, the group's standings are its final placings (see [playoffs.md](playoffs.md#a-division-of-one-group-with-or-without-a-bracket)).

## Live standings
- Once a division's group matches have started (**Skupinová fáza**), each group card shows the group's table instead
  of the player list: **Por.** (position), **Hráč**, **Z** (matches played), **V** (won), **P** (lost), **Sety** and
  **Body v setoch** (points won and lost in the sets), in the order of the ranking rules (the same table as the public
  Groups tab). The standings points are not shown: they decide no place.
- When three or more players are level, **Vzájomná tabuľka** below the table shows the matches among them that decided,
  with a line saying what separated them, as on the
  [public Groups tab](public-dashboard.md).
- The table follows the results as they come in, within a couple of seconds and without a reload. If the live
  connection drops, the page reads the tables again every 3 seconds until it is back.
- Players the ranking cannot separate share a position.

## Move or swap by tap
1. **Presunúť hráča**: choose the player in **Hráč na presun** and the group in **Cieľová skupina**, then press
   **Presunúť**. The change goes into the preview; nothing is saved yet.
2. **Vymeniť dvoch hráčov**: choose two players from different groups, then press **Vymeniť**. The swap goes into the
   preview too.
3. The button stays off until the choice is one the board accepts. Every control is at least 44 px high.

## Move or swap by drag (desktop and TV)
- Drag a player onto a group card to move the player there. The card lights up only where the move is allowed.
- Drag a player onto another player in another group to swap the two. The other player's row lights up.
- Players cannot be dropped on their own group, on themselves, or into a locked group.
- A drop goes into the preview too.

## The preview and saving (NEULOŽENÉ ZMENY, Náhľad zmien)
- The preview lists every move and swap made since the last save, in the order they were made, for example
  **Peter Novák: Skupina A → Skupina B** or **Výmena: Mária Kováčová ↔ Ivan Kollár**. The board already shows them.
- **Uložiť zmeny** saves the changes in that order, then reads the groups again. **Zrušiť zmeny** drops them all.
- If the sizes of the groups become uneven, the preview says so. The change is still allowed: check the groups before
  you lock them.
- Before saving, the board is read again. If another admin changed the groups meanwhile, nothing is saved: the board
  shows the groups as they are now, and only the changes that still make sense stay in the preview. Look at them, then
  press **Uložiť zmeny** again.
- If a save fails, the changes that were not saved stay in the preview, and the choices you made in the move and swap
  forms stay on the screen. Press **Uložiť zmeny** again to send them.

## Club players warning (Hráči klubu sú viac ako štvrtina skupiny)
- After the draw and until the groups are locked, the board warns when a group's club players (marked on the players
  list, ADM-018) are more than a quarter of the group: a group of 4 or 5 from 2 club players, a group of 8 from 3. This
  is the same check as in the start confirmation, now on the real groups (ADM-019 item 3).
- The warning sits above the group cards, one line per group, for example **Skupina A: 2 hráči klubu**.
- It follows the preview: a move or swap that brings the group under the threshold clears its line before you save.
- It is a warning only. **Začať zápasy v skupinách** still works, and once the groups are locked the warning is gone.
- It is shown to the admin only, never on the public pages or the TV.

## Locked groups
A locked group is shown with **ZAMKNUTÁ** and its players cannot be swapped or moved on this board. A player who has
not played yet can be moved out of a locked group: in the **Presun hráča zo zamknutej skupiny** panel pick the player,
pick the target under **Cieľ presunu**, press **Pokračovať k presunu** and confirm in the dialog. The target is a locked
group of any division (the same one included), a group of a started division whose matches have not begun (the player
joins it as the last one, with no matches yet), or a division that has not started; the player then joins that
division without a group. For a locked group the player's unplayed matches are deleted and new matches are made against
the target group; for a division that has not started the unplayed matches are deleted and the player joins the
division without a group. A player who has played (a walkover win counts) cannot be moved, and neither can a player who
is not active. A group left with fewer than two players is refused. The move is sent at once and is not
part of the preview. If a group is locked while you have the board open, the board shows that the change was not saved
and reads the groups again.

## Start the group matches and read the schedule
- While the division is **Začatá**, **Začať zápasy v skupinách** is shown. Its confirmation is the same as on the divisions
  screen: it counts the groups and the players and names every group with fewer than two players, which gets no match.
- The lock is refused while any group has fewer than two players (DIV-008): **Niektorá skupina má menej ako dvoch
  hráčov, preto sa zápasy v skupinách nedajú začať.** Move players into that group and start once more.
- After the lock the board is read again. **Bergerov rozpis** shows each group's matches by round; pick the group and
  the round, or **Všetky kolá**. An odd group names the player who rests in each round. Each division on the page has
  its own **Bergerov rozpis** and its own **Začať zápasy v skupinách** button.
- Before the lock the schedule says that it is not there yet.

## Messages
- **Zmena je uložená.** The change is saved and the board shows the new groups.
- **Skupiny majú rozdielny počet hráčov. Zmena je uložená.** The change is saved. Uneven group sizes are allowed,
  but check the groups before you lock the groups.
- **Skupiny majú rozdielny počet hráčov. Zmena je povolená, skontrolujte náhľad.** The preview shows uneven sizes;
  the change is allowed, but it is not saved until you press **Uložiť zmeny**.
- **Žreb je hotový. Skupiny sú rozdelené.** The draw is done and the board shows the new groups.
- **Skupiny sa medzitým zmenili. Zobrazujeme aktuálny stav.** Another admin changed the groups; nothing was saved.
- **Od servera neprišla odpoveď.** The answer did not arrive, so the change may or may not be saved. Check the
  board: it is read again when this message shows.
