# Every state and how to reach it
`dist/index.html` plus what stands below. Words in `?demo=` are joined with a comma; what follows `#` is the page's own address. The strip at the very top is the demo, not the page: tap "Ukážka, údaje sú vymyslené" for its switches.

| Word in `?demo=` | What it sets |
|---|---|
| (nothing) | with a personal link (Matej Slivka), plays the four minutes, then stands |
| `bez-odkazu` | no personal link on this phone |
| `bez-spojenia` | connection lost, until it is switched back |
| `chyba` | loading fails; "Skúsiť znova" loads it |
| `pred` | before the first match |
| `koniec` | everything finished; results the data doesn't have are invented |
| `100` | 100 players, 14 tables, invented |
| `od-175` | starts at that second (0 to 240) |
| `stoj` | the clock stands |

## Scenes
| # | Scene | Address |
|---|---|---|
| 1 | **The call** (the one moment): my table comes forward, its number is set down on my half | `?demo=stoj` |
| 2 | **The hall and the table I walk up to:** all tables; tap a player's half | `?demo=bez-odkazu,stoj`, then tap a name on table 2; or `?demo=stoj#zapas/m23/b` |
| 3 | **My player's day:** find, open, follow | `?demo=bez-odkazu#hraci`, type `jesensky`, open, "Sledovať", then "Teraz" |
| 4 | **Group and play-off:** the net is the limit; the winner's line goes on | `?demo=stoj#skupiny/men-B`, `?demo=stoj#playoff` |

## States
| State | Address |
|---|---|
| I am called | `?demo=stoj` |
| I am called and look at something else: the orange bar stays | `?demo=stoj#zapasy`; on the page itself: `?demo=stoj`, scroll down |
| The call turns into play (after 5 seconds) | `?demo=od-15` |
| I play | `?demo=stoj,od-30` |
| I wait for my match | `?demo=pred` |
| I have finished, first place | `?demo=koniec` |
| No link, nobody followed | `?demo=bez-odkazu,stoj` |
| Followed player in play, wins a semifinal at 2:54 | follow Leo Jesenský, then `?demo=bez-odkazu,od-165` |
| Player: waiting / through / mimo postupu / withdrawn / medal | `#hraci/p15`, `#hraci/p18`, `#hraci/p13`, `#hraci/p23`, `#hraci/p25` |
| Table free with a called match, free, out of service, in play, timeout, cards | `?demo=bez-odkazu,stoj`, tables 1, 5, 6, 2, 4, 4 |
| Timeout at the large table, then from the other side | `?demo=stoj#zapas/m23/b`, "Z druhej strany" |
| A match has just ended (after 4 seconds): "Koniec setu", then "Koniec zápasu" | `?demo=od-2#zapas/m17/b` |
| Finished match, walkover, match whose players aren't known | `#zapas/m47`, `#zapas/m32`, `#zapas/m50` |
| Matches: all, one kind, one division, one name | `#zapasy`, `#zapasy?stav=past`, `#zapasy?div=men`, `#zapasy?meno=kovac` |
| Nobody found | `#zapasy?meno=xyz` |
| Group running, with the small table | `?demo=stoj,od-8#skupiny/men-A` |
| Group with "mimo postupu" | `#skupiny/men-B` |
| Group finished, small table | `#skupiny/men-C` |
| Group nobody goes through from | `#skupiny/women-A` |
| Group before its first match | `?demo=pred#skupiny/men-A` |
| Play-off running / still to come / division without one | `#playoff/kids`, `#playoff/men`, `#playoff/women` |
| Play-off finished, with quarterfinals | `?demo=koniec#playoff/men` |
| Play-off of 32 players | `?demo=100,koniec#playoff/men` |
| Connection lost for twelve seconds, comes back by itself | `?demo=od-97` |
| Connection lost and stays so | `?demo=bez-spojenia` |
| Loading fails | `?demo=chyba` |
| Before the first match / everything finished, without a link | `?demo=pred,bez-odkazu`, `?demo=koniec,bez-odkazu` |
| The demo is over | `?demo=od-238` |
| An address of something that isn't there | `#zapas/m999` |
| 100 players | `?demo=100` |
| Without JavaScript | switch it off: the state at 13:42 with matches, groups and play-off |
