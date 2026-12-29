# Spec: sponsors and support

- **Module:** the tournament's sponsors, their logos, the public card, the TV page and the buffet thank-you; the support page with a bank-transfer QR; `apps/server/src/modules/sponsors`, `apps/web/src/features/sponsors` · **Prefix:** SPN · **Epic:** #1386, #1489
- **Intent:** `context.md` §2 (roles), §6 (privacy) · **ADRs:** 0006, 0010, 0015 · **Design:** composed from the prototype's parts (ADR 0015)

## Purpose
The organiser lists the tournament's sponsors with a category, an optional text, link and logo. The public site and the
TV show them, and a player who has just been served at the buffet sees who supplied the food (owner's decisions of
2026-12-21 and 2026-12-22 on #1387). Sponsor data is public by design (company names and logos) and holds no player
data. Out of scope: payments or contracts, which meal a serving was, click statistics, sponsors on diplomas or exports,
organiser-defined categories.

The organiser may also show how to support them with a direct bank transfer (SPN-011 to SPN-013, owner's decision of
2026-12-24 on #1490). The app shows bank details and a QR code only: it takes no payment, and never learns who paid or how
much.

## Requirements

### SPN-001 A tournament's sponsors are stored in one table
- **Status:** implemented
- **Delivered by:** #1388 (`apps/server/src/modules/sponsors/schema.ts`, migration 0029; test
  `apps/server/src/modules/sponsors/__tests__/sponsors-schema.test.ts`)
- **Acceptance:**
  1. Table `sponsors`: `id` (uuid, primary key), `tournament_id` (references the tournament, deleted with it, not null),
     `name` (text, not null), `category` (enum `sponsor_category`, not null, default `other`), `public_text`,
     `website_url`, `logo_key`, `logo_content_type`, `catering_item`, `thank_you_text` (each text, nullable),
     `sort_order` (integer, not null) and `created_at` (timestamp with time zone, not null).
  2. The enum `sponsor_category` has exactly `main`, `catering`, `media` and `other`.
  3. Default: `id` is generated as in the `refreshments` table (BUF-003); the server writes `sort_order` and
     `created_at`. The limits of SPN-002 are checked by the server, not by database constraints.
  4. The `refreshments` table (BUF-003) does not change. One migration adds the enum and the table and changes nothing
     else; it is merged before the 27 Dec freeze.
- **History:** 2026-12-22: new, the schema approved by the owner on #1387 (item 9 there). Item 3 settled by default,
  2026-12-22. 2026-12-22: delivered by #1388.

### SPN-002 The organiser adds, edits, orders and deletes sponsors
- **Status:** implemented
- **Delivered by:** #1389 (`/api/admin/t/:tournamentId/sponsors`: `routes.ts`, `service.ts` and `validation.ts` in
  `apps/server/src/modules/sponsors/`; test `__tests__/sponsors-routes.test.ts`); #1392 (the panel's
  sentence of item 10, SPN-006)
