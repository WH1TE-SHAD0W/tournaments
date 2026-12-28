# Divisions and groups

**What it is for.** Splitting the pool of players into divisions (a new tournament starts with one, Deti 0–18; add men,
women or narrower kids' divisions on the timeline), drawing each division into round-robin groups, and locking the groups so their matches are created.
Each division moves on its own: one can be in its playoff while another is still drawing groups.

Two console sections do this: **Kategórie** (`/admin/t/<id>/divisions`) for the divisions and their stages, and **Skupiny**
(`/admin/t/<id>/groups`) for the groups of one division.

## The stages of a division
**Prihlasovanie** (pool) → **Začatá** (groups drawn) → **Skupinová fáza** (groups locked, matches being played) →
**Play-off** → **Dokončená**. A stage never goes back ([admin-division-stages.md](admin-division-stages.md)).

## Step by step, for each division
1. **Check the divisions** on **Kategórie**: age range, sex rule, name. Create (on the timeline), rename, split or
   merge while the division is in its first stage ([admin-divisions.md](admin-divisions.md)).
2. **Check who each division counts.** A card counts the present players of its phase whose age and sex fit it; they are
   placed in it when it starts. Tick who has arrived on **Hráči** first ([the check-in desk](admin-players.md)). Single players can be moved by hand on **Hráči** ([admin-players.md](admin-players.md)).
   The stats block at the top says how many are **Priradení**, **Hrajú**, **Nepriradení** and **Neprítomní**.
3. **Merge small divisions.** A division with fewer than 3 players is marked; merge it into another.
4. **Start the division** with **Spustiť kategóriu** on **Kategórie**. It takes the players it counts and the groups
   are drawn; the dialog names those who are not present and are left out; registration stays open, so the youngest divisions can start while others still register.
5. **Adjust the groups** on **Skupiny**: turn the division on with its toggle, drag or move and swap players,
   then **Uložiť zmeny** ([admin-groups.md](admin-groups.md)).
6. **Start the group matches** with **Začať zápasy v skupinách** (this also locks the groups). The round-robin matches are created and the first ones go into the
   table queues at once ([tables-and-control-room.md](tables-and-control-room.md)).
7. When the group matches are played, go on to [playoffs.md](playoffs.md).

**Phases.** Once the first divisions run, **Vytvoriť ďalšiu fázu** moves everyone not in a started division, and the
divisions that have not started, into a new phase with its own timeline
([admin-divisions.md](admin-divisions.md#stats-block-and-phases-1317)).

A division with fewer than 6 players always plays one group and, unless a bracket is switched on in its rules, no bracket: its
group standings are its final placings ([playoffs.md](playoffs.md#a-division-of-one-group-with-or-without-a-bracket)).

## What the screens show
- **Kategórie**: one card per division with its age range, sex rule, active players, the stage track with the
  current step, and one button for the next move. The stats block is at the top, then the phases one below the other.
- **Skupiny**: the division toggles, then for every division that is on its name, one card per group (with the live
  standings once its group matches have started), the move and swap forms, the unsaved changes (**NEULOŽENÉ ZMENY**),
  and after the lock the schedule (**Bergerov rozpis**) by round.

## When something goes wrong
- **A player registered late, after the start.** The app never puts them into a started division: they count in a
  division of the latest phase they fit, or as **Nepriradení** until the next phase. To add them to a started division,
  tick them as present and [place them by hand](admin-players.md#place-a-left-out-player-by-hand) into one of its groups.
  A player already in a group can be moved after the lock only before their first match, through **Presun hráča zo
  zamknutej skupiny**.
- **A player arrives late, after their category started.** Tick **Prítomný** on **Hráči**. They are now **Nepriradený**.
  Press **Vytvoriť ďalšiu fázu** and start a new category for the late ones, or
  [place them by hand](admin-players.md#place-a-left-out-player-by-hand) into a group of the started one, before or after
  **Začať zápasy**. A move is refused until they are ticked, and once the category is in its play-off it takes nobody.
- **A present player was left out.** On **Hráči** set **Filtrovať podľa zaradenia** to **Bez kategórie** or **Bez skupiny**
  and [place them by hand](admin-players.md#place-a-left-out-player-by-hand).
- **A player leaves.** Withdraw them on **Hráči** ([admin-withdraw-player.md](admin-withdraw-player.md)). After the lock
  their unplayed matches become walkovers to the opponents.
- **Skupiny sa medzitým zmenili. Zobrazujeme aktuálny stav.** The other admin changed the groups; nothing of yours was
  saved. Check the board and save again.
- **The start is refused.** Nobody in the category is ticked as present: tick them on **Hráči**. Or: A hand-placed player does not fit the new number of groups, or a player has no group.
  Give a player without a group one on **Hráči** (filter **Bez skupiny**), fix the other places on **Skupiny**, and start again.
- **Od servera neprišla odpoveď.** The answer was lost. The board is read again; check whether the change is there.
- Age, sex and the match format of a division cannot change after its start; its name can until the lock.

## SSTZ categories

A category of the SSTZ pool is named **SSTZ · …** (for example **SSTZ · Muži**) on the public pages, the TV, the player
page, the referee's list, the control room, the console, the exports and the diplomas. Everywhere the categories are
listed, the normal ones come first and the SSTZ ones after them, each by lower age, then any sex, men, women, then name.
