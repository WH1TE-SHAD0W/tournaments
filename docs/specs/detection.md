# Spec: detection of registered players

- **Module:** looking up the tournament's players in the public player register of the Slovak Table Tennis Association (SSTZ, `www.sstz.sk/hraci`), the console's "Detekcie" section and the automatic flag in the players list; `apps/server/src/modules/detection`, `apps/web/src/features/detection`, the matching in `packages/rules` · **Prefix:** DET · **Epic:** #1655
- **Intent:** `context.md` §2 (admin), §6 (privacy) · **ADRs:** 0002, 0005, 0006, 0009, 0010, 0015 · **Design:** composed from the prototype's parts (ADR 0015)

## Purpose
Players registered with the SSTZ may play, but the organiser has to know who they are: a confirmed one with an active
licence gets the "SSTZ" state of the players list's toggle (Off / Klub / SSTZ, #1648) and moves to the SSTZ pool, a separate
pool of players with its own categories. One whose licence is not active stays in the normal pool. The organiser can overrule everything by hand (DET-011).
Today the organiser must recognise them by name. The app looks each player up in the SSTZ's public register,
flags the likely ones in the players list and shows the evidence in a new console section, "Detekcie". The name decides
who is found; the birth year and the sex only order several people of the same name, because what players type there is
unreliable (owner's request, 2026-12-28).

The logic comes from the owner's lookup script, checked against the live register on 2026-12-28 with common surnames
(counts only, no person's data kept):

| The script, or the register | Here |
|---|---|
| The register finds a full name only with the surname first. "Given Surname", which our form asks for ("Meno a priezvisko"), finds nobody | one word of the name is searched, the surname first, and the names are compared by us (DET-002) |
| One search per player | one search per surname, kept in a cache that is read first (DET-002) |
| A part of a word is enough, so "Ján Kováč" also finds "Kováčová Jana" | whole words only (DET-004 item 2) |
| "ml." after the name finds nobody | such additions are left out (DET-004 item 1) |
| The birth year is read but never used; a person's card shows no sex | the birth year orders the matches; the sex comes from the register's own filter (DET-004 items 4 and 5) |
| The script means to keep active licences only but does not send that filter. The register's "Aktívna" also disagrees with the licence dates (20 people against 18 for one surname) | the licence's end date decides, on the tournament's date (DET-004 item 6) |
| A licence date in another format stops the whole search | that licence is "unknown", the rest goes on (DET-004 item 6) |
| At most 240 people come back, and asking for more gives only 24. A cut-off list or a changed page looks like "nobody found" | neither is ever "no match" (DET-002 item 4, DET-005 item 2) |
| A page is loaded for a token before each search, with the name in its address, posing as a Chrome browser | one session, renewed only when refused; the name only in a request's body; the app names itself (DET-003) |

Out of scope: a copy of the whole register (19,070 people on 2026-12-28), a licence's category or a player's ranking, other
country's register, and the toggle's third state and the SSTZ pool with its categories (#1648, its own spec).

## Requirements

### DET-001 Every player is checked against the SSTZ register in the background
- **Status:** accepted
- **Delivered by:** the choice between the real and the fake register (item 6) by #1689 (`register-env.ts` and `createFakeRegister` in
  `apps/server/src/modules/detection/`, test `register-env.test.ts`); items 1, 2, 5 and 6 on the server by #1659
  (`queueNewPlayers` and `requeueRenamedPlayer` in `apps/server/src/modules/detection/queue.ts`, test `queue.test.ts`); items 3 and 4 by #1660 (`checkAll` and
  `checkPlayer` in `actions.ts` there, test `routes.test.ts`); the switch of item 6 on the screen
  waits for #1662
- **Acceptance:**
  1. A player is queued for a check by itself after a registration by QR code (REG-002), an add by hand or an import
     (REG-007), and again when their name is edited. A change of age or sex queues nothing; it only orders the found people
     anew (DET-004).
  2. A registration, an add, an import or an edit never waits for the check and never fails because of it, also when the
     register is slow, down or refuses us.
  3. Players who register before the event are therefore checked before it. "Skontrolovať všetkých" (DET-006), pressed for
     example the day before, queues only the players who have no decision and either no result, a failed one or one older
     than the cache (DET-002 item 3), so during check-in only new and unverified players are left.
  4. "Skontrolovať znova" (DET-006) checks one player and does not use the cache.
  5. Players stored before this feature are checked only when the organiser asks, so names from finished tournaments are not
     sent.
  6. The check is **on by default**. The organiser turns it on or off for the tournament with the switch in "Detekcie", the
     SSTZ panel of the organiser console (DET-011 item 5); no `.env` setting turns it off by default. While it is off
     nothing is sent, no player gets a new flag and "Detekcie" says that it is off. Tests and CI use a fake register and
     never call the SSTZ.
- **Default:** withdrawn and deleted players are not checked; waitlisted and pending ones are. A name of fewer than two words
  is not sent; its result is "manual review" (DET-005).
- **Default:** the organiser asks the SSTZ, through its contact page, whether automated searches are fine and whether it
  offers an authorised export. An export would fill the cache of DET-002 instead of the searches; its format would then be
  specified here.
- **Default:** the optional `.env` variable `SSTZ_REGISTER=fake` makes a server use the fake register, for staging and load tests.
  Unset means the real register on a production server; outside production it is always the fake one. Another value stops the
  start.
- **History:** 2026-12-28: new, owner's request with the lookup script. 2026-12-28: owner's notes: never block a sign-up,
  check ahead of the check-in, ask the SSTZ for an export (items 2 and 3, Q2). Items 4 to 6 and the Default settled by
  default, 2026-12-28. 2026-12-28: owner's answer to Q2 (#1654): "send any information needed to find the person there".
  2026-12-28: owner's decision: the check is on by default and toggled in the SSTZ panel of the organiser console, with no
  `.env` switch that is off by default (item 6).
  2026-12-28: owner's answer (#1658): staging is a
  separate environment, an optional variable makes a server use the fake register. Its name and values settled by default
  (#1689).

### DET-002 The cache is read first, and one search serves everybody with the same surname
- **Status:** implemented
- **Delivered by:** items 1 to 6 by #1689: which searches a player needs (`nextSearchStep` in
  `apps/server/src/modules/detection/search-plan.ts`, test `search-plan.test.ts`) and the cache (`search-cache.ts`,
  `SSTZ_CACHE_DAYS`, test `search-cache.test.ts`); the waiting players are worked off with them by #1659 (`worker.ts`, test `queue.test.ts`)
- **Acceptance:**
  1. The register is searched for one word of the name at a time, without case and diacritics. The last word goes first,
     because the form asks for the given name and then the surname.
  2. Before every search the app looks in its cache table (DET-010 item 1) for that word. A valid entry is used and nothing
     is sent. Players waiting with the same word share one search, so 40 players with 15 surnames need 15 searches, not 40.
  3. An entry is valid for 7 days, adjustable in the server's configuration. An entry that says "nobody" or "too many" is
     kept and used like any other. A failed search is not kept.
  4. An answer is complete when it holds as many people as the register says it found. The app asks for 240 at a time, the
     most the register gives. When there are more ("Ján" has 1,075), the answer is "too many", its people are not used, and
     the next word of the name is searched, from the last to the first. So "Vlček Ján" is found too.
  5. One complete answer is enough for a name of two words: anyone with both words is in it. For a longer name without a
     full match (DET-004 item 2) the other words are searched too, at most three words in all.
  6. When every searched word gives "too many", the full name is searched, with the last word first and then as it was typed,
     because the register finds a full name only with the surname first. When that gives no complete answer with a full
     match either, the result is "manual review" (DET-005), never "no match".
- **Example:** 150 new players with 90 different surnames send at most 90 searches, plus one for each surname that needs the
  sex (DET-004 item 5) and for each name typed with the surname first. If 70 of those surnames are in the cache, 20 are left.
- **Default:** the days of item 3 are `SSTZ_CACHE_DAYS` in the server's `.env`, 1 to 30, and 7 when it is not set. A list that
  does not hold as many people as the register says it found is `FORMAT_CHANGED` (DET-005 item 2) and is not kept. A longer
  name that nobody matches is "manual review" when two or more of its words gave "too many" or were not searched: somebody
  with just those two words would be missed.
- **History:** 2026-12-28: new, owner's request ("we might need a new cache table to check against before going online",
  "deduplicate first", "batch by shared surname only if safe"). The rule for a safe batch (items 4 to 6) follows from the
  check of the live register. The 7 days settled by default, 2026-12-28.
  2026-12-28: item 6 searches the full name too, allowed by the owner's answer to Q2 (#1654).
  2026-12-28: the Default settled by default (#1689).

### DET-003 Searches are slow, steady and polite
- **Status:** implemented
- **Delivered by:** the limits and redirects of item 7, item 8 and the name of item 5 by #1689 (`apps/server/src/modules/detection/register-http.ts`, test
  `register-http.test.ts`); items 2 and 6 and the fixed
  address of item 7 by #1658 (the adapter `sstz-register.ts`, test `sstz-register.test.ts`); items 1, 3, 4, 5 and 9 by #1659 (`worker.ts`, `pace.ts`,
  `queue.ts`; tests `queue.test.ts` and `worker.test.ts`)
