# Admin: divisions (age and sex categories)

For the admin console's divisions screen (DIV-001, DIV-002, DIV-003). The screen lists every division with its
age range, sex rule and number of active players.

## Create
1. Enter a name that no other division has (case does not matter), the lowest and highest age (0 to 120) and the sex rule.
2. Press **Vytvoriť kategóriu**. The new division starts empty; players are not moved into it here.

## Rename, split and merge
- **Premenovať** changes the name only. The name must stay unique.
- **Rozdeliť** creates a new division with the same age range and sex rule. Half of the players who are not
  withdrawn move into it, in name order (the first half stays). Waitlisted and pending players can move too.
  The screen says how many players will move before you press **Rozdeliť rovnomerne**.
- **Zlúčiť** moves every player of this division into the division you choose, withdrawn players included,
  and removes this division. First press **Zlúčiť hráčov**, then **Potvrdiť zlúčenie**: the confirmation names
  the number of players that move. A merge cannot be undone.

## Players with too few places
A division with fewer than 3 active players shows a warning. Merge it with another division, or split a larger one.

## When the actions are closed
Names and players can change only while a division is in its first stage. Once its groups have been generated
the screen says **Kategória už začala, úpravy nie sú možné.**, and once they are locked
(**Skupiny sú zamknuté.**) the division can no longer be renamed, split or merged. A merge target can only be
a division whose groups are not locked.
