# Admin: starting and completing the tournament

For the status at the top of the setup screen, **Nastavenie** (ADM-002 item 2). The status is one of **Koncept** (before the start), **Prebieha** (running) and **Ukončený** (completed).

## Start
1. **Spustiť turnaj** asks first. The dialog says the status changes from Koncept to Prebieha.
2. Before the dialog answers, it reads the tables, the categories and the status again (**Overuje sa…**, and the confirm is off meanwhile). It then lists what is still missing: fewer than 4 tables (**Chýbajú 2 stoly.**), **Rozhodcovia nemajú PIN.** or **Ešte nie je spustená žiadna kategória.** These are warnings only: you can still start.
   If one of the reads fails, the dialog names it (**Stoly sa nepodarilo overiť.**) and offers **Overiť znova**. The warning for that fact is then not shown, because nothing was read. You can still confirm.
3. The focus starts on **Zrušiť**. Escape also cancels; nothing is changed until you confirm.

## Complete
1. **Ukončiť turnaj** asks first. The dialog lists the categories that are not completed yet, the number of categories that are not completed yet (**Ešte nie sú dokončené 2 kategórie.**). It reads them again when it opens, and says so if that read fails. Again a warning only.
2. Confirm with **Áno, ukončiť turnaj**. The status becomes Ukončený.

## What a change does, and what it does not
- Only the status changes. Registration, categories, referees and the public pages work the same before and after.
- An open registration window stays open after completion. Referees can still sign in and score matches.
- **There is no way back.** A started tournament cannot return to Koncept, and a completed one cannot return to Prebieha.

## If something goes wrong
- **Spojenie zlyhalo a nevieme, či sa zmena uložila.** Press **Skúsiť znova**: the same request is sent again and the change is made only once. Until then no other step is offered.
- **Turnaj už spustil iný správca.** (or **Turnaj už ukončil iný správca.**) Another admin made the change first. The screen shows the status the server has now.
- **Vaša žiadosť nič nezmenila.** The status moved on before your request arrived, so nothing was changed by it.
- **Zmena sa uložila. Stav sa medzitým zmenil.** After a retry the server replays the first answer; the screen reads the record again and shows the status it has now.