- **Acceptance:**
  1. One request runs at a time, all running servers together, with a random pause of 6 to 12 seconds between two. At that
     pace about 200 requests fit into 30 minutes.
  2. One session is kept for all searches. The page that gives the session and its token is loaded only at the start and
     after an answer `401` or `419`; the refused search is then sent once more.
  3. After `429` or `5xx` the whole queue waits: as long as `Retry-After` says, otherwise 30 seconds, then 2 minutes, then 8
     minutes, each with a random part of up to 25 % added. A timeout or a lost connection counts the same.
  4. After the third repeat fails, or when `Retry-After` is over 30 minutes, the players waiting for that search become
     "manual review" (DET-005). They are not tried again by themselves; the organiser can ask for it (DET-001 items 3 and 4).
  5. The app names itself in `User-Agent`, with no person's name or address, and does not pose as a browser. A refusal other
     than those of items 2 and 3 (for example `403`) stops the queue until the organiser asks again ("Spustiť teraz", DET-006 item 10); the app does not
     work around it.
  6. What is searched is only in the body of the request, never in an address. Only what the search needs is sent: a word of
     the name or the full name (DET-002), and the register's filter for men, which is the same for everybody (DET-004 item
     5). The player's own age and sex are not needed, because the comparison is made by us. Phone, email, nickname, the
     tournament and the player's id are never sent. Checked by a test that reads every request to a fake register.
  7. The register's address is fixed in the server's code. A redirect to another host is not followed, an answer over 2 MB is
     refused and a request ends after 10 seconds. The answer is read as text: none of its HTML reaches the browser.
  8. Each failed request writes one log line with the time, the status code, the size of the answer and one reason:
     `RATE_LIMITED`, `SESSION_EXPIRED`, `REFUSED`, `UNAVAILABLE`, `TIMEOUT` or `FORMAT_CHANGED`, so a short throttle can be
     told from an expired session. It never holds the searched word or a part of the answer, which can contain names
     (PRV-005 item 3).
  9. The queue is in Postgres (DET-010 item 2), so a restart loses nothing.