- **Acceptance:**
  1. The tournament's organiser and any platform admin list, create, edit, reorder and delete its sponsors. Without a
     console session the answer is `401`; another organiser gets `403` (ADM-011 item 4); a referee or buffet session
     does not count. A sponsor id of another tournament is `404` and nothing changes.
  2. The name is required, 1 to 80 characters. The category is exactly one of SPN-001 item 2: `main` (Hlavný partner),
     `catering` (Partner občerstvenia), `media` (Mediálny partner), `other` (Partner). The public text is optional, at
     most 120 characters. The website link is optional and must be an `https://` address.
  3. A catering sponsor must have an item (e.g. "Hot dog") and may have a thank-you text of at most 160 characters. A
     tournament can have several catering sponsors, each with its own item.
  4. Invalid input is `400` with an error code and the failing field (PLT-001 item 1).
  5. Default: texts are trimmed and an empty optional text is stored as null; the item is at most 60 characters; the
     link is at most 500 characters and holds no user name or password; two sponsors may share a name. For a category
     other than `catering` the item and the thank-you text are stored as null, also when an edit moves a sponsor out of
     `catering`.
  6. Default: at most 24 sponsors per tournament; creating one more is `409` with `SPONSOR_LIMIT_REACHED`.
  7. Default: a new sponsor goes to the end. A reorder sends the ids of all the tournament's sponsors in the new order
     and stores them as `sort_order` 0, 1, 2, …; a list that is not exactly the current set is `409` with `CONFLICT`
     and changes nothing. Equal `sort_order` values are ordered by `created_at`, then `id`.
  8. Default: sponsors can be changed in every tournament state. An edit replaces the sponsor's fields, and the last
     edit wins.
  9. Every mutation carries a request id (PLT-001 item 2) and writes an audit entry (ADM-005) in the same transaction.
     Default: one kind each for create, edit, delete, reorder, logo upload and logo removal, with the sponsor's id, its
     category and place before and after, and the names of the changed fields; never the text values, the link, the
     image or its storage key (an exception to ADM-005 item 1's before and after, so that the log holds no free text).
  10. Default: sponsor texts hold no player data, and the setup panel (SPN-006) says not to enter players' names.
     "Delete this player" (PRV-004) does not search them; the organiser edits or deletes a sponsor that names one.
- **History:** 2026-12-22: new, owner's decisions 2, 3 and 4 on #1387. Items 5 to 8 and 10 and item 9's audit
  content settled by default, 2026-12-22. 2026-12-22: delivered by #1389. 2026-12-22: item 10's sentence on the panel delivered by #1392.

### SPN-003 Sponsor logos are checked, cleaned and kept in the private bucket
- **Status:** implemented
- **Delivered by:** #1389 (`apps/server/src/modules/sponsors/logo-file.ts` and `service.ts`, `sponsorPrefix` and
  `sponsorLogoKey` in `apps/server/src/lib/blob-store.ts`, `deleteSponsorFiles` called by
  `DELETE /api/admin/tournaments/:id`; tests `__tests__/logo-file.test.ts`, `__tests__/sponsors-routes.test.ts`)
- **Acceptance:**
  1. The organiser uploads, replaces and removes one logo per sponsor, with the access rules of SPN-002 item 1.
  2. Logos are kept in the same private R2 bucket as the diploma templates (ADM-017), under
     `tournaments/<tournamentId>/sponsors/`; the diplomas keep `tournaments/<tournamentId>/diplomas/`. No response
     holds a bucket address or a storage key.
  3. Default: PNG, JPEG or WebP of at most 2 MB (2 × 1024 × 1024 bytes). The type is read from the file's first bytes and must match
     what the image decodes as, never taken from its name or the sent content type. SVG and every other type, an empty
     or larger file, one that does not decode, and one of more than 25 million pixels are refused with `400` and
     `SPONSOR_LOGO_INVALID`; the earlier logo stays.
  4. Default: the image is written again in its own type without its metadata (EXIF, XMP, IPTC), upright, scaled down
     to fit 1000 × 1000 pixels and never up; transparency is kept and only the first frame of an animation. The key is
     `tournaments/<tournamentId>/sponsors/<sponsorId>-<sha256>`.
  5. Default: replacing or removing a logo, or deleting its sponsor, deletes the old object once the change is saved,
     unless the saved logo still uses it (the same image uploaded again keeps its object);
     deleting the tournament (ADM-012) deletes everything under its sponsors path. A failed deletion in the bucket does
     not fail the request.
  6. Default: when the server has no file storage, an upload is `503` with `SPONSOR_LOGO_UNAVAILABLE`, and sponsors
     without logos keep working. Tests and CI use the in-memory store and never call R2 (ADM-017 item 4).
- **History:** 2026-12-22: new, owner's decision 5 on #1387. Items 3 to 6 settled by default, 2026-12-22. 2026-12-22: delivered by #1389.

### SPN-004 A public route lists a tournament's sponsors
- **Status:** implemented
- **Delivered by:** #1390 (`apps/server/src/modules/sponsors/public-routes.ts`; test `__tests__/public-sponsors.test.ts`, and the
  walk over every public endpoint, PRV-001)
- **Acceptance:**
  1. `GET /api/public/t/<id>/sponsors` needs no login and returns, for each sponsor, exactly: id, name, category, public
     text, website link, logo address (SPN-005, or null), catering item and thank-you text. It never returns the
     storage key, the creation time or anything about an organiser or a player (PRV-001).
  2. Sponsors are sorted by category in the order `main`, `catering`, `media`, `other`, then in the organiser's order
     (SPN-002 item 7). A tournament without sponsors answers an empty list; an unknown tournament is `404`.
  3. Default: the answer may be cached for 60 seconds (`Cache-Control: public, max-age=60`), so a change is public
     within about a minute after a page asks again.
