# Admin: deleting a player's data

For a player (or a parent) who asks for their data to be deleted (PRV-004). Withdrawing a player
(`admin-withdraw-player.md`) is something else: it keeps the record.

The server action exists (`POST /api/admin/players/:id/delete`, admin only); the button and its
confirmation on the players screen arrive with #397. The confirmation names the player and sends the
version of the record it showed.

## What happens
- **A player with no group place, no match and no final placing** is deleted: the record, with its
  personal link, is gone.
- **A player with results** keeps a record under the name **Anonymný hráč**, with no age, sex, phone or
  e-mail. Their matches, group standings, bracket and exports stay as they were and show **Anonymný
  hráč**, so the other players' results do not change. Their personal link stops working.
- Every audit entry that held their data is anonymised: an entry about them keeps who acted, what and
  when, but not their data; an entry about several players loses only their part.
- One audit entry `player.delete` records the deletion, without any name or contact.
- Public screens and the TV refresh by themselves.

## Refusals
- **Not found:** the player is unknown or already deleted. Nothing changes.
- **Stale version:** the record changed after the screen read it (for example an edit by the other
  admin). Read the list again and confirm once more.

## Not covered here
- A name typed by a referee (the referee's own name on a match or an issue flag) is not linked to any
  player and is not changed.
- Backups taken afterwards (PRV-004 item 2) are #396.
- A deletion cannot be undone.