- **Default:** no redirect is followed, not even to the same host (item 7); it counts as `REFUSED`.
- **Default:** a server that takes the queue over starts with a pause that is 10 seconds longer, because the one before may have lost
  it in the middle of a request (item 7). A
  `Retry-After` over 30 minutes is kept for the whole queue, up to 24 hours. A second `401` or `419` in a row stops the queue like a
  refusal. The fake register is asked every 0.1 to 0.3 seconds.
- **History:** 2026-12-28: new, owner's notes (one session, one request at a time, 6 to 12 seconds with jitter, back-off with
  `Retry-After`, no endless retries, a token refresh only when refused, clean failure logs). The waiting times and items 5 to
  7 settled by default. The owner's "response snippet" in the log is replaced by the size and a reason, because an answer
  holds people's names and birth years (PRV-005 item 3), 2026-12-28.
  2026-12-28: the Default settled by default (#1689).
  2026-12-28: the second Default settled by default (#1659).

### DET-004 The name finds the people, the birth year and the sex only order them
- **Status:** implemented
- **Delivered by:** items 1 to 9 as a pure function by #1656 (`matchRegistry`, `licenceStatus` and `registryNameWords` in
  `packages/rules/src/registryMatch.ts`, tests `registryMatch.test.ts`); item 5's search for men by
  #1658 (`sstz-register.ts`), its use for the waiting players by #1659 (`worker.ts`)
- **Acceptance:**
  1. Both names are compared as words: without case and diacritics, split at spaces and hyphens, without the additions "ml.",
     "st.", "jr." and "sr." (with or without the dot).
  2. **Name first.** A person in the register is a full match when both names have the same words, in any order. Only when
     there is no full match, a person is a partial match when all words of the shorter name, at least two, are among the
     words of the longer one (a second given name, a double surname). Part of a word is never enough.
  3. Age and sex never add or remove a match. With one match they never hide it, however far off they are.
  4. **Then the birth year**, only to order several matches. The age gives two possible birth years: the year of the
     registration minus the age, and one less. The distance is how many years the person's birth year is from the nearer
     one; the smaller distance comes first. A person without a birth year, or any person when the player has no age, comes
     last.
  5. **Then the sex**, only when the first people are at the same distance. The register shows no sex, so the app searches the
     same word once more with the register's filter for men, for every such case alike: whoever is in that answer is a man,
     the others are women. It is kept in the cache with the first answer. The player's own sex comes first; a player with the
     sex `other` or none is not compared. After that people with a valid licence come first, then the lower registration
     number.
  6. A licence is valid when its end date is the tournament's date or later, "expired" when it is earlier, and "unknown" when
     it is missing or cannot be read; an unreadable date never stops the check.
  7. The first person is offered as the likely one only when they are ahead of the second by distance or by sex. Otherwise
     nobody is preselected.
  8. A detection is **clear** when there is exactly one full match, no other full match with any licence, a valid licence and
     a distance of at most 1 year. Everything else that was found is **unclear** and needs a look at the desk. The app
     aims for clear ones, but an unclear one is flagged too (DET-007).
  9. The matching is a pure function in `packages/rules` (no clock, no network), tested with the examples below.
- **Default:** a comma splits words too, other signs around a word are left out, every kind of apostrophe is the same and `ł`, `đ`
  and `ø` count as `l`, `d` and `o` (item 1). The sex orders only the people who share the first place by distance; where it
  is known for only some of them, a person whose sex is not known comes between the player's own sex and the other one, and
  nobody is preselected by it (items 5 and 7).
- **Example:** (synthetic; registered in 2026, every licence valid)

  | Player typed | Register | Result |
  |---|---|---|
  | Ján Vlček, 36, M | Vlček Ján 1990 | clear |
  | vlcek jan ml., 36, M | Vlček Ján 1990 | clear |
  | Ján Vlček, 36, M | Vlček Ján 2012 | one match, distance 22: unclear |
  | Ján Vlček, 14, M | Vlček Ján 1990; Vlček Ján 2012 | two matches, 2012 first and preselected: unclear |
  | Ján Vlček, 36, M | Vlček Ján 1990; Vlček Ján 1989 | two matches, both distance 0, nobody preselected: unclear |
  | Ján Vlček, 36, M | Vlčeková Jana 1990 | no match |
  | Mária Kováčová, 30, F | Kováčová Mlynárová Mária 1996 | one partial match: unclear |
- **History:** 2026-12-28: new, owner's request: "the filter should be name first then others if multiple people occur as
  age and sex can be flaky"; item 8 from the owner's notes ("auto-verify clear matches", the rest for "a quick desk check").
  Its limits, partial matches and items 1 and 4 to 7 settled by default, 2026-12-28.
  2026-12-28: the Default settled by default (#1656).

### DET-005 Each check ends in a clear result, and a failure is never "no match"
- **Status:** implemented
- **Delivered by:** of item 2, a list shorter than the number the register gives by #1689 (`askRegister` in `search-cache.ts`);
  the shape of
  the page (item 2) by #1658 (`parseSstzList` in `sstz-page.ts`, test `sstz-page.test.ts`); items 1, 3 and 4 by #1659 (`worker.ts`, tests `queue.test.ts`
  and `worker.test.ts`)
- **Acceptance:**
  1. A player's check is in one of these states: not checked, waiting, found (clear or unclear, DET-004 item 8), no match, or
     manual review
     with its reason (the register refused or did not answer, its page has changed, too many people, or a name of one word).
  2. An answer without the parts the app reads is `FORMAT_CHANGED` and leads to manual review. "No match" needs a complete
     answer in the register's usual shape.
  3. A new failure keeps the people found by an earlier check of the same name.
  4. A player is checked once at a time, also when two servers run or the organiser presses the button twice.
- **Default:** "nobody" is only what the register says itself ("Žiadny hráči", checked live on 2026-12-28), in a short answer
  without a trace of a person (a card, a name, a label, a link). Parts that only some people have are ignored. A list has to hold as many people as its total says (up to 240), each with one
  name and one registration number. In a list of 5 or more,
  a birth year or licence label that nobody has means that it was renamed. Anything else is `FORMAT_CHANGED`. A person listed
  twice is kept once, with the later licence; one number with two names is `FORMAT_CHANGED`.
- **History:** 2026-12-28: new; manual review instead of endless retries from the owner's notes, the rest settled by default,
  2026-12-28. 2026-12-28: owner's answer (Q1): "not checked" is a state of its own, never "no match" (item 1, DET-010 item 2). 2026-12-28: the Default settled
  by default (#1658).

### DET-006 The console has a "Detekcie" section
- **Status:** implemented
- **Delivered by:** the section (items 1 to 11) by #1662 (`apps/web/src/features/detection/`; tests `DetectionsScreen.test.tsx`,
  `e2e/admin-detections.spec.ts`); of item 10, waking the worker by #1659 (`nudgeQueue` in `apps/server/src/modules/detection/queue.ts`,
  tests `queue.test.ts` and `worker.test.ts`); the server part of items 1 to 7 and 10 by #1660 (`/api/admin/t/<id>/detections`:
  `routes.ts`, `actions.ts` and `view.ts` there, tests `routes.test.ts` and `view.test.ts`); of item 9, the hidden-player counts and **Zobraziť všetkých** by #1723
  (`DetectionsScreen.tsx`, tests `DetectionsScreen.test.tsx` and `e2e/admin-detections.spec.ts`)
