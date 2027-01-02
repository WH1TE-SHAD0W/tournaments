# Obrazovka v hale: what it must do

One page of a web app that runs a one-day table tennis tournament. A computer in the hall opens it in the morning in a plain browser, a projector throws it on the wall, and nobody touches it until the evening. No login, no sound.
Everything on it is in **Slovak**, correct, with diacritics.

## Who looks at it, and for what
| Who | Where | Wants |
|---|---|---|
| **Players** between matches (28 today, children among them) | at the other side of the hall, ten metres away or more, with a bag, without glasses | am I called, to which table; who is before me |
| **Spectators, parents** | in the stand | how it stands at each table; who is who; who goes through |
| **Everybody** | a glance in passing | how far the tournament is |
Nobody can ask it anything: what isn't on it when somebody looks up isn't there for them.

## What it shows
1. **Tables,** the most important part and on for most of the time. Each table is free, in play or out of service.
   - In play: both players, sets won, the points of this set, live; the points of the sets before; who serves; the group or the round; the referee's name (it says so when there is none); how long this set and the match have lasted; cards given and
     used timeouts, at the player.
   - **Called:** the table is free and its next match is called: both names and that they are to come. That is what players look for.
   - **A timeout is running:** who took it, the countdown of one minute, and the score still well readable. The other tables go on as usual.
   - **Next:** up to three matches of that table's own queue, in their order, with the group or round. An empty queue says so. A table out of service has none.
   - A finished match stays with its sets, without a serve and without running times, until the table moves on.
2. **Groups,** one division at a time, under its name: for each group place, player, won matches, sets, points; who goes through, with a visible limit after the last of them, "for now" while matches are left; "mimo postupu" for somebody who is
   ranked but doesn't go through. Only divisions without a playoff bracket: also a finished division that never had one, whose table is its result. A group is never split.
3. **Playoffs,** for each division that has a bracket: who meets whom, who goes where next, results, the match in play live, the third-place match, and at the end places one to three. The connections between the matches must be seen. A
   bracket of 16 fits too.
4. **How far the tournament is,** always there, whatever part is on: matches played of all, players present, players in play. Before the first match it says that the matches haven't begun.
5. The name of the tournament and the hall.

## How it takes turns
Not everything fits at a size that can be read. So the parts follow each other by themselves: tables for two minutes, then the groups, 20 seconds for each screenful, then a bracket, 40 seconds, then the tables again.
- More than six tables take two turns of 15 seconds each, split evenly, within the tables' time. There can be ten.
- Several divisions with groups: one after the other, the youngest first. Several brackets: one in each round, in turn. When something needs more than one screenful, it says which one it is, of how many.
- Without groups and without a bracket the tables stay all the time.
- What happens while another part is on is there when the tables come back. Whether a call can be seen in the meantime too is yours to decide.

## How it behaves
- Points appear as the referee taps them, within about a second. A new match, a finished one, a winner who goes on: by themselves.
- **Everything fits.** Nothing to scroll, nothing cut off, no name shortened, with the longest names, six tables in play and full queues.
- **What must be read from ten metres:** the number of the table, the names, the sets, the points of this set, the call, who goes through. Those are the largest. The smallest text on the screen is still readable from there as well, with
  strong contrast: a cheap projector swallows thin lines and small differences between tones. A difference in tone or hue alone never carries a meaning.
- **The connection is lost:** the last state stays, the screen says that it isn't live, tries again every three seconds and catches up by itself. Old numbers never look live. Nobody is there to press anything.
- **Nothing could be loaded at all:** it says so and keeps trying. It never looks like an empty hall.
- **Nothing is being played** (morning, a break, the evening): each table says that it is free, and the screen still tells how far the tournament is. After a reload it goes on by itself.
- Times count by the server's clock; the computer in the hall may be wrong.
- For somebody who asked their computer for less movement, nothing slides or fades.
- Best of three sets here; five and seven exist. A set goes to 11, two ahead. The serve changes every two points, from 10:10 every point.

## Never
- Age, sex, contact details, a real name behind a nickname ("Kubo" is all there is), why someone is "mimo postupu", why someone withdrew, how many players are missing. No times for coming matches: nobody knows them. No numbers that aren't in
  the data or counted from it. No sound, no advertising, no organiser functions.

## Words
stôl, zápas, set, bod, skupina, kategória (division), play-off, štvrťfinále, semifinále, finále, zápas o 3. miesto, postupuje, mimo postupu, oddychový čas, kontumácia (walkover), vyhlásený (called), práve sa hrá, nasleduje, odohrané, voľný,
mimo prevádzky, podanie (serve), žltá/červená karta, rozhodca, prítomní, hrajú, bez spojenia.
