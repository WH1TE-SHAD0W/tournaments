# Exports and diplomas

**What it is for.** Taking the results out of the app once a division has finished: a spreadsheet of the final
places, a printable results page, and an A4 diploma for each of the top three, plus one spreadsheet of every match of
the tournament. The files are in Slovak and hold names and results only, never age, sex, phone or e-mail.

Everything is on the console section **Export** (`/admin/t/<id>/export`). Every file, column and page in detail:
[admin-exports.md](admin-exports.md).

## Step by step, for each division
1. **Finish the playoff.** The files exist once the division's final and third-place match are decided. Complete the
   division on **Pavúk** so the places can no longer change ([playoffs.md](playoffs.md)).
2. Open **Export**. The division's card says **Konečné poradie je určené**.
3. **Umiestnenia CSV** saves the final places as a spreadsheet that Slovak Excel opens directly.
4. **Výsledky PDF** saves one A4 page with the places 1 to 4.
5. **Tlačiť diplomy** opens the diplomas PDF (one page each for places 1, 2 and 3) in a new tab. Print it on A4 at
   100 % (actual size).

At the end of the day, **Stiahnuť CSV** under **Rozpis zápasov** saves `zapasy.csv` with every match.

## Your own diploma design
Optional, once per tournament, before printing. Details: [admin-exports.md](admin-exports.md#the-diploma-template).
1. Get three finished diplomas from your designer (1., 2. and 3. miesto), each with only the name missing: PNG, JPEG
   or PDF, A4 portrait, at most 10 MB each.
2. On **Export**, in the **Šablóna diplomu** card, choose the three files with **Vybrať súbor**.
3. Press **Skontrolovať diplomy** and wait, up to about a minute and a half. Only the artwork is sent to Google Gemini to find the name
   slot, never any player's data.
4. Press **Ukážka** and look at the PDF: the sample name Mária Kováčová must sit in the right place.
5. Press **Uložiť** (offered only after the preview; save within an hour or check again).
6. **Tlačiť diplomy** now prints each name on your design, for every division. **Nahradiť** swaps the set,
   **Odstrániť** removes it and returns to the basic look.

If a check fails, the card says why: an unusable file, no free name area, or a check that is not available right now
(try again; if it persists, tell the owner).

## What the screen shows
A note that the files are made by the server and hold names and results only, the matches CSV, and one card per
division with its three buttons. Until a division's places are fixed its card says **Konečné poradie zatiaľ nie je
určené** and the buttons are off.

## When something goes wrong
- **The buttons are off.** The final or the third-place match is not decided yet.
- **The browser blocks the new tab** for the diplomas: the PDF is saved as a file instead and the card says so. Open it
  and print it from the PDF viewer.
- **A file cannot be made**: the card says why (for example the connection failed). Try again.
- **A result was corrected after you downloaded.** Before the division is completed a correction to the final or the
  third-place match changes the places: download the files again. After completion they no longer change.
- **Diplomas print too small or cut off.** Print at 100 % (actual size), not "fit to page", on A4.
