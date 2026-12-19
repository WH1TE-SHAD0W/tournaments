# Admin: exports and diplomas

Once a division has its final placings, the admin can download three files for it: the placings as a
spreadsheet (CSV), the results as a PDF, and the diplomas of its top three. All three are in Slovak. They hold
names and results only, never a player's age, sex, phone or e-mail. The whole tournament's matches are a
fourth file, `zapasy.csv`.

## In the console
Open **Export** in the admin console (`/admin/t/<id>/export`).
- The note at the top says the files are made by the server from the database and hold names and results only.
- **Rozpis zápasov**: **Stiahnuť CSV** saves `zapasy.csv`, every match of the tournament.
- One card per division. Once its placings are fixed the card says **Konečné poradie je určené** and offers:
  - **Umiestnenia CSV** saves the placings CSV;
  - **Výsledky PDF** saves the results PDF;
  - **Tlačiť diplomy** opens the diplomas PDF in a new browser tab. Print it from there (the browser's print
    button or Ctrl+P / Cmd+P) on A4 at 100 %. If the browser blocks new tabs, the PDF is saved as a file instead
    and the card says so; open it and print it from your PDF viewer.
- Until the placings are fixed the card says **Konečné poradie zatiaľ nie je určené** and its buttons are off.
- If a file cannot be made, the card says why in Slovak (for example that the placings are not fixed yet, or that
  the connection failed); try again. A signed-out admin is sent to sign-in.

The files are also at the addresses below, opened while signed in as an admin.

## When a division's files are ready
- The placings exist once the division's final and third-place match are decided, or once the division is
  complete (BRK-006). Before that each file answers **409** with the code `INVALID_STATE`; finish the playoff first.
- A correction to the final or the third-place match before the division is completed changes the placings.
  Download the files again after a correction.

## The placings (CSV)
- Address: `/api/admin/export/divisions/<division>/placings.csv`, saved as `umiestnenia-<division>.csv`
  (for example `umiestnenia-muzi-18-35.csv`).
- Columns: **Kategória**, **Umiestnenie**, **Meno**. One row per placed player, places 1 to 4 in order.
- UTF-8 with a byte order mark and `;` between cells, so Slovak Excel opens it directly with every diacritic intact.

## The results (PDF)
- Address: `/api/admin/export/divisions/<division>/results.pdf`, saved as `vysledky-<division>.pdf`.
- One A4 portrait page: the RALLY brand, the tournament's name, date (`29. 12. 2026`) and venue, **Výsledky**,
  the division, then **Konečné poradie** with each place (`1.` to `4.`) and name.

## The diplomas (PDF)
- Address: `/api/admin/export/divisions/<division>/diplomas.pdf`, saved as `diplomy-<division>.pdf`.
- One A4 portrait page per player placed 1, 2 and 3 (the fourth place gets none), in that order: the brand,
  the tournament's name, **DIPLOM**, **za 1. miesto**, the player's name, **v kategórii** and the division,
  then the date and venue. Print it at 100 % (actual size) on A4.
- **On the tournament's own diplomas** (ADM-016): when the tournament has a diploma template, each page is instead that
  place's uploaded diploma as the full page, with only the player's full name written in the empty slot found when it
  was uploaded. The name is in the bundled script font Great Vibes, in the colour found then, centred and made smaller
  until it fits; it is never cut off or split over two lines. Printing does not contact Google. If a template file
  cannot be read, the download fails (the server answers an error) rather than printing the built-in layout instead.

## Players' data after the event
The last card on this screen, **Údaje hráčov po turnaji**, removes every player's age, sex, phone and e-mail once the
tournament and all its divisions are completed; names and results stay. Download the files you need first: they never
hold those four fields anyway. Details: [privacy.md](privacy.md) (PRV-003).

## Fonts
- The PDFs embed the Geist font, so every Slovak letter (á ä č ď é í ĺ ľ ň ó ô ŕ š ť ú ý ž and capitals) prints
  the same on any computer, with no font to install.

(ADM-007, ADM-008, I18N-003 item 2, I18N-004: `apps/server/src/modules/exports/`; the console screen is
`apps/web/src/features/exports/`.)
