# Playoffs

**What it is for.** Taking the best players of each division's groups into a single-elimination bracket with a
match for third place, and fixing the final places 1 to 4. Each division has its own bracket and finishes on its
own. Everything is on the console section **Pavúk** (`/admin/t/<id>/bracket`), one division at a time.

## Step by step, for each division
1. **Wait for the group matches.** While some are unfinished the preview says **Predbežné poradie** and how many are
   left; the bracket cannot be confirmed yet.
2. **Set how many go through.** Under **Koľko hráčov postupuje**, choose **Z každej skupiny** (2 per group by default)
   or **Spolu za kategóriu** with a total, and press **Uložiť pravidlo**. For a total the panel suggests a power of two
   (8, 16, …) so the bracket needs no byes.
3. **Check the qualifiers.** The green line **Hranica postupu** follows the last player who goes through. A club
   player ([admin-players.md](admin-players.md#club-players)) keeps their place in the group but never goes through:
   the next player takes the spot, and a group with too few other players leaves the spot empty.
4. **Settle a tie for the last spot**, if the flashing orange notice **Zhoda o posledné miesto čaká na rozhodnutie**
   shows: choose a match, a mini round-robin or a draw, and press **Potvrdiť rozhodnutie**. Decider matches are played
   like any match.
5. **Draw the seeds**, if **Hráči z rôznych skupín majú rovnaké poradie** shows: press **Vylosovať nasadenie**.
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

## Straight to the bracket
A division of 2 to 5 players whose **Malá kategória** choice is **Rovno do pavúka** plays no groups (DIV-005 item 4).
1. Start it on the divisions screen (**Spustiť kategóriu**). The confirmation says no groups are made; registration stays open.
2. Press **Otvoriť pavúk** on its card. With no group results the seed order is a random draw: press **Vylosovať
   nasadenie**. The draw is written to the audit log; **Vylosovať znova** draws a fresh order until you confirm.
3. Check **Poradie nasadenia** and the bracket. Seed 1 meets the lowest seed; pick **Voľné žreby** or **Predkolo** as for any
   bracket. With 4 or 5 players there is a third-place match; with 2 or 3 there is none.
4. **Výmena nasadenia**: pick two seeds and press **Vymeniť nasadenie** to swap their players (to give a player the
   bye, swap them with the seed that has it). Each swap is audited.
5. **Potvrdiť pavúk** creates the matches. Swaps still work after it, until a bracket match starts or is finished;
   then the screen says **Pavúk je zamknutý** and the server refuses a swap (409 `MATCH_LOCKED`). If that match goes
   back to not started and no other bracket match has started, swaps work again.
6. A player who joins or leaves after the draw: draw again before confirming.
7. A division that has grown to 6 or more players since the choice was saved starts into groups as usual; the start
   clears the choice.

## Not built yet
- The screen to force a group stage complete (#428).
- The live match and the finalists' paths highlighted on the public bracket (#440); the bracket on the TV (#439).
