# Referee scoring

**What it is for.** Scoring every match on a phone by tapping. About 10 referees share one PIN and have no accounts;
each types their name on the match they score. The app counts the points, shows who serves, asks to confirm each set
and the match, and sends every point live to the board, the public site and the TV.

Every screen, label and message in detail: [referee-matches.md](referee-matches.md). This page is the short version
to hand to the referees.

## Before the event (admin)
1. Set the PIN on **Nastavenie** ([event-setup.md](event-setup.md)) and give it to the referees in person.
2. Give them the address of the referee pages: `<event-address>/referee`. The admin console also links it
   (**Rozhodca** in the header, or in its **Menu** on a phone).
3. At the rehearsal, run a real phone through the steps below.

## Scoring a match, step by step
1. **Sign in.** Open `/t/<id>/referee` (the admin console's referee link). Type the PIN under **SPOLOČNÝ PIN** and press **Pokračovať k stolom**. The phone stays
   signed in for 12 hours, until the admin changes the PIN, or until you sign out: **Menu**, **Odhlásiť sa (rozhodca)**.
   Do that before you give the phone back. A match you hold is not ended or released (another phone can take it over).
   Points not sent yet go out first (for up to 10 seconds, while the button shows it is busy); whatever still could
   not be sent is then discarded, and the PIN screen says **Niektoré akcie sa nepodarilo odoslať, preto boli
   zahodené. Skontroluj skóre zápasu.** Check that match's score. With no connection at all the sign-out fails and
   keeps everything: try again once the phone is back online (SCO-001, SCO-013).
2. **Pick the match.** The list shows each table's next matches first. **VYVOLANÝ** means the players were called.
3. **Start it.** Tap the match, type your name, set the players' sides (**Vymeniť strany hráčov** swaps them), circle who
   serves first and tap **Začať zápas**. The panels then stand as the players do and change sides after each set, and at 5 points in the deciding set.
4. **Tap the panel of the player who won the point.** Each panel shows the name, the sets won (**SETY**) and the
   points as a number that fills the panel. The filled ball on a panel shows who serves (**PODÁVA**). The
   big **Späť** takes back the last point; **Zaznamenať odstúpenie** and **Nahlásiť problém** sit side by side under it.
   Held sideways, the phone shows the name beside the points, which then fill the panel's height, and the three
   buttons in one row; everything fits without scrolling. A very long name ends with **…**, and the set or match
   question's line or a timeout's **Odoslať znova** shows over the top of the screen instead of pushing the buttons down.
   In the deciding set, when a player first reaches 5 points, **Výmena strán** opens: the players change ends and the
   panels have already swapped. Tap **Rozumiem** to go on (the panels take no point until then); its **Späť** takes the
   5th point back if it was a mis-tap.
5. **Confirm each set.** When a set is won, **Potvrdiť ukončenie setu** opens by itself. Confirm it, or press
   **Pokračovať v hre** to fix a point first.
6. **Confirm the match.** When the sets are won, **Potvrdiť výsledok zápasu** opens. **Potvrdiť výsledok** stores it
   and goes back to the list. The next match on the table is called by itself.

## Other things a referee can do
| Situation | What to tap |
|---|---|
| A player asks for a time-out | **Oddychový čas** in that player's row (one minute, once per match; tap it again to give it back) |
| A warning | **Žltá karta** in that player's row; tap it again to take it back |
| A player is sent off | **Červená karta** in that player's row: the match ends as a walkover for the opponent |
| A player does not come | **Kontumácia** on the start sheet, or wait for **ČASOVAČ NEDOSTAVENIA** to run out and tap **Zaznamenať kontumáciu** |
| A player retires injured | **Zaznamenať odstúpenie** |
| Injury, dispute or a table problem | **Nahlásiť problém**; the admins see it on the board |
| Another phone holds the match (dead battery) | **Prevziať zápas** on the list or the scoring screen |
| A finished match has a wrong score | **Opraviť skóre** under **Dokončené zápasy**, while its stage is open |

## When something goes wrong
- **PIN nesúhlasí. Skontrolujte zadaný PIN.** Wrong PIN. After too many tries: **Príliš veľa nesprávnych pokusov. Skúste
  znova o 10 minút.**
- **A point shows "+1 čaká".** It waits for the server. Do not tap again to fix it: it is sent again by itself and
  counts once. After 30 seconds without an answer the screen asks you to call the desk.
- **Offline · bez synchronizácie.** The phone lost the connection. Keep scoring: the taps are kept on the phone, even
  over a reload, and sent in order when the connection is back.
- **Táto oprava mení, kto postupuje.** The correction changes who goes on to the playoffs (or a seed or a bracket
  placing). The sheet lists who advances, who no longer does and the group's new order. Check it with the players, then
  tap **Potvrdiť opravu**; changing a score first asks again.
- **Túto opravu nie je možné uložiť, lebo od výsledku zápasu závisia ďalšie zápasy.** Later matches already rest on this
  result (a tie decider, or a bracket match that has started or finished). Send the players to the desk: the admin can
  still change a bracket match, and a started one is then played again. The
  admin is refused too when a group or decider result would change who advances, the seeds or the group order and the
  bracket is drawn or a decider already rests on that result.
- **Zápas sa medzitým zmenil.** The match was changed elsewhere; the waiting taps are dropped. Check the score on screen
  and carry on.
- **The session ended** (the admin changed the PIN): tap **Rozumiem** and sign in with the new PIN.
- **The wrong player got the point.** Tap **Späť**, then the right panel.

## Not built yet
- The time-out countdown on the TV card (#384; see [dashboard-and-tv.md](dashboard-and-tv.md)).
