# Features of the public tournament page: is each one there, and does it work?
For the feature tester. The data is `tournament.json`; what is right can be read or counted from it. `must`: without it the page fails. `should`: counts, but one or two may be weak.
Each gets one of: **works** · **partly** (say what is missing) · **missing** · **wrong** (shows or does something false; worse than missing).

| ID | Feature | How to see that it works | |
|---|---|---|---|
| **Tables** | | | |
| T1 | Every table with its state: free, in play, out of service | six tables; 2, 3, 4 in play, 6 out of service, 1 and 5 free at the start | must |
| T2 | A table in play: both players, sets won, points of this set, live | table 3: 1:1 in sets, 9:10; points change as the events come | must |
| T3 | Who serves | changes every two points, from 10:10 every point, and with a new set | should |
| T4 | Cards given and a used timeout, at the right player | table 4: yellow card; timeouts on 3 and 4 | should |
| T5 | A running timeout: who took it, the countdown, the score still readable; gone when it is over | table 4, 41 seconds at the start, over at second 42 | must |
| T6 | The next match of that table, and whether its players are called | table 1: called; table 3: called at second 70 | must |
| **Matches** | | | |
| M1 | All matches; now playing, coming, finished can be told apart and picked out | 50 matches; 41 finished at the start | must |
| M2 | By division | three divisions | must |
| M3 | Find a player without accents and capitals | "kovac" finds Adam Kováč and Zuzana Kováčová; "kubo" finds Kubo | must |
| M4 | A finished match shows its winner and the sets; a walkover shows no points | walkovers in group D of the men | must |
| **Groups** | | | |
| G1 | Place, player, played, won, lost, sets, points for each player | the figures equal those in `standings` | must |
| G2 | The matches of the group | – | must |
| G3 | Who goes through, with a visible limit; "for now" while matches are left | groups A, B, D of the men are not finished, C is | must |
| G4 | "Mimo postupu": ranked, doesn't go through, the next one does; no reason given | Erik Ďurica in group B of the men | must |
| G5 | Three level on wins: the small table and what decided it | group C of the men, group B of the children | must |
| **Playoffs** | | | |
| P1 | Who meets whom, results, who goes where, connections visible | children: two semi-finals, final, third place | must |
| P2 | The match in play stands out and is live | second semi-final | must |
| P3 | The winner moves on when the match ends | second 174: the winner stands in the final, the loser in the match for third place | must |
| P4 | Divisions without a bracket yet say so | men | must |
| **Winners** | | | |
| W1 | Places one to three of finished divisions only | women: Zuzana Kováčová, Katarína Bartošová, Lenka Hlinková; nobody else | must |
| **My tournament** | | | |
| Y1 | With the link: name, group place, next match, table, own results | Matej Slivka, table 1 | must |
| Y2 | When called, that comes first and can't be missed | called at the start | must |
| Y3 | Without the link: how to get it, nothing more, and nobody is "me" | – | must |
| **Progress** | | | |
| R1 | Present, in play, played of all; more matches will come | 28 present; in play: 28 still in the tournament, or 6 at the tables, and its words say which; 41 of 50 at the start; the number grows when a match ends | must |
| **Behaviour** | | | |
| B1 | Live within about a second, without a reload | – | must |
| B2 | Lost connection: said, last state kept, never looks live, catches up by itself | seconds 100 to 112 | must |
| B3 | Loading fails: said, can be tried again, never looks like an empty list | switch | must |
| B4 | Before the first match, and when everything is finished | switch | must |
| B5 | Everything can be linked to and is still there after a reload; going back works | – | must |
| B6 | Holds 100 players as well as 28 | long lists, long names | should |
| **Never** | | | |
| N1 | No age, sex, contact, real name behind "Kubo", reason for "mimo postupu" or for leaving | text of the page, its code and data that a visitor can read | must |
| N2 | No time for a coming match, no number that isn't in the data or counted from it | – | must |
| N3 | Slovak everywhere, with correct diacritics, also for screen readers | – | must |

**Passed:** every `must` works, nothing is `wrong`, and no `should` is missing.