- **Acceptance:**
  1. A chosen tournament's console (ADM-011) has a section "Detekcie" (`/admin/t/<id>/detections`) after "Hráči", with a help
     message (ADM-014). Only the tournament's organiser and a platform admin can open it or use its endpoints (`401` without
     a console session, `403` for another organiser; a player of another tournament is `404`).
  2. It lists the players in five groups, each with its count: "Na kontrolu" (found or manual review, not decided; unclear
     ones first), "Potvrdení", "Zamietnutí", "Bez zhody" and "Čakajú na overenie". "Na kontrolu" is open first.
  3. Each player shows name, age and sex as registered, and each person found shows the registration number, name, birth
     year, club, the licence's end date with "aktívna", "neaktívna" or "neznáma", and a link to their page in the register,
     which opens in a new tab. The order is that of DET-004; the likely person, if any, is marked "Najpravdepodobnejší".
  4. The list has a column "Licencia" for each player: "Aktívna do <date>", "Neaktívna od <date>" or "Neznáma" (DET-004 item
     6), read from the columns of DET-010 item 3; a value set by hand (DET-011 item 2) wins and is marked "ručne". It is
     that of the confirmed person, before a decision that of the only or
     the likely person. When several people match and nobody is preselected it says "Viac osôb"; with nobody found, or
     after a rejection, it is empty. A tap on its header sorts the list by it, and a filter shows only active or only
     inactive ones.
  5. A note stands beside a person whose birth year is more than 1 year off ("Ročník nesedí"), whose sex is known and differs
     ("Pohlavie nesedí") or who is a partial match ("Čiastočná zhoda mena"). A note never hides anyone.
  6. A player in manual review shows the reason in Slovak and a link that opens the register, so the desk can look by hand.
  7. The section has the buttons "Skontrolovať všetkých" and, for each player, "Skontrolovať znova" (DET-001), shows when
     each player was last checked and, without a reload, the progress "Overených X / Y" and whether the queue is waiting or
     stopped (DET-003 items 3 and 5).
  8. It works on a phone (390×844), all buttons at least 44 px tall. All texts are in the Slovak translation files
     (I18N-001).
  9. Every player of the tournament is in the section, so it has a **search** and a **filter**. The filter is on
     **"Označení"** by default: only the players flagged in the players list (red or orange, DET-007 items 1 and 2). Its
     other values are each group of item 2 and "Všetci". The search finds players by name, ignoring case and diacritics
     (I18N-006), and searches all the players whatever the filter, so the desk finds anyone at once; clearing it brings the
     filter back. The groups' counts always count all players. When the search or the filter hides some of a group's
     players, its header says how many are shown (e.g. "Bez zhody · 15 · zobrazení 0"), and an open group whose players
     are all hidden says so in one line with a button **"Zobraziť všetkých"** that sets the filter to "Všetci" and clears
     the search, so the desk never takes a hidden group for an empty one.
  10. A button **"Spustiť teraz"** nudges the background check: the queue starts its next search at once instead of
     waiting for its next round, and a queue stopped by a refusal (DET-003 item 5) starts again. It adds no players (that is
     "Skontrolovať všetkých") and never breaks DET-003: no second search at the same time, at least the 6-second pause
     after the last search, and a wait after `429` or `5xx` is not cut short; the section then shows how long it still
     waits. Pressing it again while the queue runs changes nothing. It is off while the tournament's check is off
     (DET-011 item 5), and each press writes an audit entry without names (DET-011 item 7).
  11. A player whose check came back with **no match** ("Bez zhody", DET-005) has a **green flag** "Nenájdený" beside
     their name in this section, so the desk sees at a glance who was checked and is not in the register. The flag uses
     the theme's success colour (`--success`, PLT-012) and also carries its text, so it is not told by colour alone. It is
     shown in "Detekcie" only, not in the players list (DET-007); a player who was never checked, waits or is in manual
     review has no green flag, and a decision or a later finding replaces it.
