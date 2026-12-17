# Admin: withdrawing a player

For taking a player out of the tournament (REG-007 AC1, DIV-009). Open the players list (**Hráči**) and
press **Odhlásiť hráča** in the player's row. Players cannot withdraw themselves: they ask at the desk.

## The confirmation
The dialog names the player and says what happens. It opens with the cursor on **Zrušiť**, so Enter or
Escape changes nothing.
- **Before the groups are locked:** the player leaves the group and the division.
- **After the groups are locked:** the player stays in the group and the division. His unplayed matches
  become walkovers to the opponents (no points); they count as losses, so he keeps a qualifying place
  only if the standings still give it to him (owner's decision, #292). Played matches stand.
- A match being played is left alone: the referee finishes it. A playoff match whose opponent is not
  known yet is left alone too.
- The player stays in the list with the status **Odhlásený**. A withdrawal cannot be undone here.

## Confirm
Press **Odhlásiť hráča**. The notice says **Hráč ... je odhlásený.**, names how many matches became
walkovers and whether a match is still being played, and the list is read again. A withdrawn player is
no longer selectable for a bulk move.

## Failures
After every failure the list is read again, and the dialog stays open.
- **Nie je isté, či sa hráč odhlásil.** The answer did not arrive or was not complete. Press
  **Odhlásiť hráča** again: the server withdraws the player once, even if the first attempt was saved.
- **Hráč sa v turnaji nenašiel.** The dialog closes; the list shows who is still in the tournament.
- **Hráč nebol odhlásený. Nič sa nezmenilo.** Refused, or busy (a lock was taken): nothing changed.
  Press **Odhlásiť hráča** again.
