# Rozhodca: what it must do

One page of a web app that runs a one-day table tennis tournament. About ten referees have it open on their own phones, beside the tables. They have signed in with a code before (another page). Each point they tap is seen by everybody
within a second: on the public page and on the screen in the hall. Everything on the page is in **Slovak**, correct, with diacritics, and speaks to the referee as "ty".

## Who uses it, and how
| Who | Where | Needs |
|---|---|---|
| **A referee** (a helper, a parent, a player between matches; not a trained one) | standing or sitting beside the table, one hand, eyes on the ball, two nervous players watching | one tap for a point without looking; to see at once that it counted; to take back a wrong one |
| **A second referee** | called over because a phone is dead or somebody had to leave | the same match, at the right score, in seconds |

## 1. Choosing a match
- All matches that can be scored: called, in play, and those waiting in the queue of a table. By table, the next one first; matches without a table come last. Each: table, players, division, group or round, and which of the three it is.
- One that is in play on another phone shows its referee's name, and can be taken over. The referee's own match in play is there to go back to.
- The list follows what happens elsewhere by itself.
- A player who hides their name in public is shown here by the real name with the nickname after it ("Jakub Vrábeľ, Kubo").

## 2. Before the first point
- **The referee's name,** 1 to 40 characters, required, remembered on this phone. It becomes public with the match, and the page says so.
- **Who stands on which side,** as the referee sees them. The first player of the match is on the left until the referee changes it.
- **Who serves first.** Nothing is chosen beforehand; without a choice the match can't start.
- Starting gives the match to this phone alone. If somebody else was faster, or the table or a player is busy, it doesn't start and the list says why.
- **A player didn't come:** a called match has ten minutes, counted by the server, and the page shows how much is left. When they are over, the page itself offers to record a walkover (kontumácia); the referee can also do it earlier. They
  choose who didn't come; a question names the player, and who wins.

## 3. Scoring
- **A tap on a player's area is one point.** Two areas, one for each player, on the side where the player stands; together they take most of the screen. No typing of numbers anywhere.
- Always there: the points of this set and the sets won, for each player, far larger than anything else, readable from across the table; both names; who serves; the way to take back a point.
- **A set** goes to 11, two ahead. The serve changes every two points, from 10:10 every point, and the other player begins the next set. The app counts the serve, also when a point is taken back.
- **The end of a set:** the page asks by itself whether the set is over. Yes: it is stored and the next one begins. No: it stays open, a point can be taken back, but none added; the question can be opened again. A thumb that is still tapping
  points must not answer it.
- **The end of the match** (two sets won, best of three here; five and seven exist): after the last set the page asks again, with the sets and the points of every set. Yes: the result is stored, the page goes back to the list and says so; the
  next match of the table is called by itself. No: back to the match, a point can be taken back.
- **Changing sides:** after every set the two areas change sides, as the players do. In the deciding set once more when the first player has five points: then the page says that the players change ends and takes no points until the referee
  has seen it. If the fifth point was a mistake, it can be taken back right there.
- **Taking back** goes one point at a time, also into the set before. At 0:0 of the first set there is nothing to take back, and the page says so. It takes back points and sets, never a timeout or a card.
- How long this set and the match have lasted, counted from the server's times, not by the phone's clock.

## 4. What else happens at a table
| What | Rules |
|---|---|
| **Timeout** (oddychový čas) | one for each player in a match, one minute. A question names the player. While it runs, the phone is given to the countdown: whose timeout, how much is left; it can be ended early and still counts as used. After it the page is back at the score by itself. Given by mistake: can be taken back, after a question |
| **Yellow card** | one for each player, after a question that names the player. A warning, changes nothing in the score. Given by mistake: can be taken back, after a question |
| **Red card** | ends the match at once: the opponent wins, the points played don't count. The question says that, and who wins. Can't be taken back here, only by the organiser |
| **A player gives up** (vzdanie) | the referee chooses who, and sees who wins before confirming; the sets and points played stay |
| **A problem** | injury, dispute, or something with the table: goes to the organiser with the referee's name. No text to write. The match goes on |
A given card and a used timeout can be seen at the player. None of these is ever set off by a tap meant for a point.

## 5. When it goes wrong
| What | What the page does |
|---|---|
| **The connection is lost** | scoring goes on; every tap shows at once, and it can be seen that it isn't sent and how many are waiting. They stay on the phone, also after a reload, and are sent in their order when the connection is back; each counts once |
| Points are waiting | nothing can be taken back, no set or match confirmed, until the server has them; the page says that it is waiting, and why the way is closed |
| No answer for 30 seconds | the page says to call the organiser's desk; it goes on trying |
| **Somebody else has taken the match over** | no more points here; the page says that another phone scores it now and how many waiting points don't count; back to the list, or take it over again |
| **The organiser changed the score meanwhile** | the server's score is shown, waiting points are thrown away, and the page says to check the score |
| Leaving with points waiting | a question; the points stay on this phone and are sent when the match is opened here again |
| The phone was reloaded | the same match at the server's score, with a timeout that is still running |
| **Taking over** a match | the name is asked, as at the start. If its phone was used in the last two minutes, a question comes first, because somebody may be scoring; after two quiet minutes no question. The score goes on where it was |
| The sign-in has ended (after 12 hours, or the organiser changed the code) | the page says so and leads to the sign-in, which is another page; points that were waiting are thrown away, and it says to check the score |
| Nothing to score, or the list can't be loaded | two different things, and they look like it |

## Never
- A point counted twice, or one that looks saved and isn't.
- Age, sex, contacts, or whether a player is in the hall. The other referee's phone or anything about it but the name.
- A result that comes without a question. Advertising, organiser functions.

## Words
rozhodca, stôl, zápas, set, bod, podanie (serve), vľavo, vpravo, rozhodujúci set, výmena strán, vrátiť bod, oddychový čas, žltá karta, červená karta, kontumácia (walkover), nedostavil sa / nedostavila sa, vzdanie, zranenie, spor, problém so
stolom, prevziať zápas, vyhlásený (called), v poradí (queued), práve sa hrá, skupina, semifinále, neodoslané, organizátor.