- **Default:** at most 10 people are kept and shown per player, the first ones in the order of DET-004; above that the
  section says how many more there were.
- **Default:** a player who was never checked stands in the group "Čakajú na overenie", told apart by "Neoverované". A person's link is
  built from the registration number (the live check of 2026-12-28 found both numbers equal); with the fake register there is none.
- **Default:** "Zobraziť všetkých" also resets the licence filter (item 9), which could otherwise keep them hidden.
- **History:** 2026-12-28: new, owner's request ("a new tab in the organizator console on detections") and notes (manual
  spot-checks at the desk). The groups, the notes and the Default settled by default, 2026-12-28. 2026-12-28: owner: "the
  license activation would be another column in our tab and DB": item 4 added; its wording, "Viac osôb", the sorting and the
  filter settled by default. 2026-12-28: owner: "add filter search into that tab as all players will be in the table after
  all; on by default having filtered flagged": item 9; the filter's values, the search over all players and the counts
  settled by default. 2026-12-28: owner: "a nudge button in the detection tab, as it is done in the background, so the
  organiser can fire up the script promptly if needed": item 10; its limits (DET-003 kept, restart after a refusal, no
  new players) settled by default. 2026-12-28: owner: "when nobody found comes back it puts a green flag on the person in
  the sstz tab": item 11; its colour, text and that it stays in "Detekcie" settled by default.
  2026-12-28: the second Default settled by default (#1660).
  2026-12-28: items 1 to 11 delivered by #1659, #1660 and #1662; status implemented. 2026-12-29: owner's request (#1723): item 9 shows when the filter hides a group's players; settled by default. Status back to accepted until its build. 2026-12-29: built (#1723); the button also resets the licence filter, which could otherwise keep them hidden (settled by default); status implemented.

### DET-007 The players list flags likely registered players by itself
- **Status:** implemented
- **Delivered by:** the flag and the value of the column in the players answer (items 1, 3, 6 and 7) by #1660 (`detectionMarks` in
  `apps/server/src/modules/detection/view.ts`, `detection` on `GET /api/admin/t/<id>/players`, tests `view.test.ts` and `routes.test.ts`); in the list: the red flag, its number, the column and its filter (items 1 and 3 to 7) by #1663
  (`apps/web/src/features/players/SstzCells.tsx`; test `SstzColumn.test.tsx`); the orange flag, its number and its colour in the column (item 2) by #1664
- **Acceptance:**
  1. As soon as a check finds at least one match with an active licence, the player's row in the players list (ADM-003) shows
     a **red** flag beside the name, with no action by the organiser: "SSTZ" for a clear detection, "SSTZ?" for an unclear one
     (several people, a partial match or a birth year that does not fit). A tap opens that player in "Detekcie".
  2. Once a person has verified it, so that the player's state is "SSTZ" (DET-008, or by hand), the flag is **orange** and
     reads "SSTZ ✓". It stays as long as the state does.
  3. The red flag goes away when the organiser rejects the detection (DET-008), when the player is marked "Klub" (ADM-018),
     or when a new check finds nobody.
  4. Above the list stand the numbers of red and of orange flags, and a filter shows only the players with one value of the
     column of item 7; it works together with the search and the other filters (ADM-003 item 6).
  5. The red flag changes nothing else: not the toggle Off / Klub / SSTZ, the player's division, the draw, the standings or
     who advances. It never blocks a start or a lock. Only a person sets "SSTZ".
  6. A person whose licence is not active or unknown gives no flag; the player is still in "Na kontrolu" (DET-006) and stays
     in the normal pool.
  7. Besides the flag, the list has a column **"Overenie SSTZ"** that shows for every player how far the check is, so a player
     without a flag is never a riddle. It changes without a reload while the queue is worked off. Its values:

     | Value | When |
     |---|---|
     | "Neoverované" | not checked (`unchecked`): the player was never queued, their queue was emptied before a result, or the automatic check is off (DET-001, DET-011) |
     | "Čaká" | in the queue |
     | "Skontrolovať ručne" | manual review (DET-005) |
     | "Nenájdený" | no match |
     | "Nájdený" (red) | found with an active licence, not decided |
     | "Neaktívna licencia" | found, but the licence is not active; the player stays in the normal pool |
     | "Neznáma licencia" | found, but the licence's date is missing or cannot be read; the same applies |
     | "Zamietnutý" | a person rejected the detection (DET-008) |
     | "Overený ✓" (orange) | the player's state is "SSTZ" |

     The first value that fits from the bottom up is shown. A confirmed player whose licence is not active or unknown has
     "✓" after that value. A tap on a value opens the player in "Detekcie". The column can be sorted (ADM-003 item 7), in
     the order of this table.
