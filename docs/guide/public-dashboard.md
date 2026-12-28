# Spectators and players: the public site's tabs

For everyone at the venue. The public site needs no login. It shows each player's full name, or only the nickname of a player who chose one (REG-008), never age or sex
(DSH-001, PRV-001). This page covers the Stoly, Zápasy, Skupiny, Play-off, Víťazi and Hráč tabs, and Podpora.

**The start page and the tournament list.** `/` is the start page: it says in Slovak what the app does and
needs no login (DSH-008). It is a showcase in seven full-screen sections (DSH-013): the hero, registration by QR
code, tap-to-score, live everywhere, groups to bracket, running the day, and a closing section. Step through them
with the arrows at the bottom of the screen, the keyboard's arrow keys (Left or Up back, Right or Down on), or by
scrolling or swiping; the dots show which section is on screen and jump to any of them. **Zoznam turnajov** in the
hero opens `/turnaje`; the closing section links to **Turnaje naživo** (`/turnaje`), **Návod na použitie**
(`/navod`) and **Pre organizátorov**, the organisers' sign-in (`/admin/sign-in`). The pictures are samples with
made-up names; the page loads no tournament data. `/turnaje` lists every tournament that is not archived, with its name, venue and
date, newest first (DSH-009). Tapping a row opens that tournament's public site on its Stoly tab
(`/t/<id>/tables`). With no tournament the page says "Zatiaľ tu nie sú žiadne turnaje." The list is read when
the page opens; reload it to see a new tournament.

