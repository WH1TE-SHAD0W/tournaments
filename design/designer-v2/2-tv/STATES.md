# States and how to reach them
Open `dist/index.html`. Everything works by an address or by the white strip at the top. Addresses can be joined with `&`.

- `?demo=` one or more of the words below, with commas. `?cast=N` opens it on the N-th part of the round. `?t=S` begins S seconds after 13:42:00. `?strip=0` hides the strip.
- `?demo=stoj` stops the turns on the part that is on; points and clocks go on. Example: `?demo=playoff,stoj&cast=3&strip=0`.
- After four minutes everything stands still; "Začať znova" plays it again.

| Scene | Address | Strip |
|---|---|---|
| **Tables** at 13:42, table 1 called, timeout at table 4 | `?t=0` | Začať znova |
| **Groups**: Muži 18–35 | `?cast=2` | Ďalšia časť |
| Groups: Ženy, final order | `?cast=3` | Ďalšia časť, again |
| **Play-off**: Deti do 18, semifinal live | `?cast=4` | Ďalšia časť, again |
| **The semifinal ends**, the winner goes to the final | `?cast=4&t=172` and wait 2 s | |
| Play-off after the semifinal | `?cast=4&t=200` | |
| **Rest**: everything is over | `?demo=koniec` | Všetko odohrané |

| State or moment | Address | Strip |
|---|---|---|
| Match at table 3 ends | `?t=4` and wait 2 s | |
| Called players begin at table 1 | `?t=18` and wait 2 s | |
| The timeout ends | `?t=38` and wait 4 s | |
| **A call arrives** at table 3 | `?t=68` and wait 2 s | |
| Connection lost and back, by itself | `?t=98`: lost at 100, back at 112 | |
| Tables give way to the groups | `?t=118` and wait 2 s | |
| Connection lost, stays lost | `?demo=spojenie` (also with `cast`, `playoff` …) | Strata spojenia |
| Loading fails, tries again | `?demo=chyba` | Načítanie zlyhá |
| Loading | `?demo=nacitanie` | Načítava sa |
| Before the first match | `?demo=pred` | Pred prvým zápasom |
| Men's play-off: tables, two calls | `?demo=playoff` | Play-off mužov |
| Women, children's bracket, tables, women, men's bracket | `?demo=playoff&cast=2`, `3`, `4`, `5`, `6` | Ďalšia časť |
| Everything over: women, children's bracket, men's bracket | `?demo=koniec&cast=2`, `3`, `6` | Ďalšia časť |
| Ten tables: 1 to 5, 6 to 10. The data has no counts for the added division, so the numbers on top leave it out and say so | `?demo=desat`, `?demo=desat&cast=2` | Desať stolov |
| Test, with its own made-up players: six tables in play, full queues, longest names, best of seven at table 4 | `?demo=plna` | Plná hala |
| Test, with its own players: three called at once, full queues | `?demo=tri` | Tri vyhlásené |
| Test, with its own players: bracket of 16 | `?demo=pavuk16&cast=2` | Play-off so 16 hráčmi |
| Less movement | any, with the system setting "reduce motion" | |
