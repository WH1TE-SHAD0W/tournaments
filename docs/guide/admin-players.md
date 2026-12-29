# Admin: the players list

For finding, adding and editing players (ADM-003 AC1 and AC2, REG-007 AC1). Open it from the console section
**Hráči**. Withdrawing is on [its own page](admin-withdraw-player.md); [importing a list](admin-import.md) is on its own page; merging, exporting and deleting come later.

## How the list looks
The list is one card (#1117, the turnajový manažér look): search and the category filter on the left, **Importovať
hráčov** and **Pridať hráča** on the right, then the waiting players and possible duplicates, then the table. Each row
shows the player's initials in a circle, the status as a badge (**Aktívny** plain, waiting states amber, **Odhlásený**
red and the name struck through) and the category as a small chip. Nothing about what the list does has changed.

## Find a player
- **Hľadať meno hráča…**: accents do not matter, so `kovac` finds **Mária Kováčová**. A nickname finds its player too; the row shows the real name with the nickname after it (**Jakub Kováč · *Kubo***).
- **Filtrovať podľa kategórie**: show one division, or **Všetky kategórie**.
- **Filtrovať podľa stavu**: **Všetky stavy**, or only **Aktívny**, **Čaká na schválenie**, **Na čakacej listine** or **Odhlásený** players. The search and all the filters work together.
- **Filtrovať podľa zaradenia**: **Bez kategórie** lists the present players who count in no category (the **Nepriradení** of the Kategórie screen); **Bez skupiny** lists the active players of a started category who have no group. Each shows its number for the whole tournament, whatever the other filters show.
- **SSTZ**: a red **SSTZ** or **SSTZ?** beside a name, their number above the list, and the column **Overenie SSTZ** with its own filter and sorting ([admin-detections.md](admin-detections.md#in-the-players-list)).
- **Sort**: tap a column heading (**Prítomnosť**, **Hráč**, **Vek**, **Pohlavie**, **Stav**, **Zdroj**, **Kategória**, **Fáza**, **Registrovaný**) for ascending order, tap it again for descending (the list opens sorted by **Hráč**, so the first tap on that one gives descending); an arrow shows the sorted column. Equal values follow by name and empty values are always last; **Prítomnosť** sorts by the time of arrival and **Registrovaný** by the time of registration. The order stays while you search or filter, ticked players stay ticked, and leaving the screen returns to the order by name.
- An empty age or sex means not given; a dash in the division column means no division yet. Phone and email show only when you edit.
- **Fáza**, next to the division, is the player's phase (1, 2, …). A new player is in the latest phase; **Vytvoriť ďalšiu fázu** on the divisions screen moves everyone not yet playing to the next one (see `admin-divisions.md`).
- **Registrovaný** is when the player registered or was added (for example "28. 12. 14:05"); the year shows only when it is not this year's. Only admins see it.

## The check-in desk: who has arrived
Registering is not enough: a player must also turn up (ADM-021). At the desk the player says their name.
1. Find the player in the list (type a part of the name) and press **Prítomný** beside the name. The button turns green
   and shows the time of arrival. Nothing asks for a confirmation, and the player gets no message.
2. A wrong tick: press the button again and the mark is gone.
3. **Prítomní X / Y** above the list says how many of all active players are here, whatever the search and filters show.
4. The filter **Prítomní aj neprítomní** can show **Len prítomní** or **Len neprítomní**; the second one is the list of
   people to call before a category starts.

Only present players count in a category and start in it ([starting a category](admin-division-stages.md)). Someone who
comes after the start is ticked here, then taken into the next phase or [placed by hand](#place-a-left-out-player-by-hand) into a group
([late arrivals](divisions-and-groups.md#when-something-goes-wrong)).

- Two organisers can tick at the same time; the first time of arrival stays.
- A player you add with **Pridať hráča** is present at once, because they stand in front of you; press the button to take
  the mark back. Players from the QR code and from an import are not present until you tick them.
- A waiting or withdrawn player has no button. Accept a waiting player first, then tick them; accepting does not mark them.
- Taking the mark back after the player's category has started changes no group and no match. Someone who leaves the
  tournament is withdrawn instead ([withdraw](admin-withdraw-player.md)).
- Only the organiser's console shows who is present. The referee, buffet and public pages do not.

## Add a player
1. Press **Pridať hráča**; the cursor starts in **Meno a priezvisko**.
2. Fill in name, age (4 to 100) and sex. Phone and email are optional.
3. Under 16, tick **Mám súhlas zákonného zástupcu**; the form does not save without it.
4. Press **Pridať hráča**. The player joins the pool without a division and is marked present. If the tournament is full and the waitlist is on, the player goes to the waitlist instead, and the notice says so.
5. A same name, age and sex as someone listed is marked as a possible duplicate; the player is saved either way. Two different people can share all three; such a pair can be left alone.

6. **Osobný odkaz hráča …** opens with the player's personal link as a QR code and as text. Let the player scan it with
   their phone, or press **Kopírovať odkaz** and send it to them. **Odkaz a QR** in the player's row
   [shows it again](#show-a-players-link-odkaz-a-qr) at any time.

## Show a player's link: "Odkaz a QR"
Every player has [their own page](player-page.md), which opens only from their personal link. When a player asks for it
(they came from an [import](admin-import.md), whose result shows no links, or they lost the link or changed the phone):
1. Find the player and press **Odkaz a QR** in their row.
2. Let the player scan the QR code, then press **Hotovo**. The link they had before keeps working.

- It works for waiting and withdrawn players too. A player whose data was deleted has no link.
- **Tento odkaz sa nedá zobraziť**: the server has no copy of this link, because the player was added before this action
  existed or the server's key was changed. Press **Nový odkaz** there; that is needed once.
- A player cannot get the link or find their page by name; they ask at the desk. Only the console shows links, and the
  audit log says who showed or made one and for which player, never the link.

## Replace a player's link: "Nový odkaz"
Use it when somebody else has the player's link, or when the link cannot be shown.
1. Press **Nový odkaz** in the player's row and confirm with **Vytvoriť nový odkaz**. The old link stops working at once: a
   phone that still has it says that the link is not valid.
2. Let the player scan the new QR code.

If the first answer got lost on the way, the screen says that the change is saved; **Odkaz a QR** then shows the link.

## Show a nickname in public
Both forms have the tick **Zobraziť meno hráča verejne** (REG-008), ticked for a new player. Untick it and type a
**Prezývka** (2 to 30 characters): the public pages and the TV then show only the nickname. The referee, buffet and
console screens show the real name with the nickname after it; exports and diplomas keep the real name. A nickname that
another player uses, that equals another player's name, or that holds a word of the open-source lists of offensive words (Slovak, Czech and English; see `packages/rules/vendor/nickname-words/README.md`) is refused at the box. Nicknames saved before that check stay as they are. Tick it
again and save to go back to the real name; the nickname is then deleted.

A closed line, **Nezvyčajné prezývky**, counts nicknames that do not look like normal ones (no vowel, many consonants or
the same character in a row, more digits than letters). Open it to see why, and press **Upraviť** to change one. It
blocks nothing and goes away once the nickname changes. Withdrawn players do not count.

## Players who share a name
A closed line, **Hráči s rovnakým menom**, counts the players who share a name, ignoring case, accents and extra spaces, whatever their age and sex. Open it to see them with age, sex, division and registration time. Press **Upraviť** and change the name, for example to `Martin Tóth ml.`; the line goes away once the names differ. Nothing is changed or blocked by itself. Withdrawn players do not count.

## Edit a player
Press **Upraviť** in the row, change what you need and press **Uložiť zmeny**. Only changed fields are saved.
Editing never changes the division, and a given age or sex cannot be cleared. Lowering the age under 16 asks for no new consent.
A player whose age and sex were removed after the event can still be edited (for example renamed); a phone or email left as it is is never refused, even with spaces around it. The audit log names the admin who saved the change.

## Off, Klub and SSTZ
Every row has a toggle with three states (ADM-022). Only organisers see it; no public page, TV or export shows it.
- **Off:** a normal player.
- **Klub:** a club player. They play their group normally but never advance; see [Club players](#club-players).
- **SSTZ:** a player registered with the table tennis association. They play only in the SSTZ categories, separate from the normal
  ones, and advance as usual. When no SSTZ category is started, they do not play.

**To or from SSTZ** the player leaves their category and group, and their matches that were not played are deleted. The
toggle asks first: **Zmeniť na SSTZ** goes on, **Zrušiť** leaves everything as it is. The
attendance tick stays. It is refused once the player has played, when their group would keep fewer than 2 players, and once the
category's bracket is confirmed. A withdrawn player cannot be switched to or from SSTZ.
A player cannot be moved by hand into a category of the other kind; change their state first.

The filter **Off, Klub aj SSTZ** in the toolbar shows one state only, and the footer counts all three (**Off: N**, **Klub: N**,
**SSTZ: N**). An import sets the state from its fourth cell, see [admin-import.md](admin-import.md).

## Club players
Choose **Klub** in a player's row to mark them as a registered club player (ADM-018), **Off** to unmark them.
- A marked player under 18 is counted in and started into an adult division of their sex (one for ages 18 and
  over; after **Deti** 0–18 that is the one starting at 19), never into the children's division. A marked adult
  stays where their age fits.
- In the group they play and are ranked normally; the public standings show **MIMO POSTUPU** next to their name.
- At qualification they are skipped: the next player takes the spot. They never play the bracket and get no placing
  or diploma.
- The change is audited without the name. It can be made until the division's bracket is confirmed; after that the
  toggle says **Po potvrdení pavúka sa to už zmeniť nedá.**
- The list marks a club player with a small **Klub** badge next to the name (ADM-019 item 1), for organisers only.

## Closing and failures
- **Zrušiť**, **Zavrieť formulár** or Escape close the form; unsaved changes ask first.
- **Nie je spojenie so serverom.** The player may or may not be saved. Press the button again with the same details:
  the player is saved once. If you change the details first, the form asks whether the player may already be saved, so you can check the list.
- **Skontrolujte označené polia.** Correct the named field, then save again.

## Move several players
1. Tick players, or **Vybrať všetkých zobrazených hráčov**; the selection survives search and filter, and the bar counts all of it. Only active players have a tick box: a waiting player is accepted first ([review](admin-review-waiting.md)).
2. Pick **Presunúť do kategórie…** and press **Presunúť vybraných**. A category that has started (**Začatá**, or its group matches running) asks for a group. A player with a played or running match cannot move; a refusal says that nobody moved.

## Place a left-out player by hand
For a player who is here but was not drawn: they came late, fit no category, or were missed (DIV-014). The normal way for
several late players is still **Vytvoriť ďalšiu fázu**; this is the way past the draw. The app never does it by itself.
1. Tick the player as **Prítomný**, if they are not yet.
2. Set **Filtrovať podľa zaradenia** to **Bez kategórie** (or **Bez skupiny**) and tick the player's box.
3. Pick the category. If it has started, pick one of its groups too; press **Presunúť vybraných**.

What happens then:
- A category that has not started keeps the player as moved by hand and draws them at its start.
- In a started category the player becomes the last one of the group. Nobody else changes place. Before **Začať zápasy** no
  match is made yet; after it, the player's matches against the group are created at once.
- The age range and the sex rule do not stop a move by hand, and the groups may become uneven.
- A category in its play-off or finished takes nobody. If one ticked player is refused, none is moved.