**The header of the start page, the list and the manual.** `/`, `/turnaje` and `/navod` have the links **Turnaje**,
**Návod** and **Pre organizátorov** (the organisers' sign-in) on the right; on a phone or a tablet they are in one
**Menu** (DSH-014). While an organiser is signed in on the device, the last one is **Konzola** (the console) and
**Odhlásiť sa** signs the organiser out without leaving the page. If that fails, the header says "Odhlásenie sa
nepodarilo. Skúste to znova." and the organiser is still signed in (DSH-015). Referees and the buffet sign in from
their tournament's header, not here. The not-found screen has the same header.

**How far the tournament is.** Above the tabs, on every tab, the card **PRIEBEH TURNAJA** shows how many
matches are played with a bar and a percentage (rounded down, so 100 % means every match is played), and four
numbers: **Prítomní** (players marked present), **Hrajú** (players in a started division), **Odohrané zápasy**
and **Zápasy spolu** (DSH-016). Before the first match exists it says "Zápasy ešte nezačali" with the player
numbers. The total grows during the day, when groups are locked and brackets confirmed, so the bar can move
back; while play-off matches are still to come the card says "Play-off zápasy pribudnú po skupinách". It
updates by itself; the player numbers can be up to a minute old. Cancelled matches and byes are not counted.

**Each tournament's own address.** Everything of one tournament lives under `/t/<id>/`: the tabs, the TV
(`/t/<id>/tv`), registration, the personal link and the referee screens (DSH-001). An address whose
tournament does not exist, or was deleted, shows "Turnaj sa nenašiel" and nothing else, with a link to
**Zoznam turnajov** (DSH-010). The old addresses `/tables`, `/tv` and the other tabs without a tournament
show the same screen (ADM-013). The old `/referee`, `/register` and `/player` go to that page of the one
active tournament (a personal link's `?token=` comes along); with several tournaments or none they open the
tournament list (PLT-014).

**Header links (Turnaje, Návod, Bufet, Rozhodca, Admin).** The header of every tournament page has five small links
on the right: **Turnaje** (the tournament list, `/turnaje`), **Návod** (the manual, `/navod`), **Bufet**
(`/t/<id>/buffet`), **Rozhodca** (`/t/<id>/referee`) and **Admin** (`/t/<id>/admin`, the admin sign-in with
this tournament already chosen). On a phone or a tablet they are in one **Menu**. They are for everyone and stay after
you sign in; the last three pages still ask for their PIN or password (DSH-012). The logo opens the start page `/`. The
buffet page is described in `buffet.md`.

**Partneri turnaja.** When the tournament has sponsors, the Stoly, Zápasy, Skupiny, Play-off and Víťazi tabs end with a card of
them: logo, name and text, grouped by category. A sponsor with a website opens it in a new tab. Without sponsors there
is no card, and the Hráč tab never has one (SPN-007).

**Podpora.** While the organiser has support switched on ([admin-support.md](admin-support.md)), there is one more tab,
the last: the organiser's text, a QR code to scan in a bank app, and the recipient's name and IBAN with **Kopírovať**
buttons for the phone you pay with, which cannot scan its own screen. You enter the amount in your bank app. The payment
goes straight to the organiser; the app does not process it. A change reaches open pages within a minute (SPN-012).

**Signing out from the header.** While this browser holds a referee, buffet or admin session of the tournament, the
header also offers **Odhlásiť sa (rozhodca)**, **Odhlásiť sa (bufet)** or **Odhlásiť sa (admin)**: in the **Menu** on a
phone or a tablet, in a small **Odhlásiť sa** menu after the links on a wide screen (DSH-015). Each ends only its own
session on this device. If it fails, the header says "Odhlásenie sa nepodarilo. Skúste to znova." and you are still
signed in. A referee sign-out sends the referee's waiting points first; if some could not be sent, they are discarded
and the header says "Niektoré akcie sa nepodarilo odoslať, preto boli zahodené. Skontroluj skóre zápasu." (SCO-013).

**Registrácia in the header.** While the tournament's registration is open, the public site's header shows a big
orange **Registrácia** button in place of the **NAŽIVO** badge; it opens the registration form (`/t/<id>/register`,
`player-registration.md`). While registration is closed the header shows **NAŽIVO** with a small
**Registrácia uzavretá** under it. On the narrowest phones (360 px and less) **NAŽIVO** is only its orange dot. A visitor who is signed in sees only **NAŽIVO**: a phone that keeps this
tournament's personal link, a referee or buffet PIN session of this tournament, or an admin session (DSH-012
items 6 to 9). The other pages (registration, player page, referee, buffet) do not show it.

**The "How to use it" page.** **Návod na použitie** in the start page's closing section opens `/navod` (DSH-011): four numbered
walkthroughs in Slovak, for the organiser, the player, the referee and the buffet server, with a link at the top to each. The page
is the same for every tournament, needs no login and loads no data.

**Stoly (tables).** One card per table (DSH-002). The corner says whether the table is "VOĽNÝ" (free),
"NAŽIVO" (in play) or "MIMO PREVÁDZKY" (out of service). A table in play shows both players with the sets
they have won and the set in play with its points, live tap by tap, and beside a name any yellow or red card
the player has been given and a timer icon once they have used their time-out (DSH-002 item 2). While a time-out runs, the card shows **ODDYCHOVÝ ČAS** with the countdown and the name of the player who took it above the score, until the minute is over or the referee ends it (DSH-002 item 3). Under it, "ĎALŠÍ ZÁPAS" names the next
match of that table's own queue, marked "VYHLÁSENÝ" once it is called; an empty queue says so. A list
that cannot be loaded says so, with "Skúsiť znova".

**Zápasy (matches).** Every match of the tournament, 50 at a time; "Zobraziť ďalšie zápasy" loads the next
50 (DSH-003). The chips filter by "Práve sa hrá" (now playing), "Nasleduje" (upcoming) and "Odohrané"
(finished); "Všetky" shows every match, cancelled ones included. The list next to them picks one division.
The search box finds a player by name and ignores accents and case: "Kovac" finds "Kováčová". Each row
shows the players, the sets, the table and the match's state; a finished match marks its winner. A match in
play shows its points live, tap by tap. A list that cannot be loaded says so, with "Skúsiť znova"; it never
looks like an empty list.

**Skupiny (groups).** One card per locked group of every division, with its table (place, **Z** matches
played, **V** won, **P** lost, **Sety** sets won and lost, **Body v setoch** the points won and lost in those sets, RUL-008; a walkover counts as played for both players and adds no points unless it was recorded as 11:0 sets), how many of its matches are played, and its matches with their results
(DSH-004 item 1). Tied players share a place. A group appears once the organisers lock it. The table
updates by itself when a match finishes.

**The small table of a tie.** When three or more players of a group are level on wins, the matches among them decide
(RUL-008 item 3). Once those are all played, "Vzájomná tabuľka" appears below the group's table, with the same columns
counted only from those matches, and a line saying what decided, for example "Rozhodol rozdiel setov: …" with each
player's figure (DSH-004 item 6). This is why a player can stand above one with better sets in the whole group. Players
it leaves level get the next small table, or one line with their match when they are two. When it separates nobody, the
line says that all the group's matches decided, that the organiser decides (or decided), that the matches of
the players who can go through decided (a club or withdrawn player is in the tie), or that the players share the place. A tie of only two players has no small table: their match decided it.

**Who goes through.** The card's corner says how many go through ("2 postupujúci" per group, or a number for
the whole division). Players who go through are green and marked "POSTUPUJE", with a green line under the last
of them (DSH-004 item 2). With a number for the whole division a group may send more than another: 15 players
in 3 groups of 5 with 8 going through send 3, 3 and 2, the best third-placed players taking the last places.
Players tied for the last place are orange and marked "REMÍZA", and the line goes below all of them; tapping
"REMÍZA" says the organisers decide. As soon as they do, the line moves by itself. While group matches are
still to play the line follows the table as it stands and the card says "PRIEBEŽNE". A player marked "MIMO POSTUPU" plays
and is ranked like anyone but does not go through; the next player takes the place (DSH-004 item 3). The green line is
drawn under the last player who goes through, so a "MIMO POSTUPU" player ranked among the qualifying places sits above
it without the green mark (DSH-004 item 4, ADM-019 item 6).

