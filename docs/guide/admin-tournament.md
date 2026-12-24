# Admin: tournament setup

For the console's setup screen, **Nastavenie** (ADM-002 AC1, ADM-004). It holds the tournament's name,
venue and date, the tables (see `admin-tables.md`), the shared referee PIN and the buffet PIN.

## Change the details
1. Open **Nastavenie**. The form shows the saved name, venue and date.
2. Change any of them and press **Uložiť nastavenie**. The date shows in Slovak words (years from 2000 on).
3. Only the fields you changed are saved. The console header shows the new name and venue at once; open public pages show them after a reload.

## Set or change the referee PIN
1. In **SPOLOČNÝ PIN ROZHODCOV** type 4 to 8 digits; leading zeros stay. **Zobraziť PIN** shows what you typed; **Vygenerovať PIN** makes a random 6-digit one.
   The buttons stand in one centred column: **Zobraziť PIN**, then **Vygenerovať PIN**, then the save button (ADM-004
   item 11 f); the buffet PIN panel looks the same.
2. Press **Uložiť PIN**. Once a PIN is set the button reads **Zmeniť PIN** (ADM-004 item 11). Pointing at it, or
   moving the keyboard focus to it, shows the warning that a change signs every referee out at once; on a phone the
   first tap shows the warning and the second tap goes on. A change then asks you to confirm.
3. Change the PIN before play starts: the phones then sign in without the quick path.

On a wide screen the referee PIN panel and the buffet PIN panel sit side by side, the referee PIN on the left; on a
phone the buffet PIN panel comes below.

With a mouse, the panel under the pointer turns green (dark green on the dark theme), like the title card (**Stav turnaja**);
moving to another panel turns that one green instead. A panel with the keyboard focus inside it is green too. On a
phone nothing changes (ADM-002 item 6).

Every panel says what happened to a save in the panel itself, by its button: the page does not move. A confirmation
goes away after a few seconds; an error stays until you try again (ADM-002 item 1).

## Show the current referee PIN
Once a PIN is set, **Zobraziť aktuálny PIN** shows it under **AKTUÁLNY PIN ROZHODCOV** (ADM-004 item 5); **Skryť
aktuálny PIN** hides it again. Only the tournament's owner and platform admins can see it. Each press is written to the
audit log as **Zobrazenie PIN rozhodcov**, without the PIN. The server keeps the PIN as a hash plus an encrypted copy
whose key is `PIN_ENCRYPTION_KEY` in the server's `.env` (PLT-013).
- **Uložený PIN sa nedá zobraziť. Nastavte nový PIN; nahradí ten starý.** The PIN was set before the copy existed, or the
  key in `.env` changed. Referees can still sign in with it; set a new PIN to be able to show it again.

While a change to the tournament's details, PINs, settings, registration or status is still saving, the button waits;
press it once the save is done (the same for the buffet PIN).

## Set, change or show the buffet PIN
Next to the referee PIN (below it on a phone), **SPOLOČNÝ PIN BUFETU** works the same way (BUF-001): 4 to 8 digits,
**Uložiť PIN bufetu** (**Zmeniť PIN bufetu** with the warning on it once one is set, BUF-001 item 7), and
**Zobraziť aktuálny PIN bufetu** once one is set. It is independent: the referee PIN never opens the buffet and the
buffet PIN never opens the referees' sign-in. Changing it signs every buffet volunteer of this tournament out; referees
stay signed in. A volunteer signs in at `/api/buffet/t/<id>/signin` with the PIN and their name (the buffet page comes
with #1090). One phone holds one PIN role: signing in as buffet ends that phone's referee session, and the other way
round (BUF-011).

## What the screen tells you
- **Nič sa nezmenilo.** The form has the saved values, so nothing is sent.
- **Údaje medzitým zmenil iný správca.** Another admin saved first. Your typed values stay; check them and save again.
- **Spojenie zlyhalo.** The answer did not arrive. Your values stay in the form; press the button again.
- **Nevieme, či sa PIN uložil.** The answer was lost, so the screen cannot tell whether the change went through. Save the PIN again; if one was already set, referees may have to sign in once more.

## Registration settings
- **Limit počtu hráčov**: the most players the tournament takes. Leave it empty for no limit. Only a whole number from 1 is accepted.
- **Čakacia listina, keď je limit naplnený**: players past the limit go on the waiting list; without it, the registration is refused as full.
- **Schvaľovať nových hráčov**: a new player waits for your approval before joining the pool.
- **Telefónne číslo** and **E-mail**: optional fields on the registration form. They are never shown publicly.

## Points and tiebreak order
- **Výhra**, **Prehra v zápase** and **Prehra kontumáciou**: the points for a win, a played loss and a walkover loss (whole numbers from 0; defaults 2, 1 and 0). Saving recalculates the standings.
- **Poradie kritérií v skupine**: the order in which the players of a group are ranked, moved up or down one place at a time. The default is **Percento výhier** (matches won ÷ matches played, a walkover counting as played), **Vzájomný zápas** (only the matches among the level players, repeated for those still level), **Rozdiel setov**, then **Rozdiel bodov**. The admin's decision or a draw always comes last. The same order sorts every group table, on the public Groups tab, on the TV and in the preview, and decides where the qualifying line falls. Players share a place only when no criterion separates them (RUL-008).
- A tournament saved before 19 December 2026 is ranked by the new default if it kept the old default order; an order the admin had changed keeps its order, with **Počet výhier** read as **Percento výhier**. The panel shows the order in use, and the next save stores it.

## Tap-to-confirm for the table queues
- **Potvrdzovať doplnenie a výmeny radov** (panel **Rady zápasov pri stoloch**), off by default. When it is on, a queue
  is not filled and a blocked first match is not swapped by itself: the changes wait on the control room board under
  **Doplnenie a výmeny radov** until you press **Potvrdiť priradenie** there (see [admin-control-room.md](admin-control-room.md)).
  A finished match still moves its queue up and calls the next match.
- Switching it off and pressing **Uložiť rady** applies everything that waits at once.
- **Nastavenie radov sa nezmenilo.**: the switch is as saved, so nothing is sent. **Spojenie zlyhalo a nevieme, či sa
  nastavenie uložilo.**: press **Skúsiť znova**; the same request is sent, so it is saved once.

## The time-out icon on the TV
- **Ukazovať na TV využitý oddychový čas** (panel **TV režim**), on by default. When it is on, the TV card shows a
  timer icon beside a player who has used their time-out; when it is off, it does not. Cards always show. **Uložiť TV
  režim** saves it, and the TV follows within a minute (ADM-002 item 1).

Each save changes only the values you changed. If the screen says **Údaje medzitým zmenil iný správca**, another admin saved first: your typed values stay, so check them and save again.

## Limits
- Name and venue: at most 120 characters each; neither can be empty. The date must be a real calendar day.
- The lifecycle (draft, running, completed) is changed on the same screen; see [admin-lifecycle.md](admin-lifecycle.md). The registration window is in [admin-registration.md](admin-registration.md).