- **History:** 2026-12-22: new, owner's decisions 3 and 6 on #1387. Item 3 settled by default, 2026-12-22. 2026-12-22: delivered by #1390.

### SPN-005 Logos are served by our server only
- **Status:** implemented
- **Delivered by:** #1390 (`public-routes.ts` and `logo-cache.ts` in `apps/server/src/modules/sponsors/`; test
  `__tests__/public-sponsors.test.ts`)
- **Acceptance:**
  1. `GET /api/public/t/<id>/sponsors/<sponsorId>/logo` returns the image with its stored content type and
     `X-Content-Type-Options: nosniff`. It never redirects to the bucket or to another host.
  2. An unknown tournament or sponsor, a sponsor of another tournament and a sponsor without a logo are `404`.
  3. Default: the address in SPN-004 ends with `?v=<start of the image's sha256>`. A request with the current `v` is
     cached for a year (`public, max-age=31536000, immutable`); one without it or with an older `v` gets the current
     logo with `public, max-age=60`. A replaced logo therefore gets a new address.
  4. Default: the server keeps the logos it has read in a bounded memory cache, so 250 viewers do not cause a bucket
     read each. When the storage fails or is not configured the answer is `503` and is not cached.
- **History:** 2026-12-22: new, owner's decision 5 on #1387. Items 3 and 4 settled by default, 2026-12-22. 2026-12-22: delivered by #1390.

### SPN-006 The setup screen has a sponsors panel
- **Status:** implemented
- **Delivered by:** #1392 (`SponsorsPanel.tsx`, `sponsors-model.ts` and `sponsors-api.ts` in `apps/web/src/features/sponsors/`;
  tests `__tests__/SponsorsPanel.test.tsx`, `__tests__/sponsors-model.test.ts`, `e2e/admin-sponsors.spec.ts`)
- **Acceptance:**
  1. The setup screen (`/admin/t/<id>/setup`, ADM-002) has a panel **Sponzori** that lists the sponsors with name,
     category and logo, and adds, edits, reorders and deletes them (SPN-002) and uploads, replaces and removes a logo
     (SPN-003).
  2. The form shows the item and the thank-you text only for the category Partner občerstvenia, where the item is
     required. A refused field shows its error beside it and keeps what was typed.
  3. Default: the list is grouped by category as on the public card, and "Vyššie" and "Nižšie" buttons move a sponsor
     within its category. Deleting asks for confirmation and names the sponsor. The logo is added to a saved sponsor,
     and the panel states the allowed types and size and asks not to enter players' names (SPN-002 item 10).
  4. The panel is composed from the setup screen's existing panels and form parts (ADR 0015) and works at 390×844 and
     1920×1080 without horizontal scrolling. All text comes from `apps/web/src/locales/sk/`.
- **History:** 2026-12-22: new, owner's decisions 2 to 5 on #1387. Item 3 settled by default, 2026-12-22. 2026-12-22: delivered by #1392.

### SPN-007 The public pages end with a "Partneri turnaja" card
- **Status:** implemented
- **Delivered by:** #1393 (`apps/web/src/features/sponsors/SponsorsCard.tsx`, on the tabs in `PublicShell.tsx` and on the
  registration pages in `routes/t.$tournamentId.register.tsx`; tests `__tests__/SponsorsCard.test.tsx`,
  `e2e/public-sponsors.spec.ts`)
- **Acceptance:**
  1. A card **Partneri turnaja** stands at the bottom of the public tabs Tables, Matches, Groups and Playoffs of
     `/t/<id>` (DSH-001) and of `/t/<id>/register` (REG-001).
  2. The card is not shown when the tournament has no sponsors.
  3. Sponsors are grouped by category in the order of SPN-004 item 2, each group under its category's name. Each sponsor
     shows its logo when it has one, its name and its public text.
  4. A sponsor with a website link opens it with `rel="noopener noreferrer"`; one without a link is not clickable.
  5. Default: the link opens in a new tab. A group of several sponsors has a plural heading (Hlavní partneri, Partneri
     občerstvenia, Mediálni partneri, Partneri). A logo that does not load leaves the name. While the sponsors load, or
     when they cannot be read, there is no card and no error. On the registration page the card shows in every state of
     the page (open, closed, after submitting). The Player view tab and the personal-link page have no card.