**Play-off (bracket).** One bracket per division whose playoffs the organisers have confirmed, drawn as a
tournament sheet (DSH-005 item 1, #1053): the rounds are columns from left to right ("Predkolo" for a play-in
round, then for example "Štvrťfinále", "Semifinále", "Finále"). Every player has a square box; the two boxes of a
match are joined by a bracket line, and an elbow line runs from it into the box the winner fills in the next
round. The draw positions are numbered 1 to N down the left. Above each pair a small line shows the table once
the match has one and its state; each box shows the player's public name (or "Neurčený hráč" while a slot waits for a
winner) and the sets won, the winner in bright text. A player who skips a round on a bye is marked "VOĽNÝ ŽREB".
Under the final, **Konečné poradie** lists "1. miesto" to "3. miesto"; each place is filled once the final or the
third-place match is over (walkovers and retirements count), and shows "Neurčené" until then. The third-place
match comes last, at the bottom of the board, labelled "Zápas o 3. miesto" (DSH-005 item 3). Before any bracket is confirmed the tab says "Pavúk zatiaľ nie je"; a bracket that cannot be
loaded says so, with "Skúsiť znova", and never looks like an empty tab. On a phone the diagram scrolls
sideways. The match in play has an orange border and says "NAŽIVO" with a pulsing dot instead of its state;
it moves to the next match as soon as the scores change (DSH-005 item 2). Once a player has reached the final,
that finalist's path is highlighted: an orange left edge on each card they played on the way, the lines
between those cards drawn in orange, and a small trophy (read out as "Cesta do finále") before the finalist's
name on each of those cards and in the final. Before the semi-finals end no path shows; a path stops where the
player came in on a bye. The third-place match is never part of a path, but it is highlighted while in play.

**Víťazi (winners).** The tab appears after Play-off once the organisers have completed at least one division
(DSH-017); until then its address opens the Stoly tab. Each completed division has a podium with its name: the
winner on the highest step in the middle, second place on the left and third place on the right. Players who
share a place stand on the same step, and a place nobody took has no step. A podium appears by itself when the
organisers complete the division, on open pages within a minute at the latest. A final that is decided but not
yet completed shows no winners here, so a wrong score can still be corrected. The TV has no winners page. When
the tabs do not fit a phone's width, the tab bar scrolls sideways.

**Hráč (player view).** On the phone that opened a personal link, this tab shows that player's name,
division, place in the group, next match and table, and the matches with their results; while the match is
called, a banner names the table and the opponent (DSH-006). A club player's own view adds the note **Hráš mimo postupu** by their
place in the group (DSH-006 item 4); no other page or the TV shows it. "Otvoriť kartu hráča" opens the full player
page (`player-page.md`). A phone with no link kept says the personal link is needed; a link that no longer
works is forgotten and the tab says so. On such a phone, while registration is open, the tab also shows a
**Registrovať sa** button to the registration form; while it is closed, a small **Registrácia uzavretá** (DSH-006
item 3).

**How fresh it is.** The tabs follow the live feed: points appear as they are tapped, and a finished match,
a call or a change of the queues updates the tab within about a second. While the live connection is down
the tabs ask again every 3 seconds (LIV-006). The card **PRIEBEH TURNAJA** follows the same events; its player
numbers can be up to a minute old.
