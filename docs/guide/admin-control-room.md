# Admin: the control room board

The board shows every table of the hall at once on event day: what each table is doing, the match in play and what
comes next. Open it from the console section **Živá réžia** (`/admin/t/<id>/control`).

## What you see
- At the top: how many matches are being played (**2 ZÁPASY PREBIEHAJÚ**) and how many wait in the queues
  (**5 ZÁPASOV V RADE**).
- One card per table, in the order of the table labels:
  - **NAŽIVO**: a match is being played. The card shows the two players, the sets won (**1 — 0**), the set being
    played and its points (**SET 2 · 4 : 2**).
  - **NASLEDUJE**: no match is being played, and the first match of the table's queue is shown. **VYVOLANÍ** means its
    players were called to the table.
  - **VOĽNÝ**: nothing is being played or waiting (**Pripravený na priradenie**).
  - **MIMO PREVÁDZKY**: the table is out of service.
- **Rad zápasov**: every match waiting in a queue, table by table and in queue order, with its table and **Hráči
  vyvolaní** once the players were called.

## Issue flags
**Hlásenia rozhodcov** on the board lists every open issue a referee raised (injury, dispute, table problem), oldest
first: its kind (**Zranenie**, **Spor**, **Problém so stolom**), the table, the time it was raised, the two players and
the division. The console section **Hlásenia** (`/admin/t/<id>/issues`) is still a placeholder; use the board.
- Press **Vyriešiť** when it is dealt with. The flag leaves the list; another admin's board drops it too.
- **Žiadne hlásenia**: nothing is open.
- **Hlásenie sa nepodarilo vyriešiť.** followed by the reason: the server refused; the flag stays.
- **Nevieme, či sa hlásenie vyriešilo.** No answer arrived; the list is read again. Press **Vyriešiť** again if it is
  still there: the same request is sent, so it is resolved once.
- A flag that is already resolved or no longer exists simply leaves the list.

Each group plays all its matches on one table: when a division starts, the app gives each group a table, and a table
with several groups plays them one after another. A table that runs out takes a whole group that has not started from
a busier table, or else shares a group already in play. Deleting a table gives its groups a new table.
The board's answer lists each table's groups in that order, and the admin can move a whole group to another in-service
table until its first match goes in play: it waits behind the groups already there, and its queued matches leave the old
table. A group that has started stays where it is; its single matches can still be moved one by one. (The control for
this is the **Skupiny** panel, below: the server answers `POST /api/admin/tables/group-moves`.)

## Taking a table out of service
Every table card has a button under it.
- **Mimo prevádzky** asks first (**Vyradiť stôl … z prevádzky?**). Confirming takes the table out: it gets no new
  matches, its groups move to the least busy tables (one by one, in the order they stood there; a group already in
  play takes its remaining matches with it), its playoff matches go back among the unassigned ones and are dealt to
  other tables (called players are no longer called), and a match being played there is finished. **Zrušiť** or Escape changes nothing.
- **Vrátiť do prevádzky** on a table out of service puts it back at once; it gets no groups back but takes work as a
  table that has run out (a group waiting on a busier table, or matches of a group in play). With a match
  still being played it comes back as **NAŽIVO**.
- **Stav stola sa nepodarilo zmeniť.** followed by the reason: the server refused; **Nevieme, či sa stav stola
  zmenil.**: no answer arrived. The board is read again either way.

## Taking over a match in play
A card with a match being played has **Prevziať zápas** (SCO-004 item 3), whether or not a phone still holds the match.
- It asks first (**Prevziať zápas na stole …?**). Confirming frees the match from the phone that scores it: that
  phone's next tap is refused and it says another device now scores the match. The score, the undo history and the
  referee name on the match stay. A referee then takes the match over from their phone with the usual confirmation.
  **Zrušiť** or Escape changes nothing. The audit log records it as `admin: <email>`.
- **Zápas sa medzitým zmenil.**: the match changed since the board was read; the board is read again, so try again.
  **Zápas sa už nedá prevziať**: it is no longer in play. **Nevieme, či sa zápas prevzal.**: no answer arrived;
  confirming again sends the same request, so the match is taken over once.

## Moving a whole group
Each table card names its groups (**Skupiny: Skupina A, Skupina B**), in the order the table plays them. The
**Skupiny** panel lists them table by table, with the division, the matches left, **Rozohraná** once a match of the
group has been played or is in play, and **Hrá sa na viacerých stoloch** for a group shared with another table (it is
listed under each of them).
- **Move a group**: pick the table in the group's row (**Stôl …**). The whole group goes to that table, behind the groups
  already there; its waiting matches leave the old table's queue and both queues fill again.
- A group that has started shows a lock and cannot be moved whole; move its matches one by one in **Rad zápasov**. A
  table out of service cannot be picked.