- **Default:** red is the theme's `--danger` and orange its accent `--primary` (PLT-012; the app uses no WTT branding). The
  text differs too, so the two can be told apart without colour.
- **Default:** what an earlier check found keeps its flag and its value while a new check waits and after one that failed. With several
  people one active licence is enough for "Nájdený"; without one, "Neznáma licencia" comes before "Neaktívna licencia".
- **History:** 2026-12-28: new, owner's request ("an autoflag in the players section"). 2026-12-28: owner's answer to Q1
  (#1654):
  red when found automatically, orange when verified by a person; only a person sets the state. The texts "SSTZ?" and
  "SSTZ ✓", items 3, 4 and 6 and the Default settled by default. 2026-12-28: owner: the players list also has a column that
  shows whether a player is verified "as it is processed", next to the flag: item 7 added, item 4 filters by it. "Neznáma
  licencia" and the order settled by default.
  2026-12-28: the second Default settled by default (#1660).
  2026-12-28: the red flag, its number, the column and its filter delivered in the list by #1663 (items 3, 5 and 6 as the
  server answers them).
  2026-12-28: the orange flag and its number delivered by #1664; status implemented.

### DET-008 The organiser confirms or rejects a detection
- **Status:** implemented
- **Delivered by:** items 1 to 4, 6 and 7 by #1664 (`decide` in `apps/server/src/modules/detection/actions.ts`, `reopens` in
  `result.ts`, `Decisions.tsx` in `apps/web/src/features/detection/`; tests `routes.test.ts`, `DetectionsScreen.test.tsx`,
  `e2e/admin-detections.spec.ts`); item 5 by #1659; item 8 by #1669
- **Acceptance:**
  1. "Potvrdiť" on a found person stores that person's registration number as the confirmed one. What else it does depends on
     the licence (DET-006 item 4), and the button says it before the tap:
     - **active:** "Potvrdiť ako SSTZ" also sets the player's toggle to "SSTZ" (#1648), in one transaction. When the toggle's
       own rules refuse the change, nothing is stored and the screen says why. A player marked "Klub" becomes "SSTZ" only
       after a confirmation that says so.
     - **not active or unknown:** "Potvrdiť, ostáva medzi bežnými" changes no toggle: the player stays in the normal pool
       and is placed in its categories like anyone else.

     Detection never sets "Klub"; that stays a mark set by hand (ADM-018).
  2. "Iná osoba" rejects all people found for the player: the flag goes and the toggle does not change. A later check of
     the same name that finds a registration number not rejected before puts the player back to "Na kontrolu".
     So does a later check that finds a confirmed person's licence active when it was not before.
  3. Each decision can be taken back in "Detekcie". Taking back a confirmation that set the toggle to "SSTZ" also sets it to
     "Off", by the same rules.
  4. The toggle in the players list keeps working by hand. A player set to "Klub" or "SSTZ" there without a decision is
     listed under "Potvrdení" with "Označený ručne" and the state.
  5. A change of the player's name clears the decision and starts a new check; the toggle stays as it is.
  6. Each decision writes an audit entry (ADM-005) with the player's id and the decision, without a name, a registration
     number or a birth year. "Skontrolovať všetkých" writes one entry with the number of players.
  7. The requests follow PLT-001 (request id, validated input). A decision about a registration number that is no longer
     among the found people is refused (`409`, `CONFLICT`), unless it was typed in by hand (DET-011 item 3).
  8. A player in the state "SSTZ" is in the SSTZ pool and plays only in its categories. When none of them is started, they do
     not play, unless the organiser sets them back to "Off" by hand (DET-011 item 1). The rule itself belongs to #1648's
     spec. A red flag alone (DET-007) moves nobody to that pool.
