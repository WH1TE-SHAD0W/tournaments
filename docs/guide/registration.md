# Registration

**What it is for.** Getting about 70 players into the tournament before the groups are drawn. Players register
themselves on their own phone, from a QR code or the **Registrácia** button in the tournament's header; the admin can add, import, review, merge and withdraw players by
hand. Everyone who registers goes into one shared pool and gets a division later
([divisions-and-groups.md](divisions-and-groups.md)).

## Open registration and show the QR code
1. On **Nastavenie**, in **Registrácia hráčov**, the tournament's QR code and its address are always shown (faded while
   registration is closed). Press **Otvoriť registráciu** to open it.
2. Press **Vytlačiť** to print it on A4, or **Zobraziť na celú obrazovku** to put it on the projector. The code never
   changes, so it can be printed once, before the day.
3. While registration is open, the public site's header shows a big orange **Registrácia** button instead of the
   **NAŽIVO** badge, and the **Hráč** tab shows **Registrovať sa**: players can register without the QR code.
4. To stop registering, press **Zavrieť registráciu**. The header then shows **NAŽIVO** again with a small
   **Registrácia uzavretá**.

Details: [admin-registration.md](admin-registration.md).

## What a player does
1. Scans the QR code (or taps **Registrácia** in the header) and fills in name, age and sex (phone and e-mail only if you turned them on). Under 16, a
   parent or guardian ticks the consent box. The form explains how the data is used
   ([player-registration.md](player-registration.md)).
2. Gets a personal link on the confirmation page. The link opens the player's own page with their group, next
   match, table and the call to the table ([player-page.md](player-page.md)). Ask players to keep it.
3. With a confirmed registration, the same page says **Nezabudni sa prihlásiť na mieste**: whoever does not report
   to the organiser before their category starts is left out of the groups ([the check-in desk](admin-players.md)).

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
On the day, tick each player who turns up with **Prítomný** ([the check-in desk](admin-players.md)).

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
