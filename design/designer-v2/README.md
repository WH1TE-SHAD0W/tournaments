# design/designer-v2: a second design for four pages (owner-owned, read-only for agents)

**Read-only, like `design/v0`.** It is a source for work downstream: agents build from it in `apps/web/src/` and never change, move or reformat anything here. What is wrong in it is fixed in the app, not in this folder.

Made by the factory's designer, and **the design to port since ADR 0028**. **The specs and the docs supersede it:** `docs/` decides what a screen does, shows and says; this is only the look. That holds for the `REQUIREMENTS.md` in these folders too, which were written for the demos. The colours are Choppa's (PLT-012), not the demos': the orange `#FF6A13`, dark and light, with green tables.

One design, four pages. All of them are demos with made-up people and results: no server, no login, nothing is stored.

| Folder | Page | Code | Score |
|---|---|---|---|
| `1-public-page` | live page for players and visitors, on a phone | unpacked from the built file | 41 and 39 of 45 |
| `2-tv` | screen in the hall, 1280x720 and larger | unpacked from the built file | 39 and 40 |
| `3-registration` | a player or a parent registers | original source | 39 and 40 |
| `4-referee` | scoring on a phone | original source | 41 and 41 |

## In each folder
- `view/`: the page as it was judged. Open `index.html`. The strip at the top switches between the states.
- `code/`: the readable code.
- `REQUIREMENTS.md`: what the demo was made to do; `docs/` supersedes it. `FEATURES.md`: the same as a list to tick off.
- `STATES.md`: every state and how to open it.

`STYLE.md` holds for all four: colours, one look and one name for every state, words, sizes, controls, movement.

**About the code.** In `1-public-page` and `2-tv` the original source wasn't kept. Layout, class names, texts and `style.css` are readable, but variables in `app.js` have one-letter names and a small copy of Preact is inside. Take the
look from `style.css` and the behaviour from `docs/specs/`, and write the components again. `3-registration`: `npm install`, `npm run build`. `4-referee`: `node build.mjs`.

## How to build it for real
1. **Share first:** colours, type, the table with its two halves, the number sheet, the net, the button, from `STYLE.md` and `style.css`. All four pages use them.
2. **Then page by page,** in `apps/web/src/features/`: `dashboard`, `tv`, `referee`, `registration`. One issue for each.
3. **Replace the demo data** with the real one. `tournament.json`, `tv.json`, `referee.json` and `registration.json` show what each page needs. Everything called demo, and the strip at the top, goes.
4. **What the server must decide,** not the page: who may score a match, each point counted once, whether a nickname is free, whether registration is open.

For the first issue:

> Build the public page from `design/designer-v2/1-public-page` in place of its `v0` design. `view/` and `STYLE.md` are the look; the specs and the docs decide everything else. Use our real data and API, not the demo. Fix what the README lists for this page.

## Fix while building
**Public page**
- "ide k stolu 1" for somebody who was only called. Say "vyhlásený, stôl 1".
- Show how many players are in play; drop "Každý z nich je v rozpise zápasov".
- During a timeout the table's next match is missing.
- A table with a called match says "voľný" in large letters.
- When the table turns, the ball covers a number.
- In Groups one can't search for a player. Put the search there too.
- On a wide screen the left half is empty; the navigation comes last for the keyboard.

**TV**
- Play-off with 16 players: names are smaller than the empty places, matches in play have no table number, lines touch the letters.
- The header is too close to the upper edge.
- Names get small when the hall is full.
- Say "kontumácia" where a win has 0:0.
- The yellow and the red card look the same without colour.

**Registration**
- After an uncertain sending and a second try, two sentences contradict each other: "Nevieme, či prihláška prišla" and "Hráč nie je prihlásený".
- With a nickname, the confirmation must say which name is public.
- The send button is far down on a phone.
- Without JavaScript, what happens to the data is missing.

**Referee**
- **Points can get lost:** quick taps right after a question closes, and two taps on opposite halves within 0.3 seconds. Fix this first.
- Without a connection the list of matches still changes as if it were live.
- "Skontroluj skóre" disappears with the next tap. It should stay until it is confirmed.
- Wrong sides can't be corrected once the match runs.
- Say once that a tap on a half is a point: two test readers only guessed it.

## Before it goes live
Try each page with a real phone, a real referee and the real screen in the hall. The readers and critics were played by an AI. The font is Archivo (SIL Open Font License).
