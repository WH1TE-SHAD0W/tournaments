# Admin: withdrawing a player

For taking a player out of the tournament (REG-007 AC1, DIV-009). Open the players list (**Hráči**) and
press **Odhlásiť hráča** in the player's row. Players cannot withdraw themselves: they ask at the desk.

## The confirmation
The dialog names the player and says what happens. It opens with the cursor on **Zrušiť**, so pressing
Enter or Escape changes nothing.
- **Before the groups are locked:** the player leaves the group and the division.
- **After the groups are locked:** the player stays in the group and the division. Their remaining
  matches are not changed, and no walkover is given yet.
- The player stays in the list with the status **Odhlásený**.
- A withdrawal cannot be undone on this screen.

## Confirm
Press **Odhlásiť hráča**. The notice says **Hráč ... je odhlásený.** and the list is read again.
A withdrawn player is no longer selectable for a bulk move; if you had ticked him, the tick goes.

## Failures
- **Odpoveď servera nedorazila.** The dialog stays open. Press **Odhlásiť hráča** again: the server
  withdraws the player once, even if the first answer was saved.
- **Hráča sa v turnaji nenašiel.** Nothing changed; the list is read again.
- **Hráč nebol odhlásený. Nič sa nezmenilo.** Nothing changed; try again or ask for help.
