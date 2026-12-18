# Admin: exports and diplomas

Once a division has its final placings, the admin can download three files for it: the placings as a
spreadsheet (CSV), the results as a PDF, and the diplomas of its top three. All three are in Slovak. They hold
names and results only, never a player's age, sex, phone or e-mail. The whole tournament's matches are a
fourth file, `zapasy.csv`.

The console screen for exports (#442) and for printing diplomas (#444) arrives with its own issues. Until then
the files are at the addresses below, opened while signed in as an admin.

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

## Fonts
- The PDFs embed the Geist font, so every Slovak letter (á ä č ď é í ĺ ľ ň ó ô ŕ š ť ú ý ž and capitals) prints
  the same on any computer, with no font to install.

(ADM-007, ADM-008, I18N-003 item 2, I18N-004: `apps/server/src/modules/exports/`.)