- **History:** 2026-12-22: new, owner's decisions 3 and 6 on #1387. Item 5 settled by default, 2026-12-22. 2026-12-22: delivered by #1393.

### SPN-008 The TV rotation has a sponsors page
- **Status:** implemented
- **Delivered by:** #1394 (`apps/web/src/features/tv/TvSponsors.tsx`, `TvScreen.tsx`, `rotation.ts`; tests
  `__tests__/rotation.test.ts`, `__tests__/TvScreen.test.tsx`, `e2e/tv-sponsors.spec.ts`); item 1's support page by #1493 (`e2e/tv-support.spec.ts`);
  the logo-first cards by #1718 (`TvSponsors.tsx`, `tv.css`, `tv-projector.css`; tests `e2e/tv-sponsors.spec.ts`)
- **Acceptance:**
  1. The TV rotation (DSH-007 item 4) shows one sponsors page for 20 s in each round, after the group standings and the
     brackets, then shows the support page when it is on (SPN-013) and returns to the tables.
  2. The page is a grid headed **Partneri turnaja**, grouped by category as in SPN-007 item 3. All sponsors are on this
     one page, which fits 1920×1080 with no scrollbars, clipped cards or overflowing text (DSH-007 item 1), also with
     the 24 sponsors of SPN-002 item 6.
  3. A tournament without sponsors has no such page and its rotation is unchanged.
  4. Default: when there are no standings or no bracket, the page follows whichever part comes last. Links are not
     shown. The TV asks for the sponsors again every minute; when that fails it keeps the last list (DSH-007 item 6).
- **Default:** the cards fill the page and put the logo first: each card shows the logo as large as fits in its top half,
  on a light panel in both themes, and under it the name in large bold type and the sponsor's public text when set; with
  few sponsors the cards are large (two sponsors: two cards side by side, the full height of the page), with more they
  shrink so all still fit (item 2). The same in today's look and the projector mode (owner's request "make the logos
  more visible", 2026-12-29, #1718).
- **History:** 2026-12-22: new, owner's decision 7 on #1387. Item 4 settled by default, 2026-12-22. 2026-12-22: delivered by #1394.
  2026-12-24: owner's decision (#1490, epic #1489): item 1 names the support page after this one.
  Status back to accepted until #1493's build. 2026-12-24: item 1 delivered by #1493. 2026-12-29: owner's request (#1718): the logo-first cards that fill the page, settled as a Default. 2026-12-29: the logo-first cards delivered by #1718.

### SPN-009 The personal-link page learns of the player's latest serving
- **Status:** implemented
- **Delivered by:** #1391 (items 1 to 3: `latestServingAt` on `GET /api/player?token=` and
  `/api/public/t/<id>/player?token=`, `getLatestServingAt` in `apps/server/src/modules/buffet/service.ts`; tests
  `player-page-serving.test.ts` and `public-routes-walk.test.ts` in `apps/server/src/modules/public/__tests__/`);
  #1395 (item 4: `PlayerPage.tsx` in `apps/web/src/features/player/`; test `__tests__/PlayerThanks.test.tsx`);
  #1455 (item 4 with or without a catering sponsor: `PlayerPage.tsx`; tests `__tests__/PlayerThanks.test.tsx`,
  `__tests__/PlayerPage.test.tsx`); #1457 (item 4's "no confirmed player subscription" condition: `PlayerPage.tsx`,
  `useLivePlayer` in `apps/web/src/lib/live/hooks.ts`; test `__tests__/PlayerThanks.test.tsx`)
- **Acceptance:**
  1. The personal-link answer (REG-003 item 3) carries the time of the player's latest serving (the newest `received_at`,
     BUF-003), or null when there is none.
  2. Only the holder of the token gets it: no other public route, no other player's page and no TV response carries a
     serving time (PRV-001). An unknown token stays `404` (REG-003 item 4).
  3. After an undo (BUF-006) it is the time of the latest serving that remains, or null.
  4. Default: while the page is visible, the QR card is scrolled into view (any part of it) and the page has no
     confirmed player subscription on the live socket (LIV-011 item 2), the page asks again at least every 5 s,
     with or without a catering sponsor (SPN-010 item 5); a faster pace (LIV-006) stays, and otherwise the page
     keeps its usual pace. With the subscription confirmed, the 5 s check is not needed. No new route is added for
     it.