- **Depends on:** the "SSTZ" state and its pool (#1648), whose spec comes first. Until #1648 is built this requirement is
  not built; the check, the section and the flag (DET-001 to DET-007) work without it.
- **Default:** a decision is taken back before another is made (`409`, `CONFLICT`). Taking back a confirmation sets "Off" only
  when that confirmation set "SSTZ" (its audit entry says so), so a state set by hand before it stays. Confirmed by hand
  with no active licence, typed or set by hand, a player stays in the normal pool. A request says whether the button was for an
  active licence, and is refused (`409`, `CONFLICT`) when that no longer holds. A confirmed player who is already "SSTZ" keeps
  the decision when a licence becomes active; a decision asked again puts the player in "Na kontrolu" whatever their state.
  Taking back a confirmation of an "SSTZ" player asks first.
- **History:** 2026-12-28: new; settled by default, 2026-12-28. 2026-12-28: owner's answer to Q3: a confirmed player becomes
  "SSTZ", not "Klub"; items 1, 3, 4 and 5 changed. The confirmation for a player marked "Klub" settled by default.
  2026-12-28: owner's answers (#1654): a person found with an inactive licence is shown, but the player stays with the
  normal ones (item 1); "SSTZ" players do not play when no SSTZ category is started (item 8). 2026-12-28: owner: the SSTZ is
  "a completely different pool of people" whose "categories work as before": items 1 and 8 say pool, not division. An unknown licence counts as not active,
  and the second sentence of item 2, settled by default.
  2026-12-28: delivered by #1664; status implemented. The Default settled by default, 2026-12-28, #1664.

### DET-009 Detections are for the organiser only and go with the player's data
- **Status:** implemented
- **Delivered by:** item 1 by #1661; items 3 and 4 for the cache by #1689 and #1658 (`sstz-page.ts`,
  `apps/server/src/modules/detection/search-cache.ts`,
  `apps/server/src/lib/expired-rows.ts`, test `search-cache.test.ts`); items 5 and 6 by #1659, moved there from
  #1660 so that nothing is stored before it can be removed; the searches of an earlier name go when
  the player is renamed (`removeDetection` and `removeTournamentDetections` in `queue.ts`,
  test `queue.test.ts`); item 2 by #1660 (the forbidden
  words in `apps/server/src/modules/public/__tests__/public-fields.ts`, test `routes.test.ts`)
- **Acceptance:**
  1. While the check is on for the tournament (DET-001 item 6), its registration form says that the name is looked up in the
     SSTZ's public register to find registered players (PRV-002). The text is live before the check is first turned on.
  2. No public page, TV mode, public or personal-link endpoint, referee or buffet answer and no export carries the flag, a
     result, a decision or anything read from the register; the public-fields test (PRV-001) covers it.
  3. From the register the app keeps only what DET-006 item 3 shows, and the sex where DET-004 item 5 needed it. The people in
     the cache are mostly strangers who only share a surname: they are used for the comparison only and shown only when they
     match a player.
  4. A cache entry is deleted within 10 minutes after it stops being valid, by the timer of PRV-003 item 4, also when nobody
     uses the app.
  5. The action that removes age and sex after the event (PRV-003) also removes every detection of the tournament and the
     whole cache.
  6. Deleting a player (PRV-004) removes their detection, also when the anonymous record stays, and the cache entries of
     every word of their name and of the full name, so a later backup holds no trace of the name there. A merge (REG-004)
     removes the detection of the deleted record.
  7. No log line, error report or audit entry holds a name, a searched word, a birth year, a registration number or a part of
     an answer (PRV-005 item 3).
- **History:** 2026-12-28: new; settled by default, 2026-12-28, from `context.md` §6 and PRV-001 to PRV-005. 2026-12-28:
  PRV-001
  to PRV-004 point here (#1654).

### DET-010 The cache and the detections are stored in two tables
- **Status:** accepted
- **Delivered by:** the tables, the enums and `tournaments.detection_on` (items 1 to 4 and 6) by #1657 (migration 0034,
  `apps/server/src/modules/detection/schema.ts`; test `apps/server/src/db/__tests__/detection-migration.test.ts`); writing
  the licence columns (item 3) after a check, an edit of age or sex and a change of the date by #1659 (`result.ts`, test
  `queue.test.ts`); computing on read (item 5) by #1660 (`view.ts`, test `view.test.ts`); after a decision
  (item 3) by #1664
- **Acceptance:**
  1. **The cache.** Table `registry_searches`, one row per searched word, shared by all tournaments: `word` (text, primary
     key: the searched word or full name, without case and diacritics), `people` (`jsonb`, not null, default `[]`:
     registration number, name, birth year,
     club, licence date), `found_count` (integer, not null: what the register said), `men_numbers` (`jsonb`, nullable: the
     registration numbers in the answer for men, null until DET-004 item 5 needs it), `fetched_at` and `expires_at`
     (timestamp with time zone, not null; index on `expires_at`). "Too many" is a `found_count` over 240 with no people.
  2. **The detections and the queue.** Table `player_detections`, at most one row per player: `player_id` (uuid, primary key,
     references `players.id`, deleted with it), `state` (enum `detection_state`: `unchecked`, `waiting`, `found`, `none`,
     `manual_review`, not null, default `unchecked`), `reason` (text, nullable), `people` (`jsonb`, not null, default `[]`), `found_count`
     (integer, not null, default 0), `decision` (enum `detection_decision`: `confirmed`, `rejected`, nullable),
     `decided_numbers` (`jsonb`, not null, default `[]`), `attempts` (integer, not null, default 0), `next_attempt_at`
     (index), `checked_at` and `decided_at` (each timestamp with time zone, nullable).
  3. **The licence.** `player_detections` also has the columns `licence_until` (date, nullable) and `licence_active` (boolean,
     nullable) of the person named in DET-006 item 4. Both are null when there is no such person, or when their
     date is missing or cannot be read. `licence_active` is true when `licence_until` is the tournament's date or later. Both
     are written again in the same transaction as anything that can change them: a check, a decision, an edit of the player's
     age or sex, and a change of the tournament's date.
  4. **Set by hand (DET-011).** `player_detections` also has `licence_override` (boolean, nullable: null follows the register)
     and `auto_check` (boolean, not null, default true); `tournaments` has `detection_on` (boolean, not null, default true).
  5. Whether the licence of any other person is valid, the order of people, the likely person, "clear" and the notes are
     computed when they are read, not stored, so an edited age, sex or tournament date shows at once.
  6. One migration adds the two enums, the two tables and the column on `tournaments`, and changes nothing else, so the
     previous image still runs on the migrated database. By the owner's decision of 2026-12-28 it is merged before the
     29 December event, as an exception to the no-migration rule after the 27 December freeze (`context.md` §3, ADR 0010).
