# Admin: the bracket preview

The bracket preview shows who goes through to the playoffs, the bracket in both modes, and lets you confirm it. Open it
from the console section **Pavúk** (`/admin/t/<id>/bracket`). Pick the division in the filter; each division has its own
preview and its own confirmation.

## The division cards
The section opens with a card per division (**Play-off pavúk**). Each card shows the division's stage and its play-off
state: **Čaká na skupiny** while group matches are still to be played, **Pripravené** once the group stage is complete
(the preview can draw the bracket; a tie or a seed draw may still wait there), **Nedá sa vygenerovať** when the groups
are done but the qualifiers cannot make a bracket (the preview says why), **Vygenerované** once the bracket is
confirmed, with the first-round pairings (**Zápas 1**, **Zápas 2**, …; a slot not known yet says **Zatiaľ neznámy**; if the pairings cannot be read, the card says so).
- **Otvoriť skupiny** opens the groups board of that division (`/admin/t/<id>/groups?division=<division>`).
- **Otvoriť pavúk** opens the preview below for that division (`?division=<division>` in the address) and scrolls to
  it, also while the bracket is not ready: the preview says what it waits for. The bracket is drawn and confirmed only
  in the preview, never from a card.

## How many go through
A division of **one group** with a bracket (DIV-005, BRK-002 item 4) has one list instead: **Všetci** (the default)
or a number from 4. With **Všetci** everyone who can advance does, and no cut line is drawn. A player you place
into the group later is covered by **Všetci** too; a number you chose stays as it is.
Several groups work as follows.

- **Koľko hráčov postupuje** sets the division's rule. Under **POSTUPUJÚ** choose **Z každej skupiny** (the default, 2
  per group) or **Spolu za kategóriu**, type the number under **POČET POSTUPUJÚCICH** and press **Uložiť pravidlo**.
- Per group, the number goes up to the size of the largest group; a total goes up to the players in the groups. The
  line under the fields says the limit; a number outside it is refused before it is sent.
- For a total the panel suggests a number: the largest power of two (4, 8, 16, 32, …) not above the players in the
  groups, so the bracket needs no byes or play-in. Switching to **Spolu za kategóriu** fills it in, unless a total is
  already saved (the saved number stays). The line **Odporúčané: 8** says it, and while another number is typed
  **Použiť 8** puts the suggestion back. It is only a suggestion: any other total, 6 for example, saves as typed and
  the bracket gives byes or a play-in as usual. The suggestion counts every player in the groups, a withdrawn one too.
- A total fills whole positions first: 15 players in 3 groups of 5 with a total of 8 take the top 2 of each group and
  the best 2 third-placed players (3, 3, 2).
- After the save the list, the cut line and the bracket below show the new rule.
- If the save is refused, the typed rule stays and the panel says why: the number is over the server's limit (a withdrawn
  player does not count for it), the playoff has already begun, or the server did not answer (press **Uložiť pravidlo**
  again).
- Once the bracket is confirmed, or a decider for the last spot has created its matches, the rule is shown but cannot
  change.

## The qualifiers and the cut line
- **Postupujúci a hranica postupu** lists the players who go through, in seed order (**Nasadenie 1** first). Each is
  marked green with **Postupuje**.
- A green line, **Hranica postupu**, follows the last of them, with how many go through (no line when everyone advances).
- **Preskočení** (ADM-019 item 4): for each group with a club player who would have gone through, a row lists that
  player and the one who moved up in their place (`Peter Horváth → Tomáš Novák`). When the group has too few other
  players, the row says **miesto zostáva prázdne** and the spot stays empty. With a total for the division the
  player who moved up can come from another group.
- Players tied for the last spot are below the line, marked orange with **Zhoda o posledné miesto**.
- Under the list, each group says how many of its players go through, and how many still wait on a tie.
- A seed shown as **Nasadenie 5–6 · rozhodne los** means players who all go through are level; see *The seed draw*.

