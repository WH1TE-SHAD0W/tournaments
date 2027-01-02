# Features of the referee's page: is each one there, and does it work?
For the feature tester. The data is `referee.json`. Tap the match m34, Matej Slivka (a) against Norbert Dvorský (b), by `toScore.taps`; "tap 24" is the state after 24 of its points. The sets end 11:8, 10:12, 11:6. `must`: without it the page
fails. `should`: counts, but one or two may be weak.
Each gets one of: **works** · **partly** (say what is missing) · **missing** · **wrong** (shows or does something false; worse than missing).

| ID | Feature | How to see that it works | |
|---|---|---|---|
| **Choosing** | | | |
| L1 | All matches that can be scored, by table, the next one first | seven: table 1 m34, m35; table 2 m48; table 3 m17, m18; table 4 m23, m24; no match at 5 and 6 | must |
| L2 | Called, in play and queued can be told apart | called: m34; in play: m48, m17, m23; queued: m35, m18, m24 | must |
| L3 | A match in play on another phone shows its referee | Milan at table 2, Oskar at 3, Beáta at 4 | must |
| L4 | The list follows by itself | m17 is gone after 6 seconds, m18 called after 70 (`elsewhere`) | should |
| L5 | A match on this phone can be gone back to | leave m34 in play, open it again: the same score | must |
| L6 | The real name with the nickname after it | long names: Jakub Vrábeľ, Kubo | should |
| **Starting** | | | |
| S1 | The referee's name: required, 1 to 40 characters, remembered | "Jana"; empty and 41 characters don't start; at the next match it is there | must |
| S2 | The sides can be changed; the first player begins on the left | Slivka left, after changing Dvorský left; scoring shows them so | must |
| S3 | Who serves first: nothing chosen, no start without it | – | must |
| S4 | Somebody else was faster: not started, and said | switch: Roman | must |
| S5 | Player didn't come: the time that is left, and the offer when it is over | 6:15 left at the start of the demo; at 0:00 the page offers the walkover | must |
| S6 | Walkover: choose who didn't come, a question with the names, then stored | Dvorský missing: Slivka wins; can be done before the time is over too | must |
| **Scoring** | | | |
| P1 | One tap on a player's area, one point, no numbers to type | tap 12: 7:5 | must |
| P2 | Points, sets won, both names, who serves, always there | tap 24: sets 1:0, points 2:3 | must |
| P3 | The serve: every two points, from 10:10 every point, the other one begins the next set | Slivka first: tap 2 Dvorský, tap 4 Slivka; second set begins with Dvorský; at 10:10 (tap 39) Dvorský, at 10:11 Slivka | must |
| P4 | Taking back one point, the serve goes back too | tap 12, 7:5, Slivka serves; back: 6:5, Dvorský serves | must |
| P5 | Taking back into the set before | set confirmed after tap 19, at 0:0 back: the first set is open again and the last point is gone, 10:8; a step at 11:8 before it is fine too | must |
| P6 | Nothing to take back at 0:0 of the first set: said | – | should |
| P7 | The end of a set is asked for by itself, at the right moment | 11:8 after tap 19; not at 10:10 or 10:11, but at 10:12 (tap 41) | must |
| P8 | "No" keeps the set open: no point can be added, one can be taken back, the question can be opened again | – | must |
| P9 | The end of the match is asked for, with sets and the points of every set | 2:1; 11:8, 10:12, 11:6 | must |
| P10 | Stored: back to the list, said; the match is gone and the next one is called | m34 gone, m35 called | must |
| P11 | The areas change sides after every set, and back when the set is reopened | Dvorský left at the start as in `toScore`: first set b left, second a left | must |
| P12 | Deciding set, first to five: sides change, it is said, no points until it was seen; the fifth point can be taken back there | tap 49, 5:3; taken back: 4:3 and the sides as before | must |
| P13 | A quick tap for a point doesn't answer a question | tap on without stopping at 10:8 of the first set | must |
| P14 | Time of the set and of the match | both run; the first begins again with a new set | should |
| P15 | No scrolling while scoring, upright and on the side | 390x844 and 844x390, with long names | must |
| **What else happens** | | | |
| A1 | Timeout: a question with the name, one minute, whose it is, ended early, back to the score by itself | Dvorský after tap 15, at 8:7 | must |
| A2 | One timeout for each player; a used one can be seen and taken back after a question | after A1 no second one for Dvorský, one for Slivka | must |
| A3 | Yellow card: a question with the name, seen at the player, score unchanged, can be taken back | Slivka in the second set | must |
| A4 | Red card: the question says that the match ends and who wins; then back to the list | red for Dvorský: Slivka wins | must |
| A5 | A player gives up: choose who, the winner is shown before confirming | – | must |
| A6 | A problem: three kinds, no text, goes to the organiser, the match goes on | injury, dispute, table | must |
| A7 | Taking back a point never takes back a card or a timeout | A3, then back | should |
| **When it goes wrong** | | | |
| X1 | Connection lost: scoring goes on, "not sent" and how many can be seen | tap 24 to 29: 2:3 becomes 4:6, five waiting | must |
| X2 | Waiting points survive a reload, go out in order, count once; then the sign is gone | after the reload 4:6, connected again still 4:6 | must |
| X3 | While points wait, no taking back and no confirming, and the page says why | – | must |
| X4 | 30 seconds without an answer: call the desk | switch, 35 seconds | must |
| X5 | Taken over by somebody else: no more points, said, how many don't count, a way on | tap 12, two waiting | must |
| X6 | The organiser changed the score: the server's score, said, check it | becomes 7:6 in the first set | must |
| X7 | Taking over a match that is being scored: a question first, then the name; the score goes on | table 2, Milan: sets 1:0, points 7:8 | must |
| X8 | Taking over from a dead phone: no such question | table 3, Oskar, quiet for 190 seconds: sets 1:1, points 9:10 | must |
| X9 | Leaving with waiting points asks; they are sent when the match is opened again | – | must |
| X10 | After a reload: same match, same score, running timeout still running | – | must |
| X11 | The sign-in has ended: said, the way to the sign-in, waiting points thrown away and said | switch | should |
| X12 | Nothing to score is told apart from a list that can't be loaded | switch | should |
| **Never** | | | |
| N1 | No point counted twice, none that looks saved and isn't | two quick taps are two points; a tap sent again is one | must |
| N2 | No age, sex, contact, presence of a player; no more about the other phone than the referee's name | – | must |
| N3 | No result, card, timeout or end of a match without a question | – | must |
| N4 | Slovak everywhere, with correct diacritics, "ty" | – | must |

**Passed:** every `must` works, nothing is `wrong`, and no `should` is missing.
