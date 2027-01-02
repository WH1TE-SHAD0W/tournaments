# Style: Zimný turnaj 2026
**(D)** = derived, not on this page and never tried. Where the facts of your page say otherwise, they win over everything marked (D).

## 1. Idea
Everything is a table-tennis table: how a half is filled tells the fact. One large tilted table, seen from your end, carries the main match.

**Carry over:** halves, the net as limit, the white number sheet, one loud sentence on top. **Not blindly:** the tilted table as decoration; halves without two sides. The "Ukážka" strip isn't the product.

## 2. Colours
|Value|Meaning|Never|
|---|---|---|
|`#dfe7e1` floor|ground, emptied half|button|
|`#0a5f47` green (edge `#063c2d`)|half in play, won, going through|button, text|
|`#0d2019` ink|text, controls, chosen, labels|a half|
|`#ff7d1f` orange|**you**: whom the screen speaks to, or follows|text, button, error|
|`#fff`|lines, sheets, fields, text on green and ink|ground, text on orange|
|`#c3d2c8`|lines between rows|control edge|
|`#ffd400`, `#d3121b`|cards|errors|

Orange on floor is only 2:1: always with a name. Referee: no orange; hall: only a called match, both halves (D).

## 3. Outcomes and states
Green dashes = still to come, ink dashes = doesn't count. Always add the word.

|State|Look|Word|
|---|---|---|
|Waiting|no fill, 2px green dashes; large table keeps white lines|**čaká**|
|Called|as waiting, plus ink label. To the called, and in the hall (D): filled table, white sheet "stôl 1" on it|**vyhlásený**|
|Going on|both halves green, points, sets on the net, ball at the server|**hrá sa**|
|Timeout|no ball; T and seconds at the player, strip on the net shrinks|**oddychový čas**|
|Done|one half filled, one empty, set scores below|**odohrané**; the moment: "Koniec zápasu"|
|Won|half stays filled|**výhra**|
|Lost|half empty, ink text|**prehra**|
|Walkover|as done, word on the net|**kontumácia**|
|You|filled half orange; empty half orange ring inside, 5px, large 8px; row: 8–10px bar left|none|
|Chosen|ink fill, white text; chosen table: its number sheet turns ink (D)|none|
|Going through|green row above the net|**postupuje**, below it **nepostupuje**; "zatiaľ" until final|
|Blocked|2px ink dashes around the row|**mimo postupu**; withdrawn, no dashes: **už nehrá**|
|Disabled (D)|3px ink dashes, no fill|reason beside it|
|Free table|green dashes, no names|**voľný**|
|Out of use|two narrow green boards; sheet in ink dashes|**mimo prevádzky**|
|No connection|top bar ink; green turns `#8fa69a`, ink text; orange turns 135° stripes, 9px, `#f0a471`/floor; no ball|**Bez spojenia, skúšame znova**, "stav z 13:42:00"|
|Loading|two torn green-dashed halves, ball runs between|**Načítavame turnaj**|
|Failed|same, ball still; button "Skúsiť znova"|**Turnaj sa nepodarilo načítať**|
|Nothing found|green dashed box|what to try|
|Sent (D)|your half orange with your name|**Prihláška je odoslaná**|

Where the page strays, this is right:
- "vyhlásený", not "Vyhlásený zápas", and never "voľný" with it.
- "čaká" is the state; "Nasleduje" introduces a table's next match, in a timeout too.
- "Načítavame", not "Načítavam": the product is "my".
- Your waiting half has the ring, not the hall list's bar.
- While loading, the button looks disabled. Referee offline: only the bar changes (D).

## 4. Words
Slovak, short, no exclamation marks. **Ty** to player, visitor, referee, in the form: "Choď k stolu 1", "Zadaj meno" (D). The hall addresses nobody: "K stolu 1: Matej Slivka, Norbert Dvorský" (D); so for any other called player, never "ide k stolu". No gendered verbs: "výhra", not "vyhral".

**One name each:** stôl, zápas, set, bod, hráč, súper, rozhodca (D), divízia, skupina, play-off, semifinále, finále, víťaz, porazený, žltá/červená karta, osobný odkaz, registrácia (what one does), prihláška (what one sends).

