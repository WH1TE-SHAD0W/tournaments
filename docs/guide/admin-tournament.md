# Admin: tournament setup

For the console's setup screen, **Nastavenie** (ADM-002 AC1, ADM-004). It holds the tournament's name,
venue and date, the tables (see `admin-tables.md`), and the shared referee PIN.

## Change the details
1. Open **Nastavenie**. The form shows the saved name, venue and date.
2. Change any of them and press **Uložiť nastavenie**. The date shows in Slovak words (years from 2000 on).
3. Only the fields you changed are saved. The console header shows the new name and venue at once; open public pages show them after a reload.

## Set or change the referee PIN
1. In **SPOLOČNÝ PIN ROZHODCOV** type 4 to 8 digits; leading zeros stay. **Zobraziť PIN** shows what you typed; **Vygenerovať PIN** makes a random 6-digit one.
2. Press **Uložiť PIN**. A change asks you to confirm, because it signs every referee out at once.
3. Change the PIN before play starts: the phones then sign in without the quick path. The screen cannot show the PIN again, only whether one is set, so pass the new PIN on yourself.

## What the screen tells you
- **Nič sa nezmenilo.** The form has the saved values, so nothing is sent.
- **Údaje medzitým zmenil iný správca.** Another admin saved first. Your typed values stay; check them and save again.
- **Spojenie zlyhalo.** The answer did not arrive. Your values stay in the form; press the button again.
- **Nevieme, či sa PIN uložil.** The answer was lost, so the screen cannot tell whether the change went through. Save the PIN again; if one was already set, referees may have to sign in once more.

## Limits
- Name and venue: at most 120 characters each; neither can be empty. The date must be a real calendar day.
- The lifecycle (draft, running, completed) is changed on the same screen; see [admin-lifecycle.md](admin-lifecycle.md). The registration window is in [admin-registration.md](admin-registration.md).
