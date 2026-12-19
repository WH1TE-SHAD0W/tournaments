# Admin: the groups board

For drawing the groups, placing and pinning players before the draw (DIV-006), moving and swapping players between
the groups of one division (DIV-007), and for locking the groups and reading the schedule (DIV-008). Open it from
**Skupiny**, then pick the division in the **Kategória** list. **Otvoriť skupiny** on a division card of the **Pavúk** section opens the board on that division (`?division=<division>`).

## Small divisions (under 6 players)
- When a division has fewer than 6 active players, the board shows **Malá kategória** with two choices:
  **Jedna skupina** (one group with every player) or **Rovno do pavúka** (straight to the bracket).
- The chosen one is shown as pressed and saved at once. Both can be chosen. **Rovno do pavúka** plays no groups: after the start the seed order is drawn in the bracket (see [playoffs.md](playoffs.md#straight-to-the-bracket)).
- From 6 players on the choice is no longer offered, and the server refuses it once the groups are locked.
- A draw with **Jedna skupina** puts every player into one group. If the saved choice is **Rovno do pavúka**, no groups
  are drawn (the group draw says so); start the division and go on in the bracket. The start needs 2 to 5 active players.
- If saving fails, the board keeps the choice that was saved before and shows the reason.
- A player placed by hand before the choice is saved is not lost: the draw with **Jedna skupina** puts every player into the one group, and no second group is left behind.

## Draw the groups
- **Automaticky rozdeliť do skupín** runs the random draw. Run it again as often as you need until the groups are
  locked; each run places every player who is not pinned or placed.
- The draw waits while there are unsaved moves or swaps: save them with **Uložiť zmeny** or drop them with
  **Zrušiť zmeny** first.
- If the draw leaves uneven group sizes, the board says so; the draw is still done.

## Place and pin players before the draw
- **Priradiť hráča do skupiny** (VOPRED PRIRADENÍ HRÁČI): choose a player and a group, then press **Priradiť**. The
  player is placed in that group now and stays there on every later draw. Before the first draw there are no groups
  yet, so the list offers the groups the draw would make (Skupina A, Skupina B, ...).
- **Pripnúť** on a player keeps that player in place on every draw; **Odopnúť** releases it.
- **Pripnúť skupinu** on a group keeps its members. The draw fills a pinned group to its normal size with other
  players; a pinned group is not closed to new players.
- Placing and pinning are saved at once, one at a time.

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

## Locked groups
A locked group is shown with **ZAMKNUTÁ** and its players cannot be swapped or moved on this board. A player who has
not played yet can be moved out of a locked group: in the **Presun hráča zo zamknutej skupiny** panel pick the player,
pick the target under **Cieľ presunu**, press **Pokračovať k presunu** and confirm in the dialog. The target is a locked
group of any division (the same one included), or a division whose groups are not locked; the player then joins that
division without a group. For a locked group the player's unplayed matches are deleted and new matches are made against
the target group; for a division without a locked group the unplayed matches are deleted and the player joins the
division without a group. A player who has played (a walkover win counts) cannot be moved, and neither can a player who
is not active. A group left with fewer than two players is refused. The move is sent at once and is not
part of the preview. If a group is locked while you have the board open, the board shows that the change was not saved
and reads the groups again.

## Start the group matches and read the schedule
- While the division is **Začatá**, **Začať zápasy v skupinách** is shown. Its confirmation is the same as on the divisions
  screen: it counts the groups and the players and names every group with fewer than two players, which gets no match.
- The lock is refused while any group has fewer than two players (DIV-008): **Niektorá skupina má menej ako dvoch
  hráčov, preto sa zápasy v skupinách nedajú začať.** Move players into that group, or draw again, and start once more.
- After the lock the board is read again. **Bergerov rozpis** shows each group's matches by round; pick the group and
  the round, or **Všetky kolá**. An odd group names the player who rests in each round.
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
