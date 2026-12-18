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
Issue flags, moving and swapping matches between queues, marking a table out of service, tap-to-confirm and taking
over a match come with their own issues.

(TAB-006 item 1: `apps/web/src/features/control-room/`; the server answers `GET /api/admin/tables/board`.)
