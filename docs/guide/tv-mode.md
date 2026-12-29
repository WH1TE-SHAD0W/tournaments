# Organisers: the TV screen for the projector

Open `/t/<id>/tv` (`<id>` is the tournament's address, as in its row on `/turnaje`) on the computer connected to the venue's projector or TV, in a plain browser,
and press **Na celú obrazovku** at the bottom right (or F11) for full screen. The button then reads **Zrušiť celú
obrazovku**; pressing it or Esc leaves full screen, and the label follows either way. A browser that cannot go full
screen shows no such button (DSH-007 item 1, #1310). The screen is made for 1920×1080 and needs no login. It has no
sound, and it runs by itself: nobody has to touch it during the day (DSH-007 items 1 and 5). When you do want to steer it, see
**Steering the rotation** below. Its link, **Späť na turnaj** at the bottom right, goes back to the
dashboard's Tables tab (#1000); you can also close the tab.

**Everything fits the screen.** Every page (the tables, the group standings, the brackets, the sponsors and support) fits 1920×1080 with
nothing cut off and nothing to scroll. When a page holds more than fits (6 cards with long matches and their queues,
a large bracket), it is drawn slightly smaller as a whole rather than cut off (DSH-007 item 1).

**How far the tournament is.** On every page, on the right under the title, the TV shows the matches played with
a bar and a percentage ("45 / 120 zápasov"), **Prítomní** and **Hrajú** (DSH-007 item 7, DSH-016). Before the
first match it says "Zápasy ešte nezačali". While the connection is down it keeps the last numbers. The block
takes no room from the cards.

**What it shows.** The header names the tournament and the venue. Under **Práve pri stole** there is one
card per table: its label (STÔL 1, STÔL 2, …) and, while a match is in play, the match format (NAJLEPŠÍ Z 5) and
the score laid out like a tennis TV overlay (see **Score** below), and the status: **SET PREBIEHA** while the match is on (the
card is outlined in orange), **ZÁPAS UKONČENÝ** once a player has won the sets needed. When a free table's
next match is called, its card shows both names and **VYHLÁSENÝ** (TAB-005 item 1). A free table says
**Stôl je voľný**; a table taken out of service says **Stôl je mimo prevádzky**. Under the match, each card
lists **NASLEDUJÚCE ZÁPASY**: the next three games of that table's own queue, in queue order (01, 02, 03), as
"name **proti** name"; a called match is already the card's own, so the list starts after it. An empty queue
says **Rad je prázdny**; a table out of service shows no list (DSH-007 item 2). Names are always full; age and
sex are never shown (PRV-001).

**Stage line.** Each match on a card says which part of the event it belongs to: the match in play, before
**ROZHODCA**, a called match under its players, and each queued game at the end of its row. A group match shows
its group (**Skupina B**). A playoff match shows the round being played, named from the bracket size:
**Osemfinále** (16 players), **Štvrťfinále** (8), **Semifinále** (4), **Finále**, and **O 3. miesto** for the
third-place match. A play-in round shows **Predkolo**, an earlier round of a bigger bracket shows **Kolo 1**, **Kolo 2**, …,
and a tie decider shows **Rozhodujúci zápas** (DSH-007 item 2).

**Score.** Each player has one row: the full name (or the nickname of a player who chose one), a small orange dot beside the player who serves (it moves at
each change of serve), **SETY** with the sets won in orange, then one column per set with that player's points in
it, numbered **1**, **2**, **3** … in the head. A column appears for each finished set, plus the set in play, which
is always the last column, drawn bigger on an orange tint; there is no separate points column. In a finished set,
the winner's points are orange. A best of 5 that ends 3–0 shows three columns. Once the match is over there is no
serve dot and no highlighted column: only the sets played stay, with **ZÁPAS UKONČENÝ** (DSH-007 item 2, #1308).
A screen reader reads a row as "Sety 1, 1. set 11, 2. set 0, 3. set 7, podáva".

**Times.** Under the referee, **TRVANIE SETU** runs the time of the set in play beside the
status, and **TRVANIE ZÁPASU** the time since the match's first set started, second by second (DSH-007 item 2). Both
come from the times the server stamped, on the server's clock (SCO-014), so every screen shows the same time whatever
the venue computer's clock says. A set or match without a stamped start shows **—** for its time; once the match is
over, the running times stop and the set columns stay until the table moves on. Sets have no times of their own.

**Time-out.** When a referee starts a time-out, that table's card switches to a time-out view: **ODDYCHOVÝ ČAS**
with a countdown from **01:00** in large orange type, second by second, the name of the player who took it, and
the score (both players' rows, as above). The next games stay below. The card
returns to normal when the minute is over, the referee ends the time-out early or takes it back (SCO-009 item 1,
DSH-007 item 2). Only that table's card changes; the pages and the rotation go on as usual. The end time comes from the server, and the screen reads the server's clock from each
answer, so a venue computer whose clock is a few minutes off still counts down the right time.

**Cards and used time-outs.** Beside each player's name the card shows a yellow or red card once the referee gives
it (SCO-016 item 7), and a timer icon once that player has used their time-out (SCO-009 item 6). The timer icon
follows the tournament's setting **Ukazovať na TV využitý oddychový čas** (on by default; see
[admin-tournament.md](admin-tournament.md)); the cards always show.

**More than 6 tables.** Up to 6 tables fit on one page. With 7 to 12 tables the cards are split evenly over
two pages (7 tables: 4 and 3; 12 tables: 6 and 6) and the pages alternate every 15 seconds; a **STRANA 1 / 2**
pill under the title says which page is on screen. Both pages stay live while the other one shows (DSH-007
item 3). At full HD width the cards sit three to a row.

**The referee.** Once a match has started, its card shows **ROZHODCA:** and the name the referee typed on their phone,
under the score (SCO-003 item 3); after a referee takes the match over, the new name. A started match with no typed
name shows **ROZHODCA: —**. Before the start, a free or called table shows no referee.

**Rotation.** (The times are the ones a TV starts with; see **Steering the rotation** to change them.) The tables stay on screen for 2 minutes (with two pages, alternating every 15 seconds); then the locked groups' tables (place, wins, sets, points)
show, one division at a time, for the divisions still playing their groups: each page holds the groups of one division only, headed with its name (**Deti — skupiny**,
**Ženy — skupiny**), and the divisions come in the order of the divisions screen (youngest first). Each page stays
20 seconds. When a division's groups do not fit one screen they are split into several pages of whole groups, as many
as fit. Every page is shown in the same round, one after another, so the standings part of a round lasts 20 seconds
times the number of pages; with more than one page a **STRANA 3 / 5** pill under the title counts the pages across the
divisions (DSH-007 items 3 and 4, #1310, #1318). On a screen smaller than the TV layout the standings are one page to
scroll, grouped per division under the same headings. Then, once a division has playoffs, **Pavúk play-off** shows
its bracket for 40 seconds (twice a standings page): the same tournament sheet as the **Play-off** tab (rounds as columns, a box per player,
elbow lines, the match in play marked **NAŽIVO**, the final placings and the third-place match under the final),
scaled to fit the screen without cutting anything off. With brackets in
several divisions, each round of the rotation shows the next division in turn. Then the tables come back (DSH-007
item 4). Once a division's bracket is confirmed the TV shows its bracket and no longer its group tables, also after the
division is completed; when every division is in its playoff there is no standings page, and the bracket follows the
tables. A division that finishes from its groups without a bracket keeps its tables. The change happens on the screen by
itself. Before any group is locked and with no bracket, the tables stay on screen all the time, unless there are sponsors or support is on.

**Steering the rotation.** Move the mouse or press a key on the TV's computer and the controls appear in the middle of the
bottom line; they fade out 5 seconds after the last move or key and never take room from the cards (DSH-007 items 8 to 16, #1626).

- **Pause.** The first button stops on the page on screen; its scores stay live and **POZASTAVENÉ** shows under the title.
  Press it again to go on from the same point. A reload always starts running.
- **The dots** are the pages of the round, in order: the tables (one dot, also with two pages), each page of the group
  tables, the bracket, the sponsors and support. The dot of the page on screen is a bar that fills until the switch, with the
  countdown beside it (**o 12 s**). Point at a dot to see its page small, live, with its name and time. Click it to go there:
  that page starts its time again and the rotation goes on from it.
- **The eye** takes the page on screen out of the rotation; the TV goes to the next one. It works by kind of page, so hiding
  one page of group tables hides all of them. A hidden page has a dashed dot: click the dot and press the eye again to put it
  back. The last kind of page still shown cannot be hidden.
- **ČAS STRANY** with **−10 s** and **+10 s** sets how long this kind of page stays, from 10 seconds to 5 minutes. With two pages
  of tables the shortest is 30 seconds, so that both are seen.
- **Keys**, also from a presenter's clicker: the right arrow or Page Down shows the next page, the left arrow or Page Up the
  previous one (both skip hidden pages), and Space pauses or resumes.

The page times and the hidden pages are remembered on this computer only, in its browser, also after a reload. Another TV or
a phone is not changed. A private window forgets them when it is closed. If a page is missing from the TV, look for a dashed dot.

**Projector mode.** If the hall's projector shows the TV too dark or too small, switch to the look made for projectors. Move
the mouse or press a key, then press **Režim pre projektor** at the top right (DSH-007 item 18, #1698). It shows the same
pages, live scores and controls with bigger type and stronger contrast:

- Each table is a card filled for reading from about 15 m (#1726): its number large on orange, the two names as large as they
  fit (a long name takes two or three lines), the sets won and the points of the set in play. The orange dot marks who serves.
  Under them stand the set's and the match's time and the points of the finished sets, in the order of the names (**11:7 9:11**).
- Fewer tables on the page give larger cards; two tables stand one above the other.
- The queue lists the next two games, or one under a match in play when six tables share the page. A time-out shows as a frame
  under the names with the player and the countdown; with six tables that table's queue is hidden until it ends.
- The header has the page's name, **Prítomní**, **Hrajú**, the progress and the page (**Strana 1 / 2**). A paused TV shows
  **POZASTAVENÉ** there, in the place of **NAŽIVO**.
- The bracket page shows the round being played, up to four matches at a time, very large: the table, the names, the sets won
  and, in a match in play, the points. Beside them stand the matches their winners go to. A bigger round is split into parts, each a page
  with its own dot and the bracket's page time (**Strana 1 / 2**); a round of 16 matches is four parts. When the last match of a round
  is finished, the page moves on to the next round by itself. A later match that can be played already (byes brought both
  players there) has a page of its own after them, so no match in play is missing.
- The small map on the right shows the whole bracket with the part on screen framed in orange, and matches in play in green.
- From the semifinals on, one page shows the semifinals, the final, the third-place match and **Konečné poradie**.

The button, now **Bežný vzhľad**, switches back. It fades out with the other controls. The choice is remembered on this
computer only, for this tournament, also after a reload; without one the TV opens in its usual look.

**Light or dark.** The sun or moon button beside it switches the TV between the dark and the light theme, in both looks, and fades
out with the other controls (PLT-012 item 5, #1709). Try the light one if the hall is bright. It is the same setting as on every
other page: the TV also follows a change made in another window of the same browser, for example in the console.

**Partneri turnaja.** When the tournament has sponsors, each round has one page of them for 20 seconds, after the
standings and the bracket: every sponsor on a card that shows the logo large on a white panel, with the name and text under it,
grouped by category. The cards fill the screen: two sponsors stand side by side at full height. Many sponsors and
long texts are drawn smaller, so keep the texts short. The TV reads the list again every minute, also while the
connection is down; if it cannot be read, the last one stays. A new sponsor shows the next time the page comes up
(SPN-008).

**Podpor nás.** While support is on ([admin-support.md](admin-support.md)), each round ends with one more page for 20
seconds, after the sponsors: the bank-transfer QR code large in the middle, **Naskenuj v bankovej aplikácii**, the
recipient's name and the IBAN. Your text stands above the code; a text that does not fit on two lines there is left
out, so keep it short (about one sentence). Switching support on or off reaches the screen within a minute, with no
reload (SPN-013). At the rehearsal, scan the code from the back row of the hall.

**How fresh it is.** Points appear as the referees tap them. A finished set or match, a new match on a
table or a change of the groups reads the screen's data again within about a second. If the data cannot be
loaded, the screen says **Stoly sa nepodarilo načítať. Skúšame to znova.** and tries again every 3 seconds
by itself.

**When the connection drops.** If the venue Wi-Fi or the live feed goes down, the screen keeps showing the last
data it had (tables, standings and bracket) and the **NAŽIVO** in the top right corner becomes a small yellow
**BEZ SPOJENIA** badge. Meanwhile it asks for fresh data every 3 seconds (the sponsors every minute, as always); when the connection is back the badge goes,
**NAŽIVO** returns and the screen reads everything again by itself (DSH-007 item 6, LIV-006 item 3). Nothing needs
to be pressed; if the badge stays, check the venue computer's network.

