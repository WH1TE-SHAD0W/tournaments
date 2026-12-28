# Privacy and deleting a player

**What it is for.** Handling the players' data the way the registration form promises (GDPR; some players are minors).
This page says what the app already does by itself, what the admin does on request, and what is not built yet.

## What the app does by itself
- **Public screens show names and results only.** The public site, the TV and the player page never show age or sex;
  sex is visible to the admins only, and phone and e-mail only when an admin edits a player.
- **The registration form explains the data use**: why each field is asked, that names and results stay in the
  tournament history, and how to ask for deletion ([player-registration.md](player-registration.md)). Under 16, a parent
  or guardian ticks the consent box.
- **The SSTZ register.** While the tournament's check is on (it is by default), the form also says that the name is
  looked up in the public register of the Slovak Table Tennis Association (SSTZ), to find registered players
  (DET-009). The public answer behind it is only a yes or no; nothing found in the register is public.
  New and renamed players are looked up in the background, one search at a time with a pause of 6 to 12 seconds; only a word of
  the name or the full name is sent, never the age, sex or contact. What was found goes with the player when they are deleted,
  and all of it with the event data.
- **Secrets are stored as hashes.** Two of them also have an encrypted copy, whose key is only in the server's `.env`, so
  the console can show them again (PRV-005 item 1): the referee PIN, on **Zobraziť aktuálny PIN**
  ([admin-tournament.md](admin-tournament.md)), and a player's personal link, on **Odkaz a QR**
  ([admin-players.md](admin-players.md#show-a-players-link-odkaz-a-qr)). A copy of the database alone reveals neither.
  Registration has no key: its QR code is the tournament's plain address, and only the open window lets anyone register.
  The audit log never holds any of them.
- **The log of `cloudflared`**, the tunnel to the internet, can hold the token of a personal link or of an admin's emailed
  link (PRV-005 item 6): it notes the full address of a request that failed or was cancelled. The output of a failed
  deploy repeats its last lines. Both are private: never paste them anywhere. After the first event the app's repeated
  reads will send the token outside the address (item 7); opening a link still has it in the address, so the log stays
  private.
- **The database's own log** names the error when it refuses a row, but not the row's values (PRV-005 item 5).
  Two rare errors can still show a value, so that log is private: never paste its lines anywhere. A cluster that was
  already running gets this only with [cluster.md, 5.6](../runbooks/cluster.md).
- **Old technical rows go by themselves** (PRV-003 item 4), also when nobody uses the app. While a server runs, each goes
  within 10 minutes of its time: the stored answers of earlier requests after 48 hours, the counters that limit repeated
  tries (some hold an IP address) after 24 hours, the answers of the SSTZ register after 7 days (`SSTZ_CACHE_DAYS`), and
  sign-in sessions (an organiser's IP address and browser) and verification codes once they have expired. Backups taken before that still hold them until those backups are deleted.
  A run that fails writes `expired row clean-up failed` (for stored answers `idempotency prune failed`) with a code to
  the server's log and is tried again 10 minutes later.
- **Exports and diplomas** hold names and results only ([exports-and-diplomas.md](exports-and-diplomas.md)).

## Deleting a player on request
For a player (or a parent) who asks for their data to be deleted.
1. Open **Hráči** and find the player.
2. Press **Vymazať** in their row. The dialog names the player and says the deletion cannot be undone.
3. Press **Vymazať údaje**.
   - A player with no results is removed completely.
   - A player with results is kept as **Anonymný hráč**, without age, sex, phone, e-mail or arrival time, so the other players'
     results do not change. Their personal link stops working.
   - Every audit entry about them is anonymised, and one entry records the deletion without their name.
   - A name a referee typed on a match or an issue flag is the referee's own, not linked to any player, and stays.

Refusals and the details: [admin-delete-player.md](admin-delete-player.md).

## Removing age, sex, phone and e-mail after the event
PRV-003: once the event is over, nobody needs these four fields any more. Names and results stay in the tournament
history until a player asks for deletion (above).
- **When:** only once the tournament is **Completed** (or archived) and every one of its divisions is completed.
- **What it removes, for every player of that tournament:** age, sex, phone and e-mail on the player record, the copies
  of them in the audit log (registration, adding by hand, edits, withdrawals, moves) and the stored answers of earlier
  requests that mention the player. Other tournaments' players are not touched.
- **What stays:** names, statuses, groups, matches, standings, the bracket and final placings, and who did what and when
  in the audit log. One audit entry records the removal, with counts only.
- **How:** open **Export** in the console. The card **Údaje hráčov po turnaji** at the end says whether the removal is
  offered yet (and why not) and how many players still hold any of the four fields. Press **Odstrániť údaje**; the
  dialog says what goes, what stays and that it cannot be undone. Press **Odstrániť údaje** in the dialog to run it, or
  **Zrušiť** to leave. The card then shows how many players it changed.
- **If the dialog says it is not certain whether the data were removed** (no connection): press **Odstrániť údaje**
  again. The server carries it out once.
- **Server routes** (owner of the tournament or a platform admin; anyone else gets "not found"):
  `GET /api/admin/t/<id>/players/event-data` says whether it is offered (`available`, the `reason` when not:
  `tournament_not_completed` or `divisions_not_completed`) and how many players still hold any of the four fields;
  `POST /api/admin/t/<id>/players/event-data/remove` with a request id and `{ "confirm": true }` removes them and answers
  the counts. Refused (`409`, `INVALID_STATE`) before the event is over. Sending it again is safe, and a later run
  removes nothing more.

Withdrawing a player is different: it keeps their record ([admin-withdraw-player.md](admin-withdraw-player.md)).

## When something goes wrong
- **The dialog says it is not certain whether the data was deleted** (no connection): press **Vymazať údaje** again. The
  server carries it out once.
- **The record changed meanwhile** (the other admin edited it): the list is read again; check the player and confirm once
  more.
- **"Not found"**: the player was already deleted. Nothing to do.
- **A deletion cannot be undone.** Check the name in the dialog before you confirm.

## Not built yet
- Proving that backups taken after a deletion hold no trace of the player (PRV-004 item 2: #396). Backups themselves are
  not built yet either ([platform-operations.md](platform-operations.md)).
