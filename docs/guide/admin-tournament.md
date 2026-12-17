# Admin: tournament details

For the admin console's setup screen, **Nastavenie** (ADM-002 AC1). It holds the three details of the
one tournament: the name, the venue and the date.

## Change the details
1. Open **Nastavenie** in the console. The form shows the saved name, venue and date.
2. Change any of the three fields. The date is the day the tournament starts; the screen shows it in Slovak words (years from 2000 on).
3. Press **Uložiť nastavenie**. The console header shows the new name and venue; open public pages show them after a reload.

## What the screen tells you
- **Nič sa nezmenilo.** The form has the saved values, so nothing is sent.
- **Údaje medzitým zmenil iný správca.** Another admin saved first. Your typed values stay in the form;
  check them, then press **Uložiť nastavenie** again: only the fields you changed are saved.
- **Spojenie zlyhalo.** The answer did not arrive. Your values stay in the form; press the button again.

## Limits
- Name and venue: at most 120 characters each; a name or venue cannot be empty.
- The date must be a real calendar day.
- The lifecycle (draft, running, completed) and the registration window are changed elsewhere.
