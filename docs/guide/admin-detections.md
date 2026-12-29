# Admin: Detekcie (the SSTZ register)

**What it is for.** Seeing which of the tournament's players are in the public player register of the Slovak Table Tennis
Association (SSTZ), with the evidence, and overruling the check by hand (DET-006, DET-011). It is in the console after
**Hráči**, for the tournament's organiser and a platform admin only; nothing on it is ever public.

## What you see
- **The check's progress**: **Overených X / Y**, and whether the queue is running, waiting for the register or stopped.
  It updates by itself.
- **Players in five groups**, each with the number of all players in it: **Na kontrolu** (open first, the unclear ones on
  top), **Potvrdení**, **Zamietnutí**, **Bez zhody**, **Čakajú na overenie**.
- **Filter and search.** At first only the flagged players are listed (**Označení**). The search looks through everybody,
  ignoring accents; clear it to get the filter back. A second filter keeps only active or only inactive licences, and a
  tap on the **LICENCIA** header sorts by the licence. When the search or a filter hides players of a
  group, its header says how many are shown ("Bez zhody · 15 · zobrazení 0"); an open group with all of them hidden has the
  button **Zobraziť všetkých**, which sets both filters to all and clears the search.
- **Each player**: name, age and sex as registered, when they were last checked, and every person of the register that
  matches: number, name, birth year, club, licence, notes (**Ročník nesedí**, **Pohlavie nesedí**, **Čiastočná zhoda
  mena**) and a link to the register. A player the app could not check says why and links to the register, so you can
  look by hand.
- **Green "Nenájdený"** beside a name: that player was checked and is not in the register.

## What you can do
- **Spustiť teraz**: the queue starts its next search at once. It never searches faster than it may.
- **Skontrolovať všetkých**: queues every player without a decision and without a fresh result.
- **Skontrolovať znova**: checks one player again, without the cache.
- **Overovanie zapnuté**: turns the automatic check of the whole tournament on or off. It is on by default.
- **Podľa registra / Aktívna / Neaktívna**: your value wins over the register's. When it no longer fits a player you
  confirmed, the screen offers to move them to or from SSTZ; nothing moves unless you accept.
- **Overovať automaticky**: turns the automatic check of one player off; **Skontrolovať znova** still works.

## Confirm or reject
- **Potvrdiť ako SSTZ** (active licence): the player becomes **SSTZ** at once: they leave their category and group and
  play in the SSTZ pool. A player marked **Klub** is asked about first.
- **Potvrdiť, ostáva medzi bežnými** (licence not active or unknown): the person is noted; nothing else changes.
- **Iná osoba**: rejects everybody found. A later check that finds a new number asks you again.
- **Potvrdiť ručne**: for anyone, with or without a registration number you type (it is not looked up).
- **Zrušiť rozhodnutie**: takes a decision back. If your confirmation made the player SSTZ, they are **Off** again (you are asked first).
- **Off / Klub / SSTZ**: the player's state by hand, the same as in **Hráči**.

The players list then shows an orange **SSTZ ✓** for everybody whose state is SSTZ, and their number.

## In the players list
**Hráči** shows the same check without opening this screen: a red **SSTZ** (clear) or **SSTZ?** (unclear), or an orange **SSTZ ✓** (state SSTZ) beside the
name, the numbers of red and orange flags, and the column **OVERENIE SSTZ** with its filter and sorting. It updates by itself while a
check waits. Tap the flag or the value to open the player here.

## When something goes wrong
- **"Zastavené"**: the register refused a request. Press **Spustiť teraz** to try again.
- **"Overovanie je vypnuté"**: the switch is off; the buttons that check are disabled.