- **History:** 2026-12-22: new, owner's decision 8 on #1387. Item 4 (the interval, and asking faster only while the
  card is in view) settled by default, 2026-12-22. 2026-12-22: items 1 to 3 delivered by
  #1391. 2026-12-22: item 4 delivered by #1395.
  2026-12-22: owner's change on #1453 (comment of 22 Dec 2026): the 5 s check stays as the fallback of the live
  push (LIV-011). Item 4 changed by default, 2026-12-22: it runs while the page has no confirmed player
  subscription, and also without a catering sponsor. Status back to accepted: #1455 delivers "with or without a
  catering sponsor" (needed by SPN-010 item 5), #1457 the "no confirmed player subscription" condition.
  2026-12-22: "with or without a catering sponsor" delivered by #1455.
  2026-12-22: the "no confirmed player subscription" condition delivered by #1457; status to implemented.

### SPN-010 A thank-you popup opens over the player's page after a serving
- **Status:** implemented
- **Delivered by:** #1395 (the earlier card swap: `PlayerBuffetCard.tsx` and `useServingThanks.ts` in
  `apps/web/src/features/player/`; tests `__tests__/PlayerThanks.test.tsx`, `e2e/player-thanks.spec.ts`); #1455 (the
  popup through the 5 s check, items 1 to 8 apart from the live event: `PlayerThanksPopup.tsx`, `PlayerBuffetCard.tsx`,
  `useServingThanks.ts`, `player-clock.ts` in `apps/web/src/features/player/`; tests `__tests__/PlayerThanks.test.tsx`,
  `e2e/player-thanks.spec.ts`); #1457 (the instant opening of item 1 and the live event's parts of items 6 and 8,
  LIV-011: `PlayerPage.tsx`; tests `__tests__/PlayerThanks.test.tsx`, `e2e/player-thanks.spec.ts`)
- **Acceptance:**
  1. **A popup, not a swap** (owner, 22 Dec 2026). When the buffet confirms a serving (BUF-005) while the player's
     personal-link page is open, a near-fullscreen popup opens over the page: about 90% of the screen, over a dimmed
     page. The card "Tvoj QR kód" (BUF-008) stays on the page underneath and is never replaced. The popup opens at
     once through the live socket (LIV-011); while that is down, within the 5 s check of SPN-009 item 4.
  2. The popup lists every catering sponsor in the organiser's order, each with the generic line "Jedlo zabezpečuje
     <name>" (e.g. "Jedlo zabezpečuje Pekáreň Kováč"; owner, 22 Dec 2026: sponsors give more than hot dogs) and its
     thank-you text when it has one. It does not name the catering item (the organiser still enters one, SPN-002
     item 3) or say which food the player got, because a serving records none (BUF-003).
  3. **Closing** (owner, 22 Dec 2026). A tap or click anywhere on the popup or the dimmed page, or Escape, closes it.
     Default: it also closes by itself once the serving is more than 2 minutes old (item 8's clock). Each later
     serving opens it again.
  4. The buffet page is unchanged.
  5. Default: with no catering sponsor, or while the sponsors cannot be read, the popup still opens, with the heading
     and the hint but no sponsor lines: it is the player's confirmation of the serving.
  6. Default: a serving counts as new when it is later than every serving this open page has seen; the first answer
     after opening or reloading the page only sets that mark, so an old serving never opens the popup. A live
     `serving` event (LIV-011) that arrives before that first answer is held and judged once the answer has set the
     mark. A new serving
     while the popup is open keeps it open, and the 2 minutes count from the new serving. When the serving is undone
     (BUF-006), an open popup closes with the undo's event (LIV-011) or the next answer.
  7. The heading is "Ďakujeme za účasť!" (owner, 22 Dec 2026), each sponsor line is item 2's "Jedlo zabezpečuje
     <name>", and Default: below them the hint "Ťukni kamkoľvek a okno sa zavrie." (`docs/05-slovak.md`). Default:
     a sponsor's logo is shown when it has one. The popup is a dialog (`role="dialog"`, labelled by its heading,
     announced to screen readers); focus moves into it when it opens and returns where it was when it closes. It is
     composed from the prototype's dialog and overlay parts (ADR 0015) and fits 390×844 and 1920×1080 with no
     horizontal scrolling and no clipped text. Default: when the sponsor lines do not fit (up to the 24 sponsors of
     SPN-002 item 6), only the list scrolls, inside the popup; a drag that scrolls it is not a tap and does not
     close the popup. All text comes from `apps/web/src/locales/sk/`.
  8. **No late thank-you** (owner, 22 Dec 2026). The popup opens only when the serving is at most 2 minutes (120 s)
     old at the moment the page learns of it, by an answer or by a live event; an older serving opens nothing and
     still counts as seen (item 6). Default: the age is measured on the server's clock: the page keeps the
     difference between the latest answer's `Date` header and its own clock, and subtracts the serving's
     `received_at` (SPN-009 item 1, LIV-011 item 3) from its clock plus that difference, so a wrong phone clock does
     not change it; before any answer with that header, the phone's clock is used. A serving 119 s or exactly 120 s
     old opens the popup, one 121 s old does not.
