# Admin: deleting a player's data

For a player (or a parent) who asks for their data to be deleted (PRV-004). Withdrawing a player
(`admin-withdraw-player.md`) is something else: it keeps the record.

On the players screen (**Hráči**), every row has **Vymazať**. It opens a confirmation that names the
player (**Vymazať údaje hráča …?**), says what is removed and that the deletion cannot be undone. The
focus starts on **Zrušiť**; **Zrušiť** or Escape closes it without a change. **Vymazať údaje** sends the
deletion with the version of the record the list showed. Afterwards the list is read again and a
notice says whether the record was removed or kept as **Anonymný hráč**.

If the answer is lost (no network), the dialog stays open and says it is not certain whether the data
was deleted; sending it again is safe, the server carries it out once.

## What happens
- **A player with no group place, no match and no final placing** is deleted: the record, with its
  personal link, is gone.
- **A player with results** keeps a record under the name **Anonymný hráč**, with no age, sex, phone or
  e-mail. Their matches, group standings, bracket and exports stay as they were and show **Anonymný
  hráč**, so the other players' results do not change. Their personal link stops working.
- Every audit entry that held their data is anonymised: an entry about them keeps who acted, what and
  when, but not their data; an entry about several players loses only their part.
- What the SSTZ register said about them is removed, and so are the stored searches of their name (DET-009).
- One audit entry `player.delete` records the deletion, without any name or contact.
- Public screens and the TV refresh by themselves.

## Refusals
- **Not found:** the player is unknown or already deleted. Nothing changes; the dialog closes and
  the list is read again.
- **Stale version:** the record changed after the screen read it (for example an edit by the other
  admin). The dialog stays open, the list is read again, and the next **Vymazať údaje** sends the new
  version: check the player and confirm once more.
- An anonymised record still shows **Vymazať**; deleting it again answers "not found".

## Not covered here
- A name typed by a referee (the referee's own name on a match or an issue flag) is not linked to any
  player and is not changed.
- Backups taken afterwards (PRV-004 item 2) are #396.
- A deletion cannot be undone.
