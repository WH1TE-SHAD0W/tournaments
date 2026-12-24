# Playoffs

**What it is for.** Taking the best players of each division's groups into a single-elimination bracket with a
match for third place, and fixing the final places 1 to 4. Each division has its own bracket and finishes on its
own. Everything is on the console section **Pavúk** (`/admin/t/<id>/bracket`), one division at a time.

## Step by step, for each division
1. **Wait for the group matches.** While some are unfinished the preview says **Predbežné poradie** and how many are
   left; the bracket cannot be confirmed yet.
2. **Set how many go through.** Under **Koľko hráčov postupuje**, choose **Z každej skupiny** (2 per group by default;
   one group sends [everyone or at least 4](#a-division-of-one-group-with-or-without-a-bracket)) or **Spolu za kategóriu** with a total, and press **Uložiť pravidlo**. For a total the panel suggests a power of two
   (8, 16, …) so the bracket needs no byes.
3. **Check the qualifiers.** The green line **Hranica postupu** follows the last player who goes through. A club
   player ([admin-players.md](admin-players.md#club-players)) keeps their place in the group but never goes through:
   the next player takes the spot, and a group with too few other players leaves the spot empty.
4. **Settle a tie for the last spot**, if the flashing orange notice **Zhoda o posledné miesto čaká na rozhodnutie**
   shows: choose a match, a mini round-robin or a draw, and press **Potvrdiť rozhodnutie**. Decider matches go into
   the table queues at once and are played like any match. A tie inside one group (**Zhoda v skupine čaká na rozhodnutie**) is settled the same way.
5. **Draw the seeds**, if **Hráči majú rovnaké poradie** shows: press **Vylosovať nasadenie**.
6. **Pick the mode.** **Voľné žreby** (the best seeds skip the first round) or **Predkolo** (the lowest seeds play a
   preliminary round). **Zobraziť počet zápasov** shows how many matches each player would play.
7. **Confirm** with **Potvrdiť pavúk**. The bracket's matches are created, the division moves to **Play-off**, and the
   first pairings go into the table queues. From here on the qualifiers, seeds and mode are fixed.
8. **Let it play.** Each finished match moves its winner on by itself; the semi-final losers meet for third place.
9. **Complete the division.** When the final and the third-place match are decided, **Konečné umiestnenia** lists places
   1 to 4. Press **Dokončiť kategóriu** and confirm. The places are fixed and feed the exports and the diplomas
   ([exports-and-diplomas.md](exports-and-diplomas.md)). A division cannot be moved to completed any other way while its
   places 1 to 4 are not fixed: the server refuses it (BRK-006).

Every label, state and refusal: [admin-bracket-preview.md](admin-bracket-preview.md).

## What the screen shows
The division picker, the qualifier rule, the list of qualifiers in seed order with the cut line, the tie and seed
draw notices, the bracket drawn in the chosen mode with the third-place match (**O 3. MIESTO**), and once confirmed
the final placings. The public **Play-off** tab draws the same bracket for spectators
([dashboard-and-tv.md](dashboard-and-tv.md)).

## When something goes wrong
- **Confirm is off.** The line beside it says why: unfinished group matches, a tie or seed draw to settle, deciders
  still playing, or fewer than two qualifiers.
- **Postupujúci alebo nasadenie sa medzitým zmenili.** A result changed since you opened the preview. Check it and confirm
  again.
- **A group match can never be played** (a player left, a table problem). Forcing the group stage complete with a
  walkover or a cancellation has no screen yet (#428); a withdrawal turns the player's unplayed matches into walkovers
  ([admin-withdraw-player.md](admin-withdraw-player.md)).
- **A playoff score was wrong.** The referee corrects it with **Opraviť skóre** before the division is completed. If the
  winner changes, the sheet first shows the change and asks to confirm it. On confirm the later bracket matches that
  have not started get the new players (a called match leaves its table and is dealt again). When a later match has
  already started or finished, the referee's correction is refused: the admin makes it, and on confirm that match is
  played again (its sets are removed, its row stays) and the final places are cleared until it is replayed.
- **Výsledok pavúka sa medzitým zmenil.** A result was corrected before you completed the division. Check the places and
  complete again.
- **Náhľad pavúka sa nepodarilo načítať** or **Umiestnenia sa nepodarilo načítať**: press **Skúsiť znova**.

## A division of one group: with or without a bracket
A division of one group can end with a bracket or with its group standings (DIV-005 items 4 to 6, BRK-001 item 4). A
division of two or more groups always has a bracket.
- **Automatic**, until the organiser chooses: no bracket with fewer than 6 players in the group (withdrawn players do not
  count), a bracket from 6.
- **On or off**: the organiser's choice, which can change until the bracket is confirmed or the division is completed,
  also after the groups are locked. Switching the bracket on clears places already fixed from the standings. Set it with
  the switch **Play-off aj pri jednej skupine** in the division's rules window (**Kategórie** → **Upraviť pravidlá**);
  after the start that switch is the only thing the window still changes. With several groups it has no effect. The
  confirmation of the start says whether a playoff follows and how many advance.
- With fewer than 4 players who can go through (not withdrawn, not club players) there is never a bracket.

**With a bracket** every player of the group who can go through advances, so the standings show no cut line. To send
fewer, choose a number from 4 instead of **Všetci** under **Koľko hráčov postupuje**; a smaller one is refused, and the usual 2 per group counts
as everyone.

**Without a bracket** nobody goes through, so the public standings mark no one and show no cut line:
1. Open it in **Pavúk**. Instead of the bracket the screen says **Kategória bez pavúka**; a bracket cannot be confirmed
   for it, and the division never moves to the playoffs.
2. Unplayed group matches can be forced as for any division (walkover or cancel).
3. When every group match is done, **Konečné umiestnenia** shows places 1 to 4 from the group's standings (a fifth
   player gets no place). Players the ranking cannot separate share a place.
4. **Dokončiť kategóriu** stores the places and completes the division. They feed the results and the diplomas of the
   top three as usual.

## Not built yet
- The screen to force a group stage complete (#428).
- The live match and the finalists' paths highlighted on the public bracket (#440); the bracket on the TV (#439).