**Written:** 13:42; 41 s; 29. 12. 2026; 11:8, near or left player first; 41 z 50; 1. miesto; Muži 18–35; Adam Kováč – Boris Horváth; 12,50 € (D). Hard space after one-letter words, before units. Labels lower case, headings capital (play-off's "semifinále" too).

"Celý deň:" becomes "Všetky zápasy:"; "Každý z nich…" goes.

## 5. Type
Archivo only: `archivo-latin.woff2`, `archivo-ext.woff2` (Slovak letters). Size, weight/width/line height:
- **h1** clamp(2rem,9.6vw,2.7rem), from 900px clamp(2.6rem,4.6vw,4rem); 800/80%/1; long ones 66%.
- **h2** 1.5rem, 800/80%/1.1.
- **Text** 1.0625rem, 500/100%/1.35. Under a table 1rem, 500/82%/1.25. Smallest .9375rem.
- **Name** 1.0625rem, 600/82%/1.08. Never capitals or cut: narrower, then wrapped. A call uses the first name.
- **Number** 3rem, lists 1.9rem; 800/88%/.86, `tabular-nums`, larger than the name. Large table: .47 of its width.
- **Hall (D):** the same steps, enlarged together; table number, names, points and the call largest. How large the smallest may be, the facts of that page decide.

## 6. Space and form
- Sides 16px, from 600px 28px; content to 1440px. Gaps: sections 22px, under headings 10px, tables 14px.
- Corners 0. Table: 3px white line, 1px green outside; middle line 4px, 8px over the edge.
- Shadow only under ball, large table, sheet (`0 7px 0 -1px #0d201966`), main action.
- Top bar 48px, wide 56px: tournament, "13:42, naživo". Phone tabs at the bottom, 58px; none on form, referee, hall (D).
- From 900px: columns 1.12fr 1fr, gap 48px, both from the top; lists in three. Nothing for one side: full width.

## 7. Controls
Touch at least 44px, referee 64px; a whole half scores the point (D).
- **Main action (D; the page has none):** ink fill, white 800/80% 1.5rem, 64px high, full width on phones, sheet's shadow. Pressed: 5px down, no shadow. One per screen: "Zaregistrovať sa", "Začať zápas".
- **Lesser button:** no fill, 3px ink, 48px, 700. Pressed: ink fill. "Vrátiť bod" (D).
- **Filter, choice, tab (no border):** 2px ink, 44px, 600/84%. Chosen: ink fill, in forms with ✓ (D).
- **Field:** white, 3px ink, 50px, 600 1.25rem; label above, 700.
- **Checkbox (D):** 28px, 3px ink; checked ink with white ✓.
- **Link:** underlined. **Focus:** 3px ink, 3px away, white between; in fields inside.
- **Error (D):** ink strip on the field's lower edge, white 700: "! Zadaj meno". A form's main action is never disabled; it leads to the first error.
- **Call bar:** orange, 56px, while your table is out of sight.

## 8. Movement
**A** `cubic-bezier(.5,0,.12,1)`, tables; **B** `cubic-bezier(.22,.8,.24,1)`, small things.
- Point: figure 1.5→.94→1, 380ms B; half flashes white, 700ms.
- Serve: ball hops over the net, 620ms, large 700ms, ease-out.
- Lost: fill slides away from the net, 800ms A.
- Call: table grows, 800ms A; sheet falls on it, 620ms; at play it moves aside, 850ms A.
- Table opens 950ms, turns 850ms, A. Hide the ball meanwhile.
- Becoming yours: orange slides in, 750ms A.
- Winner's line draws itself, 1s. Call bar drops in, 250ms B. Timeout strip: 1s linear. Loading ball: 700ms each way.

Headings, buttons, tabs never move; nothing blinks or pushes. Reduced motion: no movement.

## 9. Marks
No icons, no emoji. **White ball** serves. **T** timeout used; with seconds, running. **Tilted card** yellow or red. **White sheet** table number. **Net** limit for going through. **Stacked bars** place in the group. **Green line** winner's way, thick once decided; **ink dashes** loser's. **Small circles** matches: full, white (now), empty. **✓** chosen, **!** error (D).
