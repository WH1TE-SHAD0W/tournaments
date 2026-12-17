# Admin: review the waiting players

For the players who wait for a decision: **pending** (approval mode, REG-005 AC2) and **waitlist** (the tournament was full, REG-005 AC1). Open it from the console section **Hráči**; the review is above the players list.

## What you see
- **Na rozhodnutie čaká N hráčov.**: the count, without a search. The oldest registration is first.
- Each card shows the status (**Čaká na schválenie** or **Na čakacej listine**), age, sex and the time of registration.
- Search and division filter do not change the review; it always lists every waiting player.
- **Nikto nečaká na prijatie.** means nobody waits.

## Accept a player
1. Press **Prijať hráča** on the card. The player joins the pool as active and leaves the review.
2. The notice names the player: **Hráč bol prijatý do turnaja: ...**. The table shows him as **Aktívny**.
3. If he was already accepted by another admin, nothing is wrong: the notice still names him.

## Refuse a player
Press **Neprijať**. The dialog says that the player will not join and is kept in the list as **Odhlásený**; it cannot be undone on this screen.

## When it is refused
- **Turnaj je plný, preto hráča nemožno prijať.** The tournament has reached its player cap. The cap must be raised first; the card keeps its button.
- **Hráč bol medzitým odhlásený...** Someone withdrew him; the list is read again.
- **Hráča sa v turnaji nenašiel.** He is no longer in the list; the list is read again.
- **Odpoveď servera nedorazila...** The answer did not come, so it is not known whether he was accepted. Press **Prijať hráča** again: the server accepts him once.
- The message stays under the list, with the player's name, until you accept or refuse him again, or until the cap has room again.
- The list reads itself again every 30 seconds, so a new registration shows up without a reload.