- **Default:** the people are in `jsonb`, because they are always read, replaced and deleted together (rejected: one row per
  person). The cache is in Postgres, not in a file or SQLite, because the servers keep no data of their own (ADR 0006).
- **Default:** a wait or a stop of the whole queue (DET-003 items 3 and 5) is one row of `registry_searches`, under the key `!queue`,
  which no name can give, with its end in `expires_at`. It belongs to no player, so it outlives a deleted or renamed one
  (rejected: on the waiting players' rows, where it went with them; a table of its own, which would need another migration).
- **History:** 2026-12-28: new, the cache table on the owner's request. 2026-12-28: owner's answer to Q4: the two tables are
  approved. 2026-12-28: owner: the licence is also a column in the database: item 3 added; two columns, the date and
  active or not, settled by default. 2026-12-28: owner: everything has a manual override (#1654): item 4 added, one of its
  columns on `tournaments`. 2026-12-28: owner's decision: the SSTZ work is needed before the 29 December event, migration
  included (item 6). 2026-12-28: owner's answer (Q1 from the build of #1657): `detection_state` has a fifth value,
  `unchecked`, the column's default, for a row made before any check (a toggle or decision by hand, DET-011) and for a
  player whose queue was emptied (item 2).
  2026-12-28: the second Default settled by default (#1659).

### DET-011 The organiser can overrule everything by hand
- **Status:** implemented
- **Delivered by:** items 2, 4, 5, 6 and 7 on the server by #1660 (`actions.ts` in `apps/server/src/modules/detection/`, test
  `routes.test.ts`); the switches of items 2, 4 and 5 on "Detekcie" by #1662; items 1 and 3 by #1664
- **Acceptance:**
  1. **The player's state.** The toggle Off / Klub / SSTZ can be set by hand for every player, in the players list and in
     "Detekcie", whatever the check found or whether it ran (its own rules: ADM-018, #1648).
  2. **The licence.** Each player in "Detekcie" has the toggle "Podľa registra / Aktívna / Neaktívna". A value set by hand
     wins
     over the register everywhere the player's licence is used (DET-006 item 4, DET-007, DET-008 item 1).
  3. **The result.** Any player, also one with "Bez zhody", in manual review or not checked, can be confirmed by hand, with or
     without a registration number typed in; any detection can be rejected, and each decision taken back (DET-008 item 3).
     When several people match, the organiser can confirm any of them, not only the likely one.
  4. **The check of one player.** The toggle "Overovať automaticky" turns the automatic check off for that player;
     "Skontrolovať
     znova" still works.
  5. **The check of the tournament.** A switch in "Detekcie" turns the automatic check on or off for the whole tournament.
     It is on by default (`tournaments.detection_on`, DET-010 item 4). Turning it off empties its queue and keeps what was
     found (a waiting player with no earlier result goes back to "not checked"); turning it on again queues the players who
     have no result.
  6. What was set by hand always wins: no check, retry or renewed licence changes it; a new finding can only put the player
     back to "Na kontrolu" (DET-008 item 2). It is marked "ručne", and setting it
     back ("Podľa registra", taking a decision back) lets the register decide again.
  7. Every change by hand writes an audit entry (ADM-005) with the player's id, what was changed, before and after, without a
     name, a registration number or a birth year. The requests follow PLT-001.
- **Default:** changing the licence toggle of a confirmed player does not move them silently: the screen offers the state
  that fits the new value, and the organiser accepts it or not. A typed registration number is 1 to 10 digits and is not
  looked up.
- **Default:** "Skontrolovať všetkých" and the tournament's switch leave out a player with a decision or whose automatic check is off.
  Turning a player's automatic check off takes them out of the queue; turning it on queues them when they have no result. While the
  tournament's check is off, a check by hand is refused too (`409`, `INVALID_STATE`, field `detectionOn`). Next to a licence set by
  hand the register's date is shown only when it says the same.
- **History:** 2026-12-28: new, owner: "everything has to have manual override toggles" (#1654). The list of toggles, item 6's
  mark and the Default settled by default, 2026-12-28. 2026-12-28: owner's decision: the tournament's switch is the only
  switch and is on by default (item 5); turning it on again queues the players without a result, settled by default.
  2026-12-28: the second Default settled by default (#1660).
  2026-12-28: items 1 and 3 delivered by #1664; status implemented.