## A tie for the last spot
- While the tie is open, a flashing orange notice says **Zhoda o posledné miesto čaká na rozhodnutie**. It stops
  flashing if your device asks for reduced motion.
- Tap it: the **Rozhodnutie zhody** panel opens with the tied players.
- Choose how the spot is decided and press **Potvrdiť rozhodnutie**:
  - **Zápas o postup**: the tied players play a match; the winner goes through.
  - **Minikolo každý s každým**: the tied players play each other; the best goes through. If only the players
    who miss out are level at the end, the tie is decided. If the level players all go through, the seed draw orders them.
    If a spot is still open, those already placed clear keep their place, and you choose again only for the players still level.
    Check the scores of the first round before you choose again: once a match of the next decider has started, a
    correction that would change who plays in it is refused. Before that you only confirm it, and the next decider stops
    counting.
  - **Žreb**: the server draws at once who goes through. The result is shown under the list and written to the audit log.
- Match deciders go into the table queues at once, each to the table that will be free soonest when both players
  are free, ahead of the bracket and
  group matches that still wait for a queue. Matches already in a queue keep their places. If every queue is full, a
  decider gets the next free place. With tap-to-confirm on, it waits in the list you confirm.
- You can move a decider to another table like any match. Until the deciders are played the panel says so, and the
  bracket cannot be confirmed.
- If the tie changes before they are played (a player is withdrawn or marked as a club player, or a result of the
  group or of an earlier decider is corrected), the old deciders leave the queues by themselves. Choose a decider for the new tie.
- Once every match of the decider has a result, or the draw is made, the result stands. A player you withdraw or mark as
  a club player afterwards is taken out of the order, and the others keep it: the winner stays through, and if the winner
  leaves, the next one takes the place. You choose again only for players who are still level for a spot.
- A club player is never in the tie, and never in a decider match in a queue.
- If the tie waits on a tie inside a group first, the panel says so and offers no choice yet.

### A tie inside one group
It is rare: players of one group are level on everything, and only some of them go through.
- The notice says **Zhoda v skupine čaká na rozhodnutie** with the group's name. The panel and the choices are the same
  as above. The tied players are marked orange with **Zhoda o postup**.
- With such a tie in more than one group, the panel lists each with its own choice. You can decide them, and play them,
  at the same time.
- A match is for two players, a mini round-robin for three or more.
- The decider orders the tied players: the first takes the best of the places they share, and its seed. The group table
  still shows them on the same place, but lists them in the decided order, so the line falls between them.
- If a mini round-robin leaves players level again, choose again for those still level across the line. If they all go
  through, the seed draw orders them.
- The result is shown under the list, for example **Skupina A: o zhode rozhodol žreb. Postup: …**
- A decided order also stays when one of the tied players is withdrawn or marked as a club player.
- It stays when you change how many go through. Once a decider has created matches, that number cannot change.

## The seed draw
When players of different groups are level on everything, **Hráči majú rovnaké poradie** appears. The same happens
when level players of one group all go through, which is rare. The group table still shows them level. The button can
also appear while another tie waits for your decision; you can press it first.
Press **Vylosovať nasadenie**: the server draws their order and writes it to the audit log.