- **Skupina sa už začala hrať, celá sa presunúť nedá.** or **Stôl … je mimo prevádzky a nedostane zápasy.**: the move
  was refused and nothing changed. **Skupina sa medzitým presunula.**: someone else moved it; the board is read again.
  **Nevieme, či sa skupina presunula.**: no answer arrived; check the board and try again if needed.

## Moving, reordering and swapping queued matches
In **Rad zápasov** every waiting match can be put elsewhere at any time. Each change is sent at once (tap-to-confirm
holds only the automatic refills and swaps, never your own change), and the board is read again after it; another
admin's board follows by itself.
- **Move to another table**: pick the table in the match's row (**Stôl …**); the match goes to the end of that table's
  queue. A table out of service is shown as **mimo prevádzky** and cannot be picked.
- **Drag**: drag a row by its grip onto a table card (the end of that queue) or onto another row (that place in its
  queue). Where it can be dropped is outlined.
- **Reorder**: the up and down arrows move a match one place within its table's queue.
- **Swap**: under the list, **Výmena zápasov**: pick two matches and press **Vymeniť zápasy**; they trade places, in one
  queue or across two tables.
- A called match stays called only as the first match of its queue; the match that becomes a table's first is called.
- When a change is refused, the reason is shown above the list:
  - **hráč by hral dva zápasy naraz**, with the match in the way and its table;
  - **Zápas sa už hrá, nedá sa presunúť.**;
  - **Stôl … je mimo prevádzky a nedostane zápasy.**;
  - **Rad sa medzitým zmenil.** Someone or something changed the queue since the board was read; the board is read
    again, so check it and try again;
  - **Nevieme, či sa rad zmenil.** No answer arrived; the board is read again. Trying the same change again sends the
    same request, so it is made once.
- A match that has no table yet is not on the board, so it cannot be moved from here.

## Tap-to-confirm: refills and swaps waiting for you
When the tournament's tap-to-confirm setting is on, the app does not fill a queue or swap a blocked first match by
itself: it waits for you. A finished match still moves its queue up and calls the next match. With the setting off,
nothing of this section is on the board.
- **Doplnenie a výmeny radov** (**ČAKÁ NA POTVRDENIE**) lists everything waiting as one list, with how many changes wait
  (**2 ZMENY**):
  - a refill: the two players and **Doplniť do radu stola … · …. miesto**;
  - a swap: the ready match's players and **Ide prvý na stole … (zo stola …) namiesto zápasu …**, with the blocked match.
- **Potvrdiť priradenie** applies the whole list at once; the list and the board are read again afterwards.
- **Zoznam sa medzitým zmenil.** Something changed the queues after the list was read (a match ended, a queue was
  changed), so nothing was applied. The list is read again; check it and confirm again.
- **Zoznam sa nepodarilo potvrdiť.** followed by the reason: the server refused. **Nevieme, či sa zoznam potvrdil.**: no
  answer arrived; the list is read again, and confirming again sends the same request, so it is applied once.
- **Nič nečaká na potvrdenie**: the mode is on and nothing waits.
- The list is read again whenever a table changes, so it follows the hall by itself.
- The setting is switched on and off in **Nastavenie**, panel **Rady zápasov pri stoloch** (see
  [admin-tournament.md](admin-tournament.md)); switching it off applies everything that waits at once.

## Kept live
- A point tapped by a referee shows on the table's card at once.
- When a match starts or ends, a queue changes or a table changes, the board is read again within a moment.
- **Živé spojenie je prerušené. Stoly sa načítavajú každé 3 sekundy.** The live connection is down; the board is read
  every 3 seconds until it is back.

## When it does not load
- **Stoly sa nepodarilo načítať.** The board could not be read. Press **Skúsiť znova**. This is never shown as an empty
  board.
- **Posledná aktualizácia zlyhala.** A later read failed; the board shown is the last one that loaded.
- **Zatiaľ žiadne stoly**: the tournament has no tables yet; add them in the setup screen.

## Not on this board yet
Taking over a match comes with its own issue.

(TAB-006 items 1 to 3, TAB-001 item 2, TAB-004, TAB-003 item 4: `apps/web/src/features/control-room/`; the server answers
`GET /api/admin/tables/board` (with each match's version), `GET /api/admin/flags`, `POST /api/admin/flags/:id/resolve`,
`PATCH /api/admin/tables/:id`, `POST /api/admin/tables/queue-changes`, `POST /api/admin/tables/group-moves`,
`GET /api/admin/tables/pending-moves` and `POST /api/admin/tables/pending-moves/confirm`; TAB-007 items 2 to 4:
`GroupsPanel.tsx`; TAB-003 item 4: `PendingMovesPanel.tsx`.)