- **History:** 2026-12-22: new, owner's decision 8 on #1387. Items 5 to 7 settled by default, 2026-12-22; the copy is
  the wording of #1386 and #1395. 2026-12-22: delivered by #1395.
  2026-12-22: owner's answers on #1453 (owner, 22 Dec 2026, answers 3 to 5): item 2's line becomes "Jedlo zabezpečuje
  <name>" without the item, item 7's heading becomes "Ďakujeme za účasť!" (replacing "Ďakujeme, že si prišiel!"), and
  item 8 added (no thank-you for a serving more than 2 minutes old when the page learns of it). Item 8's clock, and
  item 3's 2 minutes now counted from the serving rather than from showing the thank-you, settled by default,
  2026-12-22. Status back to accepted until #1455 delivers them.
  2026-12-22: owner's change on #1453 (comment of 22 Dec 2026, replacing the card swap of items 1, 3 and 5): the
  thank-you is a near-fullscreen popup over the page, closed by a tap anywhere, and the QR card stays (items 1 and 3);
  it opens at once over the live socket (LIV-011); the 2-minute rule stays (item 8). Title changed. Settled by
  default, 2026-12-22: the popup closes by itself after 2 minutes (item 3) and still opens with no catering sponsor
  (item 5), the hint text, the dialog's focus and the fit at 390×844 (item 7), and item 8's clock covering live
  events. Delivered by #1455 (the popup) and #1457 (the live opening).
  2026-12-22: the popup delivered by #1455 through the 5 s check; status stays accepted until #1457 delivers the live
  opening.
  2026-12-22: the live opening delivered by #1457; status to implemented.

### SPN-011 The organiser enters the support details and switches support on or off
- **Status:** implemented
- **Delivered by:** #1491 (`support` in `apps/server/src/modules/tournament/validation.ts` and the public summary,
  `packages/rules/src/iban.ts`, `apps/web/src/features/setup/SupportSettingsPanel.tsx`, `apps/web/src/features/support/`;
  tests `support-settings.test.ts`, `SupportSettings.test.tsx`, `PayQr.test.tsx`, `iban.test.ts`, `e2e/admin-support.spec.ts`)
- **Acceptance:**
  1. The setup screen (`/admin/t/<id>/setup`, ADM-002) has a panel **Podpora** with an on/off switch, the IBAN, the
     recipient's name and a short text of the organiser's own. Each tournament has its own details. Support is off until the
     organiser switches it on.
  2. The IBAN is checked by its country's length and its checksum; spaces and lower case are accepted and stored without
     spaces in upper case. The recipient's name is required, 1 to 70 characters. The text is optional, at most 300
     characters, shown as plain text. Invalid input is `400` with the failing field (PLT-001 item 1).
  3. Support cannot be switched on without a valid IBAN and a recipient's name (`400`, the missing field named). Switching
     it off keeps the details for the next time.
  4. Only the tournament's organiser and platform admins can read or change the settings (ADM-011 item 4). Every change
     writes an audit entry (ADM-005).
  5. While support is on, the public tournament summary (`GET /api/public/t/<id>/tournament`, PLT-002) carries the IBAN, the
     recipient's name and the text; while it is off it carries none of them, only that there is no support.
  6. The QR code is a **PAY by square** payment order with the IBAN, the recipient's name, the currency EUR and a note, and
     **no amount**: the person enters it in their bank app. It is made on our own pages and the details are sent to no
     other service.
