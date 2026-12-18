# Registration

**What it is for.** Getting about 70 players into the tournament before the groups are drawn. Players register
themselves from a QR code on their own phone; the admin can add, import, review, merge and withdraw players by
hand. Everyone who registers goes into one shared pool and gets a division later
([divisions-and-groups.md](divisions-and-groups.md)).

## Open registration and show the QR code
1. On **Nastavenie**, in **Registrácia hráčov**, press **Otvoriť registráciu**. A QR code and its address appear.
2. Press **Vytlačiť** to print it on A4, or **Zobraziť na celú obrazovku** to put it on the projector.
3. Print or save it at once: after a page reload the screen cannot show the same code again (the code keeps
   working).
4. To stop registering, press **Zavrieť registráciu**. To make a printed code useless, press **Vytvoriť nový kód**.

Details: [admin-registration.md](admin-registration.md).

## What a player does
1. Scans the QR code and fills in name, age and sex (phone and e-mail only if you turned them on). Under 16, a
   parent or guardian ticks the consent box. The form explains how the data is used
   ([player-registration.md](player-registration.md)).
2. Gets a personal link on the confirmation page. The link opens the player's own page with their group, next
   match, table and the call to the table ([player-page.md](player-page.md)). Ask players to keep it.

Players cannot change or withdraw their own registration: they ask at the desk.

## Admin tasks on Hráči
| Task | Page |
|---|---|
| Find, add or edit a player; move several players to a division | [admin-players.md](admin-players.md) |
| Add many players from a pasted list or a CSV file | [admin-import.md](admin-import.md) |
| Accept or refuse players who wait (approval mode, waiting list) | [admin-review-waiting.md](admin-review-waiting.md) |
| Merge a possible duplicate (same name, age and sex) | [admin-duplicates.md](admin-duplicates.md) |
| Take a player out of the tournament | [admin-withdraw-player.md](admin-withdraw-player.md) |
| Delete a player's data on request | [privacy.md](privacy.md) |

## What the screen shows
**Hráči** has, from top to bottom: the possible duplicates, the players waiting for a decision, and the players
list with search, division filter, **Pridať hráča** and **Importovať hráčov**. Age and sex are shown here only, to
admins; phone and e-mail only when you edit a player.

## When something goes wrong
- **A phone cannot open the QR address.** On a development machine the address is `localhost`, which a phone cannot
  reach; the panel says so. Open the console from the address the players will use.
- **A player says the form is closed.** Registration is closed, or a new code was made after the code they scanned.
  Show the current code, or add the player by hand.
- **A player says the tournament is full.** The player limit is reached. Raise it on **Nastavenie**, or turn on the
  waiting list and accept them later.
- **The same person registered twice.** Merge the pair in **Možné duplicity**.
- **A lost answer** (no connection): press the same button again; the server saves the change once.
