# Admin: divisions (age and sex categories)

For the divisions screen (DIV-001, DIV-002, DIV-003): every division with its age range, sex rule and active players.

## Create
1. Enter a name that no other division has (case does not matter), the lowest and highest age (0 to 120) and the sex rule.
2. Press **Vytvoriť kategóriu**. The new division starts empty; players are not moved into it here.

## Age range, sex rule, groups and sets
- **Upraviť pravidlá** opens the division's rules pop-up. It changes the lowest age, the highest age and the sex rule;
  tick **Bez hornej hranice** for no upper limit, and the list then reads "Vek 66 a viac".
- **Rozdelenie do skupín** (DIV-005): **Automaticky** sizes the groups from a target size (2 to 16 players per group);
  **Počet skupín** sets the number of groups (1 to 24). The preview below shows the group sizes and the number of
  matches for the current active players. A set count stays until you switch back to Automaticky.
- **Sets** (DIV-010): the best-of for the group stage and, under **Play-off fáza**, for the preliminary round and each
  playoff round. "As the tournament" uses the tournament's setting from the setup screen.
- **Uložiť pravidlá** saves only what you changed; **Zrušiť** closes without saving.
- Only the fields you changed are saved. Players already in the division stay there, even if they no longer fit the
  new rule; the new rule applies when players are suggested for a division.

## Rename, split and merge
- **Premenovať** changes the name only. The name must stay unique.
- **Rozdeliť** creates a new division with the same age range and sex rule. Half of the players who are not
  withdrawn move into it, in name order (the first half stays). Waitlisted and pending players can move too.
  The screen says how many players will move before you press **Rozdeliť rovnomerne**.
- **Zlúčiť** moves every player of this division (withdrawn ones included) into the division you choose and removes
  this division. First press **Zlúčiť hráčov**, then **Potvrdiť zlúčenie**; the confirmation names the players. No undo.

## Divisions with too few players
A division with fewer than 3 active players shows a warning. Merge it with another division.

## When the actions are closed
Split, merge and the age and sex rule are possible only while the division is in its first stage. Rename works until the groups lock. After its groups are generated (stage **Začatá**) the screen says **Kategória už začala. Vek, pohlavie a formát zápasov sa už nedajú zmeniť a kategóriu nie je možné rozdeliť ani zlúčiť. Názov možno zmeniť, kým sa skupiny nezamknú. Skupiny možno upravovať, kým ich nezamknete.**; the card offers only **Premenovať** and the stage move. After the lock (**Skupiny sú zamknuté.**) it cannot be renamed, split, merged or re-ruled. A merge target must still be in its first stage: the server refuses one whose groups exist. Players can still
be moved: see [admin-players.md](admin-players.md).
