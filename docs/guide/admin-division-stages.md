# Moving a division through its stages

A division has five stages: **Prihlasovanie** (pool), **Začatá** (started), **Skupinová fáza** (group stage), **Play-off** and **Dokončená** (completed). Each division moves on its own (DIV-004); one division can be in the playoffs while another is still in the pool.

The card shows the stage with its current step marked, and one button for the next move. A stage never goes back.

**Spustiť kategóriu** (pool to started, DIV-004 AC3). The confirmation first shows what the start will make (#1113):
the number of groups, round-robin matches and qualifiers, a warning when the groups come out uneven, the players who keep
their place (pinned or hand-placed, with their group), and the seed picker. Press **Nasadiť** on a player to make them
the next seed; the seeded list shows each seed's number and the group it lands in (**Sk. A**, **Sk. B**, …), with
buttons to move a seed up or down or remove it, and **Zrušiť nasadenia** clears them all. When the groups are already
drawn and seeds are picked, the dialog warns that the start draws the groups again. A seed with no free place (all taken
by pinned players) shows **Bez miesta** and the start stays off until it is removed. The dialog says how many players the
start takes (**Spustenie rozdelí N hráčov do skupín.**), the number the server counts, and **Spustiť kategóriu** waits for
it. The seed list holds the same players (#1317).
**Who is not present** (DIV-004 item 6): only players ticked **Prítomný** on **Hráči** start
([the check-in desk](admin-players.md)). Under **Neprítomní, ktorí sa vynechajú** the confirmation names everyone who fits
the category but has not arrived. They are left out by themselves and are not withdrawn. When nobody is present, the
dialog says so and the start stays off: tick the players who are here first.
**Club players** (ADM-019 item 3): the confirmation warns, with its other warnings, when club players would be more
than a quarter of a group (a group of 4 or 5 from 2 club players, a group of 8 from 3). The groups are drawn only on
the start, so it checks what it already knows: a group whose already placed club players alone are over a quarter
(**Skupina A: hráči klubu sú viac ako štvrtina skupiny…**), and a division with more club players than the planned groups
can hold at a quarter each (**Hráčov klubu je N, pri tomto rozdelení skupín ich môže byť najviac M…**). It is a warning
only: you may start anyway and then regroup by hand on the Skupiny screen. Nothing spreads club players by itself.

Then:
- the division takes every player its card counts: the active, present players of its phase who fit its age and sex, whether
  they were in no division or in another division that has not started, plus its own (#1317);
- a player it held who is not present leaves it: no category, no group place, no longer marked as moved by hand;
- the groups are generated now, and players who already have a place keep it;
- seeds (DIV-011): the start may name some of the division's players, in order, as seeds. They are spread over the groups in snake order (seed 1 to A, 2 to B, … then back) and take the first places in their group. Everyone else is drawn at random around them; pinned and hand-placed players keep their place. Hand-placed and pinned players cannot be seeds. With seeds, the start draws the unpinned players again even if the groups were drawn before. Seeds stay pinned in their group, so a later re-shuffle keeps them. The seed order is kept only in the audit log;
- registration stays as you set it: a start does not close it. A player who registers later is never put into a started
  division by the app: they count as **Neprítomní** until you tick them, then as **Nepriradení** until the next phase or until you place
  them into a group by hand ([how](admin-players.md#place-a-left-out-player-by-hand));
- the start time is recorded;
- groups can still be changed (players moved, swapped or pinned) until the lock; the name can still be changed (**Premenovať**) until the lock; age, sex and the match format (sets) can no longer be changed, and the division cannot be split or merged.

**Začať zápasy v skupinách** (started to group stage, DIV-008; the dialog asks **Začať zápasy v skupinách kategórie …?** and confirms with **Začať zápasy**):
- the round-robin matches of every group are created and go into the table queues; the first match on each free table is called, the others follow as tables free up;
- then the groups lock: players can no longer be swapped or pinned, and only a player who has not played yet can be moved;
- every active player must have a group first; the filter **Bez skupiny** on **Hráči** lists those who have none.

When it succeeds, the screen says **Zápasy v skupinách kategórie … sa začali** and how many matches were created. The
step used to be called "Zamknúť skupiny"; the audit log still records it as **Uzamknutie skupín**, and a division past
it says **Skupiny sú zamknuté**.

A hand-placed player who does not fit the new group count refuses the start; adjust the places on the Skupiny screen first. If the groups are not yet drawn, a player has no group, the division is empty, another admin has already moved it, or the answer does not arrive, the screen says so and reloads the list. After a lost answer, the same move is sent again and the server does not apply it twice.

The move to **Play-off** and to completed is not offered here: confirming the bracket moves a division to its play-off, and **Dokončiť kategóriu** under the bracket preview completes it (`admin-bracket-preview.md`).
