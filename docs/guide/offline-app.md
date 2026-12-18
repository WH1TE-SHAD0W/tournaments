# The app without signal, and after a new version (PLT-010 item 2)

The app keeps its own shell on each phone: the page, its scripts and styles, the fonts, the icons and
the manifest. It is stored by a service worker (`/sw.js`) the first time the app opens over the
network. Nothing is shown or asked: there is no install prompt and no "new version" prompt.

## What works without signal
- A phone that briefly loses signal can still open the app or reload a screen: the page comes from
  the phone. The screens then wait for the server as usual (the referee's taps are kept, SCO-013; the
  public screens retry).
- Live data is never stored. Scores, tables, standings, the bracket and every other answer from
  `/api/…` always come from the server, and so does the live connection (`/ws`).
- The personal link (`/t/<id>/player?token=…`) and the admin's e-mailed links (password reset, e-mail check)
  are never stored and are never answered by the phone: without signal the browser shows its own
  offline page. No token and no name is ever kept by the service worker.

## After a new version is deployed
- A phone takes the new version the next time it opens or reloads the app with signal: the new shell
  replaces the old one and the old one is deleted. No one has to do anything.
- A screen that was already open keeps running the version it started with until it is reloaded.

## If a phone shows an old version
1. Reload the page (pull down, or the browser's reload button) with signal.
2. If it is still old, close the tab (or the home-screen app) completely and open it again.
3. Last resort: in the browser's site settings for the app, clear the site's stored data, then open
   the link again. A referee then enters the PIN again; a player opens their personal link again.
