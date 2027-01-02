# Features of the screen in the hall: is each one there, and does it work?
For the feature tester. The data is `tv.json`; what is right can be read or counted from it. "Second 42" is seconds after the start of the demo. `must`: without it the screen fails. `should`: counts, but one or two may be weak.
Each gets one of: **works** · **partly** (say what is missing) · **missing** · **wrong** (shows or does something false; worse than missing).

| ID | Feature | How to see that it works | |
|---|---|---|---|
| **Tables** | | | |
| T1 | Every table with its state: free, in play, out of service | six; 2, 3, 4 in play, 6 out of service, 1 and 5 free at the start | must |
| T2 | In play: both players, sets won, points of this set, live | table 3: Boris Horváth and Dušan Šimko, 1:1, 9:10; table 2: 1:0, 7:8 | must |
| T3 | The points of the sets before | table 3: 8:11 and 11:6 | must |
| T4 | Who serves | table 3 Šimko, tables 2 and 4 Jesenský and Žilka; changes every two points, from 10:10 every point | must |
| T5 | Called: both names and that they are to come | table 1, Slivka and Dvorský, until second 20; table 3, Baláž and Kováč, from second 70 | must |
| T6 | A running timeout: who took it, the countdown, the score readable; gone when it is over | table 4: Hugo Čierny, 41 seconds, score 5:3; over at second 42 | must |
| T7 | Next matches of that table, in order, up to three; an empty queue says so | table 1: Dvorský and Zelenay-Hronský after the called one; table 2: empty | must |
| T8 | Group or round of every match | table 2: semi-final; table 4: group B | must |
| T9 | The referee, once the match has started | Milan, Oskar, Beáta at 2, 3, 4; Jana at table 1 from second 20, nobody before | should |
| T10 | How long the set and the match have lasted | table 3: 5:31 and 15:05 at the start, both run; the set begins again with a new set | should |
| T11 | Cards and used timeouts at the right player | yellow for Žilka at table 4; timeout used by Horváth at 3, Čierny at 4 | should |
| T12 | A finished match: sets stay, no serve, no running time, until the table moves on | table 3 from second 6: 8:11, 11:6, 9:11 | should |
| **Groups** | | | |
| G1 | By division: place, player, won, sets, points | the figures equal those in `standings` | must |
| G2 | Who goes through, with a visible limit; "for now" while matches are left | men: groups A, B, D aren't finished, C is | must |
| G3 | "Mimo postupu": ranked, doesn't go through, the next one does; no reason | Erik Ďurica second in group B, Gabriel Ťažký goes through | must |
| G4 | A division with a bracket has no group tables, a finished one without a bracket keeps its table | children: none; women: five players, Zuzana Kováčová first | must |
| G5 | Whole groups only; more than one screenful says which of how many | – | must |
| **Playoffs** | | | |
| P1 | Who meets whom, results, who goes where, connections visible | children: two semi-finals, final, third place; Samuel Malík is in the final | must |
| P2 | The match in play is live and can be told from the others | second semi-final; in `playoffs` the third quarter-final, 1:0 and 6:4 | must |
| P3 | The winner and the loser move on when the match ends | second 174: Leo Jesenský to the final, Nina Vlčková to the third-place match | must |
| P4 | A bracket of eight fits and can be read | state `playoffs` | must |
| P5 | Places one to three at the end | `finished`: men Slivka, Kubo, Baláž; children Jesenský, Malík, Vlčková | must |
| **Progress** | | | |
| R1 | Played of all, present, in play, on every part | 41 of 50 and 28 present; 42 from second 6, 43 from second 174. In play: 28 when the words mean who is still in the tournament, or those at a table now (6 at 13:42); its words say which | must |
| R2 | The name of the tournament and the hall | Zimný turnaj 2026, Mestská športová hala | must |
| **Taking turns** | | | |
| V1 | The parts follow each other by themselves, nobody presses anything | tables until second 120, then groups of 20 seconds each, then the bracket for 40, then tables | must |
| V2 | Ten tables take two turns, evenly, 15 seconds each | five and five; it is said which one is on | must |
| V3 | Two brackets: one in each round, in turn | state `playoffs`: children, then men | should |
| V4 | Without groups and bracket the tables stay | state `before` | must |
| V5 | After a reload it runs by itself | – | must |
| **Behaviour** | | | |
| B1 | Live within about a second, without a reload | – | must |
| B2 | Lost connection: said, last state kept, never looks live, catches up by itself | seconds 100 to 112; as a state also on groups and bracket | must |
| B3 | Nothing could be loaded: said, tries by itself every three seconds, never looks like an empty hall | switch | must |
| B4 | Before the first match | six tables, 21 present, "haven't begun" in place of the progress | must |
| B5 | Everything finished | 58 of 58, all tables free but 6, the results on the screen | must |
| B6 | Nothing scrolls, is cut off or shortened | every part and state at 1920x1080, 1280x720, 3840x2160; Patrik Zelenay-Hronský in full; ten tables: Ján Záhradník-Podhorský | must |
| **From ten metres** | | | |
| D1 | Table number, names, sets, points, call | the picture 18 cm wide at arm's length | must |
| D2 | Everything else on the tables, groups and bracket | the same way | must |
| D3 | No meaning by tone or hue alone | in shades of grey: serve, winner of a set, who goes through, match in play, not live | must |
| D4 | Less movement when the computer asks for it | nothing slides or fades | should |
| **Never** | | | |
| N1 | No age, sex, contact, real name behind "Kubo", reason for "mimo postupu" or for leaving, number of missing players | also in the code and data of the page | must |
| N2 | No time for a coming match, no number that isn't in the data or counted from it | – | must |
| N3 | No sound; nothing that has to be pressed or pointed at | – | must |
| N4 | Slovak everywhere, with correct diacritics and forms of number (1 zápas, 3 zápasy, 5 zápasov) | – | must |

**Passed:** every `must` works, nothing is `wrong`, and no `should` is missing.
