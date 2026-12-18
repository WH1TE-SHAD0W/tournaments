# Admin: the control room board

The board shows every table of the hall at once on event day: what each table is doing, the match in play and what
comes next. Open it from the console section **Živá réžia** (`/admin/control`).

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
the division. The same list is in the console section **Hlásenia** (`/admin/issues`), read every 3 seconds there.
- Press **Vyriešiť** when it is dealt with. The flag leaves the list; another admin's board drops it too.
- **Žiadne hlásenia**: nothing is open.
- **Hlásenie sa nepodarilo vyriešiť.** followed by the reason: the server refused; the flag stays.
- **Nevieme, či sa hlásenie vyriešilo.** No answer arrived; the list is read again. Press **Vyriešiť** again if it is
  still there: the same request is sent, so it is resolved once.
- A flag that is already resolved or no longer exists simply leaves the list.

## Taking a table out of service
Every table card has a button under it.
- **Mimo prevádzky** asks first (**Vyradiť stôl … z prevádzky?**). Confirming takes the table out: it gets no new
  matches, its waiting matches go back among the unassigned ones and are dealt to other tables (called players are no
  longer called), and a match being played there is finished. **Zrušiť** or Escape changes nothing.
- **Vrátiť do prevádzky** on a table out of service puts it back at once; matches are dealt to it again. With a match
  still being played it comes back as **NAŽIVO**.
- **Stav stola sa nepodarilo zmeniť.** followed by the reason: the server refused; **Nevieme, či sa stav stola
  zmenil.**: no answer arrived. The board is read again either way.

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
Moving and swapping matches between queues, tap-to-confirm and taking over a match come with their own issues.

(TAB-006 items 1 and 2, TAB-001 item 2: `apps/web/src/features/control-room/`; the server answers
`GET /api/admin/tables/board`, `GET /api/admin/flags`, `POST /api/admin/flags/:id/resolve` and
`PATCH /api/admin/tables/:id`.)