- **Default:** the note is "Podpora: " and the tournament's name, cut to 140 characters. The details are stored in the
  tournament's settings (key `support`), so there is no migration. The panel shows a preview of the QR code, says that the
  IBAN and the recipient's name will be public, and asks the organiser to check the code with their own bank app before
  switching support on. Support can be changed in every tournament state. The QR code writes the recipient's name and the
  note without diacritics, because some banking apps cannot read them. The details hold no player data, and the panel says
  not to name players in the text; the recipient may be a person (the organiser). "Delete this player" (PRV-004) does not
  search them: the organiser edits or clears them. The audit entry holds the switch, the IBAN and the recipient before and
  after, and only that the text changed, never the text (an exception to ADM-005 item 1, as SPN-002 item 9) (settled by
  default, 2026-12-24).
- **History:** 2026-12-24: new, owner's decision (#1490, epic #1489): a direct bank transfer to the organiser by QR, with no
  amount, not a platform payment; switched on or off in the tournament's settings.
  2026-12-24: implemented (#1491); defaults added for the diacritics in the QR code, player data and the audit.

### SPN-012 The public page has a "Podpora" tab with the QR code
- **Status:** implemented
- **Delivered by:** #1492 (`apps/web/src/features/support/SupportTab.tsx`, `CopyField.tsx`, the tab in
  `apps/web/src/features/dashboard/PublicShell.tsx`; tests `SupportTab.test.tsx`, `e2e/public-support.spec.ts`)
- **Acceptance:**
  1. While support is on, the public site (DSH-001) has one more tab, **Podpora**, always the last, at `/t/<id>/support`. While it is
     off there is no such tab and the address leads to the Tables tab.
  2. The page shows the heading **Podpor nás**, the organiser's text, the QR code centred, the caption "Naskenuj v bankovej
     aplikácii", the recipient's name and the IBAN in groups of four.
  3. People reading on the phone they pay with cannot scan it, so the IBAN and the recipient's name each have a
     **Kopírovať** button that confirms the copy; the IBAN is copied without spaces.
  4. The page says that the payment goes straight to the organiser and that the app does not process it.
- **Default:** the QR code is at least 240 px wide on a phone, always dark on a white field with its quiet margin, in both
  themes. When the browser refuses the clipboard, the text can be selected by hand. The tabs fit from 320 px up without
  horizontal scrolling, each at least 44 px tall; only together with the Winners tab may the tab bar scroll (DSH-017). The sponsors card (SPN-007) is not on this tab. A change of the settings
  shows on open pages within a minute (settled by default, 2026-12-24).
- **History:** 2026-12-24: new, owner's decision (#1490, epic #1489).
  2026-12-24: wording fitted to the Winners tab (#1505, DSH-017): the last tab, no longer counted as the sixth.
  2026-12-24: implemented (#1492).

### SPN-013 The TV rotation has a support page with a large QR code
- **Status:** implemented
- **Delivered by:** #1493 (`apps/web/src/features/tv/TvSupport.tsx`, `TvScreen.tsx`, `rotation.ts`; tests
  `__tests__/rotation.test.ts`, `__tests__/TvScreen.test.tsx`, `e2e/tv-support.spec.ts`)
- **Acceptance:**
  1. While support is on, each round of the TV rotation (DSH-007 item 4) ends with one support page for 20 s, after the
     sponsors page. While it is off, the rotation is as before.
  2. The QR code stands in the centre of the page and is the largest thing on it: at least 480 × 480 px at 1920×1080,
     without its white margin. Under it stand the caption "Naskenuj v bankovej aplikácii", the recipient's name and the IBAN
     in groups of four, in type readable from across the hall; the page is headed **Podpor nás**.
  3. The page fits 1920×1080 with no scrollbars, clipped parts or overflowing text (DSH-007 item 1), also with the longest
     recipient's name and text. The other views and their timings do not change.
- **Default:** when the round has no sponsors page, the support page follows whichever part comes last. The organiser's text
  is shown above the code on at most two lines and is left out when it does not fit; the code never gets smaller for it.
  Switching support on or off reaches the TV within a minute without a reload; when a read fails the TV keeps the last
  details (DSH-007 item 6) (settled by default, 2026-12-24). On the support page the title has no subtitle line, so the
  code and the lines around it have their room at 1920×1080 (settled by default, 2026-12-24).
- **History:** 2026-12-24: new, owner's decision (#1490, epic #1489): on the TV too, centred, with a big enough QR. 2026-12-24: delivered by #1493; the title without its subtitle settled by default,
  2026-12-24.
