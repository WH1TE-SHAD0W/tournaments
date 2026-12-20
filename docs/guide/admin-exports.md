# Admin: exports and diplomas

Once a division has its final placings, the admin can download three files for it: the placings as a
spreadsheet (CSV), the results as a PDF, and the diplomas of its top three. All three are in Slovak. They hold
names and results only, never a player's age, sex, phone or e-mail. The whole tournament's matches are a
fourth file, `zapasy.csv`.

A club player (ADM-018) is in `zapasy.csv` with every match and its result, but has no place: they are not in the
placings CSV, the results PDF or the diplomas. No file shows the club mark or the word "klub" (ADM-019 item 7,
ADM-007 item 4).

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
- One A4 portrait page: the Choppa brand (the logo and **CHOPPA.**), the tournament's name, date (`29. 12. 2026`) and venue, **Výsledky**,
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

## The diploma template
The **Šablóna diplomu** card on the **Export** screen (ADM-015, ADM-016, ADM-017) lets the admin print names on the
tournament's own diplomas instead of the built-in layout. One template serves every division of the tournament.

**What to upload.** Three finished diplomas from a designer, one each for **1. miesto**, **2. miesto** and
**3. miesto**, each with the place already printed and only the player's name missing.
- Each file is PNG, JPEG or PDF (a longer PDF uses its first page), A4 portrait, at most 10 MB. SVG is refused.
- A file over 10 MB is refused on its slot before it is sent.

**The card.**
1. **Vybrať súbor** (later **Zmeniť súbor**) for each of the three places.
2. **Skontrolovať diplomy**: the server checks each file and sends only the artwork image, once per file, to
   Google Gemini to find the empty name slot, the text colour and the size. No name or other player data is sent.
   It can take up to about a minute and a half (**Kontrolujem…**).
3. **Ukážka** opens a PDF with the sample name Mária Kováčová on each diploma (saved as a file if the browser blocks
   the new tab).
4. **Uložiť** is offered only after the preview was opened (**Uložiť sa dá až po otvorení ukážky.**). A checked
   upload must be saved within an hour; after that the card says **Kontrola diplomov už neplatí** and you check
   again. **Zrušiť** drops the draft.
5. Once saved the card shows **Šablóna je uložená** with the date and offers **Ukážka**, **Nahradiť** (upload and check
   a new set, which replaces the old one only when saved) and **Odstrániť**, which asks for confirmation
   (**Odstrániť šablónu**) and cannot be undone. Without a template the card says diplomas print in the basic look.

**Messages.**
- **DIPLOMA_FILE_INVALID** (400): "Súbor diplomu musí byť PNG, JPEG alebo PDF na výšku vo formáte A4, najviac 10 MB."
  The file's content is not an accepted type, is not A4 portrait, is too big, or an image is under 595 px wide.
  Export it again in an accepted format.
- **DIPLOMA_SLOT_NOT_FOUND** (422): "Na diplome sa nenašlo voľné miesto pre meno. Skúste iný súbor." Gemini found no
  usable empty area (or one under 30 x 6 mm). Nothing was saved; leave a clear empty area for the name and retry.
- **DIPLOMA_ANALYSIS_UNAVAILABLE** (503): "Diplom sa teraz nedá skontrolovať. Skúste to prosím znova." Gemini timed out
  (30 s) or failed. Nothing was saved; try again. If it keeps happening, the server may have no Gemini key or R2
  bucket configured: that is the owner's set-up task (#1130).

**Data.** Only the artwork goes to Google. The files are kept in Cloudflare R2 and the slot, colour and size in
Postgres; printing never calls Google. Deleting the template, or the tournament, deletes its files. Uploading,
replacing and deleting are audited, without file contents.

(ADM-015 items 1 to 10, ADM-016, ADM-017: `apps/web/src/features/exports/DiplomaTemplateCard.tsx`, #1128.)

## Players' data after the event
The last card on this screen, **Údaje hráčov po turnaji**, removes every player's age, sex, phone and e-mail once the
tournament and all its divisions are completed; names and results stay. Download the files you need first: they never
hold those four fields anyway. Details: [privacy.md](privacy.md) (PRV-003).

## Fonts
- The PDFs embed the Geist font, so every Slovak letter (á ä č ď é í ĺ ľ ň ó ô ŕ š ť ú ý ž and capitals) prints
  the same on any computer, with no font to install.

(ADM-007, ADM-008, I18N-003 item 2, I18N-004: `apps/server/src/modules/exports/`; the console screen is
`apps/web/src/features/exports/`.)
