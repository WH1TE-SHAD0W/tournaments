# Every state and how to reach it

Open `dist/index.html`, or serve `dist/` from any plain web server, and add the address. The white strip on top, "Ukážka, údaje sú vymyslené", opens the same switches as buttons; "Začať znova" empties everything.
Words in `?demo=` are joined with commas. `odoslat` presses "Poslať prihlášku" by itself; without it, press the button. Sending takes about a second, after the check against robots, which takes one more.

| State | Address | Or by hand |
|---|---|---|
| Empty form | `?demo=` | |
| Filled in, adult | `?demo=dospely` | |
| Filled in, child under 16, with the parent's confirmation | `?demo=dieta` | type an age from 4 to 15 |
| Name not public, nickname | `?demo=prezyvka` | press "nie, radšej prezývka" |
| Long name | `?demo=dlhe-meno` | |
| Organiser wants contacts | `?demo=kontakty,dieta` | |
| Organiser approves everybody, before sending | `?demo=schvalovanie` | |
| Full, with a waiting list, before sending | `?demo=listina` | |
| Errors at the questions | `?demo=` then press "Poslať prihlášku" | also age 3, 101 or 12,5; nickname of one letter; phone 123 |
| Nickname taken | `?demo=obsadena,odoslat` | |
| Nickname offensive | `?demo=prezyvka`, nickname "zlé slovo", send | |
| Restored after loading again, said in the first line | `?demo=dieta`, then load again | |
| Check against robots is loading | any form, its first second | |
| Check can't be loaded (gives up after 3 s here) | `?demo=bez-overenia,dospely` | "Overiť znova" works, and so does sending again |
| Check fails | `?demo=overenie-zlyha,dospely,odoslat` | sending again works |
| Sending | any filled form, one second after the press | |
| **Confirmed** | `?demo=dospely,odoslat` or `?demo=dieta,odoslat` | |
| Confirmed with a nickname | `?demo=prezyvka,odoslat` | |
| The same person twice: accepted like any other | `?demo=druhykrat,odoslat` | |
| Waiting for approval | `?demo=schvalovanie,dospely,odoslat` | |
| On the waiting list | `?demo=listina,dospely,odoslat` | |
| Confirmation after loading again | `?demo=nacitane` | confirm, then load again |
| A second child from the same phone | `?demo=nacitane`, then "Prihlásiť ďalšieho hráča" | asks first whether the link is saved |
| Registration closed | `?demo=zatvorena` | |
| Closed while typing | `?demo=zatvori-sa,dospely,odoslat` | |
| Full, no waiting list | `?demo=plno` | |
| Became full while typing | `?demo=naplni-sa,dospely,odoslat` | |
| Connection lost while sending | `?demo=vypadok,dospely,odoslat` | "Poslať znova" works and gives the link |
| Loaded again while sending: not certain whether it arrived | `?demo=dospely`, press "Poslať prihlášku" and load again while it says "Posielame prihlášku" | "Poslať znova" works and gives the link |
| The public name in one line above a keyboard | `?demo=prezyvka` in a window 390 x 420: press into the nickname and scroll until the table is gone | |
| Too many attempts, 4 minutes counted down | `?demo=vela-pokusov,dospely,odoslat` | |
| Unknown tournament | `?demo=neznamy` | |
