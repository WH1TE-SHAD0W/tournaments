# Every state and how to reach it
Open `dist/index.html`, from any web server or as a file, and add `?demo=…`. The address is applied once and then taken away, so a reload afterwards is a real reload: the page comes back to the same match.
"Začať znova" in the white strip starts from nothing. "Ukážka, údaje sú vymyslené" in the strip opens all switches. Values can be joined with a comma: `?demo=long-names,match-won`.

**Scenes:** 1 the list, 2 before the first point, 3 scoring (the one moment: a tap on a half), 4 the end of a set and of the match.

## 1. The list
| State | Address, then clicks |
|---|---|
| All matches: called, playing, queued | `?demo=list` |
| A match elsewhere ends by itself | the same, wait 6 s: table 3 says "odohrané"; after 70 s its next match is "vyhlásený" |
| The table is still busy | `?demo=list`, press Gabriel Ťažký – Erik Ďurica (the answer stands on that match) |
| Somebody else was faster to start | `?demo=too-late` |
| Result stored, next match called | `?demo=stored` |
| A match without a table, last in the list | `?demo=no-table` (the sample has none, so Gabriel Ťažký – Erik Ďurica has no table here) |
| My own match, to go back to | `?demo=score`, "Zápasy" |
| Nothing to score | `?demo=empty` |
| The list can't be loaded, and loading again | `?demo=list-failed`, "Skúsiť znova" |
| Loading | `?demo=list-loading` |
| The sign-in has ended | `?demo=signed-out`; "Prihlásiť sa" comes back, then open "Tvoj zápas": check the score |

## 2. Before the first point
| State | Address, then clicks |
|---|---|
| Nothing chosen | `?demo=start` |
| No server chosen, no name | the same, "Začať zápas"; tap a half, "Začať zápas" again |
| Filled in, sides changed | `?demo=start-filled`, "Vymeniť strany" |
| A player didn't come, early | `?demo=start`, "Hráč sa nedostavil", tap a player, "Zapísať kontumáciu" |
| The ten minutes are over | `?demo=not-come` |
| Take over, phone quiet for 190 s: no question | `?demo=dead-phone` |
| Take over while somebody scores: question first | `?demo=list`, press table 2 |

## 3. Scoring
| State | Address, then clicks |
|---|---|
| Waiting points when the match is left and opened again | `?demo=offline`, wait 3 s, "Zápasy" (or the phone's Back), "Odísť", "Pokračovať v zápase" |
| In the first set | `?demo=score`; tap a half, "Vrátiť bod" |
| Nothing to take back | start a match by hand, "Vrátiť bod" at 0:0 |
| Second set at 0:0; taking back goes into the first | `?demo=second-set`, "Vrátiť bod" |
| 10:10, the serve changes every point | `?demo=ten-all` |
| Timeout: who, question | `?demo=score`, "Oddychový čas", tap a player, "Spustiť minútu" |
| Timeout runs | `?demo=timeout`; "Ukončiť skôr", or "Zadaný omylom" and a question |
| Timeout used, take it back | `?demo=ten-all`, "Oddychový čas", Norbert Dvorský |
| Yellow card, question | `?demo=score`, "Karta", "Žltá karta" |
| Take a yellow card back | `?demo=ten-all`, "Karta", the yellow card of Matej Slivka |
| Red card, question, end | `?demo=score`, "Karta", "Červená karta", "Dať červenú a skončiť" |
| Gives up | `?demo=score`, "Viac", "Hráč sa vzdáva", tap a player |
| A problem is sent | `?demo=score`, "Viac", "Zranenie" |
| Connection lost, five points wait | `?demo=offline` (3 s); reload: they are still there; strip, "Bez spojenia": they are sent |
| The same, comes back by itself | `?demo=back-online` |
| Leave with waiting points | `?demo=offline`, wait 3 s, "Zápasy" |
| Set over while points wait | `?demo=ten-all`, strip "Bez spojenia", tap one half twice |
| Why taking back is closed | `?demo=offline`, wait 3 s, "Vrátiť bod": the reason under it lights up |
| No answer for 35 s | `?demo=no-answer` |
| Somebody else took the match over | `?demo=taken-over`; "Prevziať znova" asks first |
| The organiser changed the score | `?demo=organiser-changed` |
| Long names | `?demo=long-names` |

## 4. The end of a set and of the match
| State | Address, then clicks |
|---|---|
| End of the first set | `?demo=first-set-won`. "Áno" fills up for a second after the last tap and only then works |
| Kept open | the same, "Nie"; "Ukončiť set" asks again |
| Both change sides | the same, "Áno, koniec setu" |
| End of the second set | `?demo=second-set-won` |
| Change of ends in the deciding set | `?demo=change-ends`; "Vrátiť bod" or "Strany sú vymenené" |
| End of the match, asked | `?demo=match-won`; "Nie", or "Áno, výhra: Matej Slivka" |
| Everything by itself, about 70 s | `?demo=auto`, or "Prehrať" in the strip; a touch of yours stops it and the match is yours |
