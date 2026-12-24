# Setting up the event

**What it is for.** Everything the tournament needs before the first player registers: its name, venue and date,
the tables, the referee PIN, the registration settings, the match format and the points. All of it is on one
screen of the admin console, **Nastavenie** (`/admin/t/<id>/setup`), which is also the page the console opens on.

## Before you start
- Sign in at `/admin/sign-in` with one of the two admin accounts set in the server's `.env`
  ([admin-sign-in.md](admin-sign-in.md)). Organisers sign up and are approved by a platform admin.
- On a development machine, follow the [quick start](quick-start.md) first.

## The setup, step by step
Do these in order the day before the event or earlier. Each step links the page with every detail.

1. **Name, venue and date.** Fill them in and press **Uložiť nastavenie**
   ([admin-tournament.md](admin-tournament.md)).
2. **Tables.** In **POČET STOLOV**, tap one number per physical table (**1**, **2**, …), numbered the way the hall
   numbers them. The event needs 2 to 10 ([admin-tables.md](admin-tables.md)).
3. **Referee PIN.** In **SPOLOČNÝ PIN ROZHODCOV**, type or generate 6 to 8 digits and press **Uložiť PIN**.
   **Zobraziť aktuálny PIN** shows it again when you hand it to the referees. Changing it later (**Zmeniť PIN**) signs
   every referee out ([admin-tournament.md](admin-tournament.md)).
4. **Registration settings.** The player limit, the waiting list, approval of new players, and whether the form
   asks for a phone and an e-mail ([admin-tournament.md](admin-tournament.md#registration-settings)).
5. **Points and tiebreak order.** The defaults (2 for a win, 1 for a played loss, 0 for a walkover loss) fit
   most events ([admin-tournament.md](admin-tournament.md#points-and-tiebreak-order)).
6. **Match format.** How many sets a match is won in, for the group stage and each playoff round, and per
   division if one needs its own ([admin-match-formats.md](admin-match-formats.md)). Set it before the divisions
   start: a match keeps the format it was created with.
7. **Divisions.** The five default divisions exist from the start; check their age ranges and sex rules on
   **Kategórie** ([divisions-and-groups.md](divisions-and-groups.md)).
8. **Sponsors** (optional). In **Sponzori**, add the sponsors with their category and logo
   ([admin-sponsors.md](admin-sponsors.md)).
9. **Support** (optional). In **Podpora**, enter the IBAN and the recipient's name, test the QR code with your bank
   app and switch support on ([admin-support.md](admin-support.md)).
10. **Open registration** in **Registrácia hráčov** and print the QR code ([registration.md](registration.md)).
11. **Start the tournament** with **Spustiť turnaj** when play begins. The dialog warns about anything missing (fewer
   than 2 tables, no PIN, no division started) but lets you go on ([admin-lifecycle.md](admin-lifecycle.md)).

## What the screen shows
From top to bottom: the tournament's status (**Koncept**, **Prebieha** or **Ukončený**) with the start or
complete button, the details form, the tables panel, the referee PIN, the tournament's match format, the
registration window, the registration settings, the points and tiebreak order, each division's own match format, the TV setting, the support
panel and the sponsors.

## When something goes wrong
- **Údaje medzitým zmenil iný správca.** The other admin saved first. Your typed values stay: check them and save
  again.
- **Spojenie zlyhalo.** or a message that the answer was lost: press the same button again. The server applies a
  repeated request once.
- **Relácia skončila. Prihláste sa znova.** Sign in again; you land on your tournament list.
- **Spojenie zlyhalo a nevieme, či sa PIN uložil.** Save the PIN again and tell the referees; they may have to sign in
  once more.
- Starting and completing the tournament cannot be undone. Completing it changes only the status: registration
  and scoring keep working.
