# Referee: the match list and starting a match

For the referees at the tables (SCO-002, SCO-003, SCO-007). Sign in with the shared referee PIN first.

**The list.** It shows every match you can score, grouped by table. On each table the next matches
come first: a called match, then the queued ones. Matches with no table are at the bottom.

- **Called** (VYVOLANÝ): the players of this match have been called to the table. The referee has not
  started it yet.
- **In the queue** (V RADE): waiting behind the called match.
- **In play** (PREBIEHA): started on a phone. The referee's name is shown.
- **Lock expired** (ZÁMOK VYPRŠAL): in play, but the phone that held it has gone quiet. You cannot
  take it over from this list yet.
- **Your match** (TVOJ ZÁPAS V HRE): the match this phone started. Tap it to carry on.

A player who chose a nickname is shown as **Jakub Kováč · *Kubo***: the real name, then the nickname the public pages and the
TV show instead. The scoring screen and its questions show both too.

The list updates by itself when a match changes on another phone. If the connection drops, the badge
"Bez pripojenia" shows and the list is fetched every 3 seconds until the connection is back.

**Starting a match.** Tap a called or queued match, then:

1. Type your name (1 to 40 characters). The name is saved on the match and remembered on this phone. Once the
   match has started, the name is public: the public site's table data and the TV show it with the match (SCO-003
   item 3). Before the start, and for matches still waiting in a queue, no referee name is shown.
2. Set the sides as the players stand at the table: the left column is your left (**VĽAVO**), the right
   column your right (**VPRAVO**). Player A starts on the left; **Vymeniť strany hráčov** (the arrows between
   the columns) swaps them (SCO-015).
3. Circle who serves first: tap the **PODANIE** circle under that player. Neither circle is filled at first, and
   **Začať zápas** stays greyed out until one is.
4. Tap **Začať zápas**. The sides are saved with the match: the scoring screen, the public site and the TV show
   the players on the same sides, and they change sides after every finished set (an undo that reopens a set
   changes them back), and in the deciding set once more when a player reaches 5 points.

If another phone has already started the match, or the table or a player is busy elsewhere, the
match is not started, the sheet closes and the list says why. If the server's answer does not arrive,
the sheet stays with your name; tap again and the same start is sent, so the match starts only once.

**Scoring a match.** Open a match that is in play on this phone. Two big panels show the players.
Each panel shows the player's name at the top, the sets won (**SETY**), and the points (**BODY**) as a number that
fills the panel, so the score reads from across the table; a two-digit score shrinks to fit. There is no separate set
line above the panels: the sets won are on each panel (SCO-005).
Tap a player's panel to add one point to that player. Each tap is sent in order and counted once:

- A point shows at once with a dashed "+1 čaká" mark. It is saved when the server has answered; only
  then the number is final.
- If the answer does not arrive, the same point is sent again and the screen says it is not confirmed yet.
  Wait for it: do not tap again to "fix" it.
