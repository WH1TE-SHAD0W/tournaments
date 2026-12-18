# Privacy and deleting a player

**What it is for.** Handling the players' data the way the registration form promises (GDPR; some players are minors).
This page says what the app already does by itself, what the admin does on request, and what is not built yet.

## What the app does by itself
- **Public screens show names and results only.** The public site, the TV and the player page never show age or sex;
  sex is visible to the admins only, and phone and e-mail only when an admin edits a player.
- **The registration form explains the data use**: why each field is asked, that names and results stay in the
  tournament history, and how to ask for deletion ([player-registration.md](player-registration.md)). Under 16, a parent
  or guardian ticks the consent box.
- **Secrets are stored as hashes only**: the personal-link tokens, the registration key and the referee PIN. The admin
  screens cannot show them again, and the audit log never holds them.
- **Exports and diplomas** hold names and results only ([exports-and-diplomas.md](exports-and-diplomas.md)).

## Deleting a player on request
For a player (or a parent) who asks for their data to be deleted.
1. Open **Hráči** and find the player.
2. Press **Vymazať** in their row. The dialog names the player and says the deletion cannot be undone.
3. Press **Vymazať údaje**.
   - A player with no results is removed completely.
   - A player with results is kept as **Anonymný hráč**, without age, sex, phone or e-mail, so the other players'
     results do not change. Their personal link stops working.
   - Every audit entry about them is anonymised, and one entry records the deletion without their name.
   - A name a referee typed on a match or an issue flag is the referee's own, not linked to any player, and stays.

Refusals and the details: [admin-delete-player.md](admin-delete-player.md).

Withdrawing a player is different: it keeps their record ([admin-withdraw-player.md](admin-withdraw-player.md)).

## When something goes wrong
- **The dialog says it is not certain whether the data was deleted** (no connection): press **Vymazať údaje** again. The
  server carries it out once.
- **The record changed meanwhile** (the other admin edited it): the list is read again; check the player and confirm once
  more.
- **"Not found"**: the player was already deleted. Nothing to do.
- **A deletion cannot be undone.** Check the name in the dialog before you confirm.

## Not built yet
- Removing age, sex, phone and e-mail of every player after the event (PRV-003: #438 on the server, #443 for the action).
- Proving that backups taken after a deletion hold no trace of the player (PRV-004 item 2: #396). Backups themselves are
  not built yet either ([platform-operations.md](platform-operations.md)).