## The two modes
- **Voľné žreby** (the default): the best seeds skip the first round. The seeds with a bye are listed under the bracket.
- **Predkolo**: the lowest seeds play a preliminary round; the main bracket is smaller.
- The bracket is drawn as the same tournament sheet the public **Play-off** tab and the TV show (#1054): a box per slot,
  elbow lines into the next round, the draw positions numbered 1 to N down the left. Above each pair is its match
  number (**ZÁPAS N**; the final is **O TITUL** with the trophy); each box shows the seed and name, or **Víťaz zápasu N**
  for a slot a winner fills. The third-place match, **O 3. MIESTO**, is at the bottom, under the final. On a phone the
  sheet scrolls sideways.
- **Zobraziť počet zápasov** shows how many matches each player would play (fewest to most). The counts are the same in
  both modes, so they are shown once, with a note saying so.

## Confirm
- **Potvrdiť pavúk** asks first, in a dialog, with the chosen mode. **Potvrdiť** creates the bracket's matches and puts the
  known pairings into the table queues. After that the qualifiers, seeds and mode cannot change.
- While Confirm is off, the line beside it says why: group matches still unfinished, a tie or a seed draw to settle,
  deciders still playing, or fewer than two qualifiers.
- **Postupujúci alebo nasadenie sa medzitým zmenili.** Something changed since you opened the preview. Check it and
  confirm again.

## Unplayed group matches
The bracket opens only when every group match of the division is finished. Until then **Ukončenie skupinovej fázy**
appears under the notice, with **NEDOHRATÉ ZÁPASY SKUPÍN** and how many are left, and lists each unplayed match: its
group, round, the two players, its state (**NAPLÁNOVANÝ**, **VYVOLANÝ** or **HRÁ SA**) and its table.
- **Kontumácia · vyhráva …** records the match as a walkover for that player (the sets needed, no points). The dialog
  **Zaznamenať kontumáciu?** names the winner and the opponent; **Potvrdiť kontumáciu** saves it.
- **Zrušiť zápas** cancels the match; it counts for neither player. The dialog **Zrušiť zápas?** asks first.
- **Späť** closes either dialog without saving.
- A match in play has no buttons (**Hrá sa: ukončí ho rozhodca alebo prevzatie.**): its referee finishes it, or you take
  it over first.
- **Zápas sa medzitým zmenil.** Someone changed the match since the list was read; the list reloads, check it and try
  again. **Zápas sa už začal alebo skončil …** means it can no longer be forced; the list reloads.
- If the answer does not arrive, the dialog stays open; pressing the button again sends the same request, and the server
  does not apply it twice.
- After the last one, **Všetky zápasy skupín sú ukončené. Náhľad pavúka je otvorený.** The list disappears and the
  qualifiers and the bracket follow the group results.

(BRK-001 items 1 and 2: `apps/web/src/features/playoffs/UnplayedMatchesPanel.tsx`; the server answers
`GET .../unplayed-matches`, `POST .../unplayed-matches/:matchId/walkover` and `POST .../unplayed-matches/:matchId/cancel`.)

## States
- **Predbežné poradie**: group matches are unfinished (the count is shown); the list may still change and the bracket is
  not shown yet.
- **Kategória nemá zamknuté skupiny**: there is nothing to preview yet.
- **Pavúk je potvrdený**: the bracket exists; the preview offers no confirmation.
- **Náhľad pavúka sa nepodarilo načítať**: press **Skúsiť znova**.

## Final placings and completing the division
Once the bracket is confirmed, **Konečné umiestnenia** appears under it.
- While the final or the third-place match is unfinished, it says which one, and **Dokončiť kategóriu** is off.
- When both are decided, places 1 to 4 are listed with full names. Without a third-place match (fewer than four
  qualifiers) the loser of the match before the final is 3rd and nobody is 4th; with only a final there are places 1 and 2.
- **Dokončiť kategóriu** asks first, in a dialog. **Dokončiť** fixes the places and moves the division to completed; they
  feed the results export and the diplomas and do not change after that.
- **Výsledok pavúka sa medzitým zmenil.** A result was corrected since you looked. Check the places and complete again.
- If the answer does not arrive, the dialog stays open; pressing **Dokončiť** again sends the same request, and the server
  does not apply it twice.
- **Umiestnenia sa nepodarilo načítať** means the places could not be read, not that they are undecided: press
  **Skúsiť znova**.

(BRK-002 items 1 and 2, BRK-003 item 1, BRK-004 items 1 and 3, BRK-006 item 1: `apps/web/src/features/playoffs/`; the server answers
`GET /api/admin/playoffs/:divisionId/qualifiers`, `PUT .../qualifiers-rule`, `GET .../bracket-preview`, `POST .../tie-decider`, `POST .../seed-draw`,
`POST .../bracket`, `GET .../placings` and `POST .../complete`.)
