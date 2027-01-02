# Verejná stránka turnaja: what it must do

One page of a web app that runs a one-day table tennis tournament. This page is public: no login, open on the phones of everyone in the hall, on a laptop at home, live.
Everything on it is in **Slovak**, correct, with diacritics.

## Who opens it, and for what
| Who | Where | Wants |
|---|---|---|
| **A player** (28 today, children among them) | in the hall, phone in hand, between matches, sometimes nervous | when and where do I play next, against whom; am I called; where am I in my group, do I go through |
| **A spectator, a parent, a friend** (up to 250 at once) | in the stand, or at home | what is being played now and how it stands; how is *my* player doing; who is winning |
| **Both, later** | at the end | who won |
They open it many times a day, for seconds.

## What it shows
1. **Tables.** Each table is free, in play or out of service. In play: both players, sets won, the points of this set, live; who serves; cards given (yellow, red); who has used
   their timeout. While a timeout runs: who took it and the countdown of one minute, with the score still readable. Also the next match of that table's own queue, and whether
   its players have been called.
2. **Matches.** All of them; now playing, coming, finished; by division; a player can be found by name, without accents and capitals ("kovac" finds "Kováč"). A finished match
   shows its winner. A walkover has no points.
3. **Groups.** For each group: place, player, matches played, won, lost, sets, points in the sets, and its matches. Who goes through, with a visible limit after the last of
   them, "for now" while matches are left. Someone marked as outside the qualification is ranked like everyone, doesn't go through and is told so with "mimo postupu". When three or
   more are level on wins, the matches among them decide: show that small table and what decided it, because people ask.
4. **Playoffs.** For each division that has them: who meets whom, who goes where next, results, the match in play, the third-place match. The connections between the matches must be
   seen. Before a division has a bracket the page says that it is still to come.
5. **Winners** of each finished division, places one to three. Only for divisions that the organiser has finished.
6. **My tournament,** on a phone that has opened a personal link: my name, my group place, my next match and table, my results; when I am called, that comes first and can't be missed. On other
   phones: how to get it (the personal link from registration), nothing more.
7. **How far the tournament is:** players present, players in play (those still in the tournament, or those at a table now: the page says which it means), matches played of all. The total grows when playoffs are drawn; until then the page says that they will be added.

## How it behaves
- Points appear as the referee taps them, within about a second. When the connection is lost, the page says so, keeps the last state and catches up by itself. Old numbers never look live.
- Something that can't be loaded says so and can be tried again; it never looks like an empty list.
- Everything can be linked to and is still there after a reload. How the page is divided is yours to decide.
- Best of three sets here. A set goes to 11, two ahead. The serve changes every two points, from 10:10 every point.

## Never
- A person's age or sex (the names of the divisions, as in the data, are public), contact details, a real name behind a nickname ("Kubo" is all there is), why someone is "mimo postupu", why someone withdrew. No times for coming matches: nobody knows them. No numbers that aren't in
  the data or counted from it. No advertising, no organiser functions.

## Words
stôl, zápas, set, bod, skupina, play-off, semifinále, finále, zápas o 3. miesto, postupuje, mimo postupu, oddychový čas, kontumácia (walkover), vyhlásený (called), práve sa hrá, nasleduje, odohrané, voľný,
mimo prevádzky, podanie (serve), žltá/červená karta.