- If the server refuses a point, the screen says why and the point does not count. If the score changed
  on another phone (the server's score is shown), wait for the score to refresh before you tap again.
- If another phone has taken the match over, or the server says the match cannot be scored now, the
  panels stop and the screen says so. Go back to the list. Points still waiting then do not count, and
  the screen says how many.
- If no answer comes for 30 seconds, the screen asks you to call the desk. The point is still sent again
  in the meantime, and it counts once.
- If the referee session ended, the screen says so; tap "Rozumiem" and you are sent to the PIN page.
- When a set is finished by the scoring rules, no more points are added. The question to confirm the set
  opens by itself (see below).

**Undo** (the **Späť** button under the panels) takes back the last point. It is on when the score is
confirmed and no point is waiting. It stays on after a set is finished or the match is won, so a wrong last
point can still be taken back. While the undo waits for the server, the panels and Undo are off and the
screen says so. If there is nothing to take back, the screen says "Nie je čo vrátiť." If the order of the
points is not known, the screen says so and the desk corrects the score. When the last set was
confirmed, the first Undo reopens that set (its score is shown again); the second Undo takes back its last point.

Leaving the screen with points or an undo still waiting asks first: "Odísť z obrazovky?". If you leave, those
points do not count; "Zostať" keeps you on the screen. Reloading or closing the page asks the browser's own
question. After a reload, the score is the server's: check it before you carry on.

**Who serves.** The panel of the player who serves shows the PODÁVA mark. It changes every 2 points, and from 10:10 on after every point; the other player serves first in the next set. The mark follows your taps and Undo.

**Times.** Under the panels, ČAS AKTUÁLNEHO SETU is the time since the current set started, and ČAS ZÁPASU the time since the first set started. Both count from the server's times, not from this phone's clock, so a wrong phone clock does not change them. They show a dash until the server has the start.

**Finishing a set.** When a set is finished, the question "Potvrdiť ukončenie setu" opens by itself, once the
server has the last point. It shows the set number, both names and the points. The question never opens
for a point that is still waiting.

- **Potvrdiť ukončenie setu** stores the set and opens the next one at 0:0. While the server answers, the
  panels and Undo are off and the question says it waits. If the answer does not arrive, the same
  confirmation is sent again and the set is stored once.
- **Pokračovať v hre** closes the question and keeps the set open: no point is added past the finished
  score, and Undo still works. The button **Potvrdiť ukončenie setu** under the score opens the question again.
  It does not open by itself again for the same score.
- The question starts on **Pokračovať v hre**, so a quick tap does not confirm by accident. Confirm is off for
  a moment after the question opens.
- If the server refuses the confirmation, the screen says why and the set stays open. When the set that wins
  the match is confirmed, the screen says the match is won.

**Finishing a match.** When the sets are won (2 of 3, 3 of 5, 4 of 7), the deciding set is confirmed first, then
the question **Potvrdiť výsledok zápasu** opens by itself. It shows both names, the sets won and the points
of every set, the deciding one included.

- **Potvrdiť výsledok** stores the result and takes the match off the list: the screen goes back to the list and
  says the match is finished and its result is stored. While the answer is missing, the question says it waits and
  the buttons are off; after 30 seconds it asks you to call the desk, and the same result is sent again.
  In the playoffs, the stored result also moves the winner into the next bracket match (and a semi-final loser
  into the match for third place); that match joins a table queue once both its players are known.
- **Pokračovať v zápase** closes the question and keeps the match open: Undo still works, and the
  button **Potvrdiť výsledok zápasu** under the score opens the question again.
- If the server refuses the result, the screen says why and the result is not stored. Only a server answer that
  shows the match finished says that it is stored.

- **Kontumácia** (on the start sheet of a match that has not started): choose the player who did not come, check the
  name, and confirm. The other player advances, and no points are written. If the send gets no answer, the choice stays
  and **Odoslať znova** sends the same record again.
- **Časovač nedostavenia** (on the start sheet of a called match): it counts down to the time the server set. When it runs
  out, the screen says so and **Zaznamenať kontumáciu** opens the walkover question. You do not start the timer.
- **Nahlásiť problém** (on the scoring screen): choose injury, dispute or table problem, check the name, and send it to
  the organisers. There is no note field. A match that is over cannot be flagged.

- **Oddychový čas** (in each player's row under their panel, when no point waits): asks **Spustiť oddychový čas** for
  that player, then starts a one-minute countdown that fills the phone and names the player whose timeout it is
  (**Oddychový čas: <name>**). **Ukončiť oddychový čas: <name>** ends it early. When
  the minute is over the screen goes back to scoring by itself. The countdown runs on the server's clock, so a phone
  clock that is minutes off does not change it. Each player has one timeout per match: once used, their button is
  greyed (**Oddychový čas využitý: <name>** to a screen reader), and tapping it asks **Vrátiť oddychový čas** to give it back (SCO-009).
- **Žltá karta** and **Červená karta** (in the same row): each asks a confirmation naming the player. A yellow card
  changes nothing but shows in colour on the phone, the Tables tab and the TV; tapping it again takes it back. A red
  card ends the match at once as a walkover for the opponent, whom the confirmation names, and returns to the list
  (SCO-016). A red card cannot be taken back here; an admin corrects the result if needed.
- **Zaznamenať odstúpenie** (on the scoring screen, in play): choose the player who retires. The other player is
  shown as the winner before you confirm; the sets and points so far stay recorded. On success the list says the
  retirement is recorded. If the send gets no answer, the choice stays and **Odoslať znova** sends the same record again.
- **Prevziať zápas** (on the list, or on the scoring screen when another phone holds the match): after the
  confirmation, type your name and take the match over. The other phone is stopped at its next tap and says that
  another phone took the match over; it can go back to the list.

**Opraviť skóre (SCO-012).** A finished match can still be corrected while its stage is open. Its games are in the list
under **Dokončené zápasy**, with the sets won. Tap **Opraviť skóre** on the match, choose the set, change its points
(whole numbers from 0 to 30), type your name and tap **Uložiť opravu**. The list says the correction is saved, and
the match shows the new result. Each correction is recorded with your name, the time, and the old and the new sets.

- A correction is refused once the admin has finished the stage (the group stage, or the playoffs for a playoff match).
  The screen then says the correction is not possible, and the list is read again.
- If the answer does not come, the screen keeps what you typed and **Odoslať znova** sends the same correction again.
  A correction that was already saved is not saved twice.
- If the correction changes who advances, the sheet first shows the effect and asks you to confirm it.
- If other matches already rest on the result (a tie decider, or a bracket match that has started or finished) and the
  correction would affect them, it is refused: the screen says so and keeps what you typed.

**Offline taps (SCO-013).** A tap is shown at once and counts on the phone, but the server counts it only when
it answers. While taps wait for the server, the scoring screen shows the badge **Offline · bez synchronizácie** and
the line that says how many points wait for the server's answer.

- The waiting taps are kept on this phone, so a reload keeps them and the badge. They are sent again one at a time,
  in the order you tapped, each with the same request id, so the server counts each point once. The badge goes when
  every waiting tap is confirmed.
- The badge shows only when the phone is offline, a send has failed, or taps were kept over a reload; a normal tap
  that the server is answering shows only the pending line.
- If you leave the screen with taps waiting (**Odísť**), they are not lost: they stay on this phone, and they are sent
  when this match is opened again on this phone. The question says so before you leave.
- Signing out sends the waiting taps first; what still could not be sent is discarded and you see **Niektoré akcie sa
  nepodarilo odoslať, preto boli zahodené. Skontroluj skóre zápasu.** If the session ended without a sign-out (the
  admin changed the PIN, the 12 hours ran out), the waiting taps are dropped when the PIN screen opens, with the same
  warning: they are never sent under the next sign-in (SCO-013 items 5 to 7).
- If the match was changed meanwhile (the admin edited it, or the server refuses the tap as out of date), the waiting
  taps are dropped, the screen shows the server's score and the warning **Zápas sa medzitým zmenil.** (or the
  conflict warning that says the last point did not count). Check the score and tap again.
- A conflict that says the last point may or may not have counted (the answer was lost before) shows **Nevieme, či sa
  posledný bod započítal. Skontroluj skóre.** Look at the score before you tap on.

**After a reload or a lost connection (SCO-013, LIV-005).** The scoring screen rebuilds from the server's state: the
score, the sets, who serves, and a timeout that is still running. A running timeout counts down again from its end
and still names its player, also on a phone that took the match over.
When the connection is back, the screen reads the match again; the score is the server's.

**Not on this screen yet:** the countdown on the TV.
