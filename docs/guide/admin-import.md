# Admin: importing players

For adding many players at once from a list (REG-007 AC2, #373). Open **Importovať hráčov** on the players list.

## Paste or choose a list
1. Paste the list into **Zoznam hráčov**, or press **Vybrať súbor** and choose a CSV or text file. Use one player per line, in this order: name, age, sex (for example `Mária Kováčová, 34, F`). A header line with `vek` or `age` as its second cell is skipped.
   An optional fourth cell **Klub** sets the player's state ([admin-players.md](admin-players.md#off-klub-and-sstz)): `áno` (or `ano`) is **Klub**, `sstz` is **SSTZ**, `nie` or an empty cell is **Off**; case and diacritics do not matter (`Peter Horváth, 15, M, áno`). Any other value makes that row invalid (**Štvrtá bunka Klub musí byť áno, nie alebo sstz**), so a list that used a fourth column for something else must drop it first. Rows with a state show a **Klub** or **SSTZ** badge in the preview (ADM-019 item 2, ADM-022 item 7, REG-007 items 4 and 16).
   An optional fifth cell is the player's nickname, stored as their public name in place of the real one (REG-007 item 6). The public pages, TV mode and the player's own page then show the nickname; the console, the exports and the diplomas keep the real name. Leave the fourth cell empty when there is no club mark (`Jakub Kováč; 25; M; ; Kubo`). A nickname that is too short or too long (2 to 30 characters), offensive, or already used by a player or an earlier row makes only that row invalid. A list that used a fifth column for something else must drop it first. The preview shows each nickname in the column **Prezývka**.
2. Comma, semicolon and tab work; Excel files saved in Slovak (Windows-1250) work too. The file is read in your browser and is never stored.
3. A list has at most 500 rows and 100 000 characters.
4. Under 16, tick **Rodič alebo zákonný zástupca súhlasí**. The tick covers the whole import; without it, those rows are not imported.
5. Press **Zobraziť náhľad**. Every row shows as **V poriadku**, as invalid with its reason, or as a possible duplicate with the player it matches.

## Save
1. Press **Pokračovať**. The confirmation says how many players are added, how many possible duplicates are added and marked, and how many invalid rows are left out.
2. Press **Importovať N hráčov**. If the player limit is full, players go to the waiting list when it is on, otherwise they are left out. The result counts the players on the waiting list and lists the left-out rows one by one.
   The result shows no personal links, because there would be too many at once. When a player comes to the desk, show
   their link with **Odkaz a QR** in the players list ([how](admin-players.md#show-a-players-link-odkaz-a-qr)).
3. If the answer does not arrive, the screen says that the import may be saved already. Press **Odoslať znova** with the same list and without reloading the page: the import is saved once. After a reload, check the player list before you send it again.

## Closing
- Changing the list or the tick drops the preview; show the preview again before saving.
- **Escape** or **Zavrieť** with a list in the box asks first. Nothing is saved until you confirm the import.
