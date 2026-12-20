# Admin: divisions (age and sex categories)

For the divisions screen (DIV-001, DIV-002, DIV-003): every division with its age range, sex rule and active players.

## Age timeline
Above the division cards, the **Časová os veku** shows every division as a block on an age axis (#1111):
- Each block shows the division's name, its age range, its sex (**M**, **Ž** or **Všetci**), its active players and
  their share of all active players with a known age, with a bar. Divisions for one sex sit on their own row:
  **Muži** above, **Ženy** below; a division for any sex spans both rows. Each division keeps one colour from a
  fixed list, by its place in the list.
- Behind the blocks, bars show how many active players have each age, with a smoothed line over them. Only counts
  are shown, never names.
- Point at an age to see the players of that age (men and women), the running total up to it and the division that
  covers it. An age of a sex that no division covers is hatched and labelled **Medzera (nepriradení)**.
- A division that has started (its groups are generated) is drawn with a dashed edge and a lock.
- **Max. vek** (60, 80, 90, 100 or 120) only changes how much of the axis is shown; a range that goes on past it reads
  "18–100+". Nothing is saved.
- Press a block (or focus it and press Enter) to go to its card. On a phone the axis scrolls sideways.

**What the numbers count (#1296).** A block and its card show, for a division that has not started, the active players
whose age and sex fit its range, wherever they are placed, so the number matches the bars under the block. A player who
fits two divisions counts once, in the narrower range (tie: first by name). A started division shows the players it
holds, and they are not counted anywhere else. A player without an age or sex counts in the division they are in. The
**V kategórii je málo hráčov.** warning and the share use the same number. The line above the cards ("N hráčov V M
kategóriách") still counts where the players are actually placed: a player in no division yet is placed only when you
accept **Návrh rozdelenia**; saving a timeline edit does not place them. While you drag an edge, the blocks, the cards'
counts, captions and age fields follow it at once and keep the new ranges while the save runs.

### Editing on the timeline
Only divisions that have not started can be changed here; a started division keeps its edges, and an edge it shares
with a neighbour does not move either (#1112):
- **Drag an edge** of a block to change its age range. The age is shown above the track while you drag, and the range
  is saved when you let go. Neighbours that touch the same edge (the same sex, or a division for any sex) move with it,
  so divisions stay edge to edge. With the keyboard, focus an edge (**… od veku** / **… do veku**) and press ← or → to
  move it by one year; each press is saved.
- **Click a gap** to create a division over exactly those ages, for that sex ("Muži 36–39"; "Kategória 18–20" with one row).
- **Opraviť medzery** (shown while an age is uncovered) gives every gap to the division just below it; a gap at the
  bottom goes to the division just above it.
- **Rozdeliť vek** cuts the range in half: the older half becomes a new division with the same sex and takes the
  players older than the cut. A division named after its range ("Muži 36–65") is renamed to its new range.
- **Rozdeliť M/Ž** (a division for any sex) turns it into "… · Muži" and a new "… · Ženy" that takes its women.
- The round button on the seam between two neighbours of the same sex, and **Zlúčiť M+Ž** between a men's and a
  women's division, merge them after a confirmation: every player of one moves into the other, which then covers both
  ranges, and the emptied division is removed. No undo.
The buttons show when you point at a block or focus it; on a touch screen they are always shown.

**Players follow the ages (#1273).** Every saved edit (a released drag, a typed edge, a gap division, a seam merge, a
quick split or **Opraviť medzery**, and an age or sex change in the rules pop-up) moves the players whose age and sex
now fit another division there, in the same save; the cards' counts and shares update at once. Only divisions that have
not started and are not drawn take part. A player you moved by hand, or placed or pinned in a group, keeps their
division. A player who fits two divisions goes to the narrower range (tie: the one listed first); a player whose age
falls in a gap stays where they are. The audit log shows one entry, **Preradenie hráčov podľa veku**, with the counts per division.

### Linked or free boundaries
**Prepojené hranice** (the default) keeps divisions edge to edge as described above. **Voľný rozsah** (#1114) moves only
the edge you drag or type, also from the card's **Od veku** / **Do veku**, so two divisions of the same sex may cover the
same ages. The shared ages are hatched red and labelled **Prekrytie**, and a line under the controls lists them
("Kategórie sa prekrývajú: vek 36 (Muži)"). A player in an overlap fits two divisions: the split suggestion puts them
in the one with the narrowest age range and marks their row **Hodí sa do dvoch kategórií**, so you can change it. The
mode is only a view setting; nothing about it is saved. Switching back to **Prepojené hranice** does not undo an overlap: edges link only where one division ends and the next begins, so close the overlap by moving an edge.

## Create
1. Enter a name that no other division has (case does not matter), the lowest and highest age (0 to 120) and the sex rule.
2. Press **Vytvoriť kategóriu**. The new division starts empty; players are not moved into it here.

## Age range, sex rule, groups and sets
- **Upraviť pravidlá** opens the division's rules pop-up. It changes the lowest age, the highest age and the sex rule;
  tick **Bez hornej hranice** for no upper limit, and the list then reads "Vek 66 a viac".
- **Rozdelenie do skupín** (DIV-005): **Automaticky** sizes the groups from a target size (2 to 16 players per group);
  **Počet skupín** sets the number of groups (1 to 24). The preview below shows the group sizes and the number of
  matches for the current active players. A set count stays until you switch back to Automaticky.
- **Sets** (DIV-010): a table of checkpoints (columns **Najlepší z 3**, **Najlepší z 5**, **Najlepší zo 7** and **Ako
  turnaj**) for the group stage and, under **Play-off fáza**, for **Predkolo** and the playoff rows counted from the
  final (**Finále a zápas o 3. miesto**, **Semifinále a štvrťfinále**, **Osemfinále a šestnásťfinále**, **1/32 a 1/64
  finále**). **Ako turnaj** uses the tournament's setting from the setup screen; its button shows that value. See
  [admin-match-formats.md](admin-match-formats.md).
- **Uložiť pravidlá** saves only what you changed; **Zrušiť** closes without saving.
- Only the fields you changed are saved. Players already in the division stay there, even if they no longer fit the
  new rule; the new rule applies when players are suggested for a division.
- Two divisions of the same sex may overlap in age (DIV-001 AC4); the save is accepted. A player whose age fits
  both is suggested to the division with the narrower age range (on a tie, the one first by name) and is flagged as
  fitting two divisions, so you can change it before you accept (DIV-002 AC5). The flag is in the suggestion the
  server returns (`fitsTwo`); its mark on the review screen comes with the age timeline.

## Rename, split and merge
- **Premenovať** changes the name only. The name must stay unique.
- **Rozdeliť** creates a new division with the same age range and sex rule. Half of the players who are not
  withdrawn move into it, in name order (the first half stays). Waitlisted and pending players can move too.
  The screen says how many players will move before you press **Rozdeliť rovnomerne**.
- **Zlúčiť** moves every player of this division (withdrawn ones included) into the division you choose and removes
  this division. First press **Zlúčiť hráčov**, then **Potvrdiť zlúčenie**; the confirmation names the players. No undo.

## Card badge, share and quick row
The cards are listed in the timeline's order: by lower age, then any sex, men, women, then by name. Every card has the
same height, with its actions, age fields, stage strip and start button at the foot, so the cards of a row line up
whether or not they show the small-division warning (#1296).
Each card shows a badge with the division's short mark ("M18" for Muži 18–35, "DE" for Deti) in the division's colour,
the same colour as its block on the timeline, and its share of all active players next to the age and sex (#1115).
While the division has not started, a row at the bottom of the card offers:
- **Od veku** / **Do veku**: type an age (0 to 120) and press Enter or leave the field. It is saved like a dragged edge:
  a neighbour that touches the same edge moves too. Anything else puts the saved age back.
- **Zlúčiť M+Ž** (a men's or women's division): merges it with the division of the other sex over exactly the same ages,
  after a confirmation; the result is one division for any sex. Off when there is no such division.
- The bin: deletes the division after a confirmation. Only an empty division (no players at all, withdrawn ones
  included) can be deleted; a division with players is merged into another instead.
- When **Zlúčiť M+Ž** or the bin is off, pointing at it, moving to it with the keyboard or tapping it shows a small
  bubble saying why: no division of the other sex with the same ages, players in the division, or the player count
  still loading or not loaded. Escape, a second tap or a tap elsewhere hides it; an off button does nothing else (#1211).

## Divisions with too few players
A division with fewer than 3 active players shows a warning. Merge it with another division.

## When the actions are closed
Split, merge and the age and sex rule are possible only while the division is in its first stage. Rename works until the groups lock. After its groups are generated (stage **Začatá**) the screen says **Kategória už začala. Vek, pohlavie a formát zápasov sa už nedajú zmeniť a kategóriu nie je možné rozdeliť ani zlúčiť. Názov možno zmeniť, kým sa skupiny nezamknú. Skupiny možno upravovať, kým ich nezamknete.**; the card offers only **Premenovať** and the stage move. After the lock (**Skupiny sú zamknuté.**) it cannot be renamed, split, merged or re-ruled. A merge target must still be in its first stage: the server refuses one whose groups exist. Players can still
be moved: see [admin-players.md](admin-players.md).
