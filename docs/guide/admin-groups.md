# Admin: the groups board

For moving and swapping players between the groups of one division (DIV-007), and for locking the groups and reading
the schedule (DIV-008). Open it from **Skupiny**, then pick the division in the **Kategória** list.

## Move or swap by tap
1. **Presunúť hráča**: choose the player in **Hráč na presun** and the group in **Cieľová skupina**, then press **Presunúť**.
2. **Vymeniť dvoch hráčov**: choose two players from different groups, then press **Vymeniť**.
3. The button stays off until the choice is one the board accepts. Every control is at least 44 px high.

## Move or swap by drag (desktop and TV)
- Drag a player onto a group card to move the player there. The card lights up only where the move is allowed.
- Drag a player onto another player in another group to swap the two. The other player's row lights up.
- Players cannot be dropped on their own group, on themselves, or into a locked group.

## Locked groups
A locked group is shown with **ZAMKNUTÁ** and cannot be changed on this board. If a group is locked while you
have the board open, the board shows that the change was not saved and reads the groups again.

## Lock the groups and read the schedule
- While the division is **Začatá**, **Zamknúť skupiny** is shown. Its confirmation is the same as on the divisions
  screen: it counts the groups and the players and names every group with fewer than two players, which gets no match.
- After the lock the board is read again. **Bergerov rozpis** shows each group's matches by round; pick the group and
  the round, or **Všetky kolá**. An odd group names the player who rests in each round.
- Before the lock the schedule says that it is not there yet.

## Messages
- **Zmena je uložená.** The change is saved and the board shows the new groups.
- **Skupiny majú rozdielny počet hráčov. Zmena je uložená.** The change is saved. Uneven group sizes are allowed,
  but check the groups before you lock the groups.
- **Od servera neprišla odpoveď.** The answer did not arrive, so the change may or may not be saved. Check the
  board: it is read again when this message shows.
