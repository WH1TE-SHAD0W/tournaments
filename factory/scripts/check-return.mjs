#!/usr/bin/env node
// Is a page still whole when somebody doesn't arrive at its top, or presses something on it, or has a real phone? Five looks:
//   places  At several places it compares what can be read after scrolling there with what is there after a reload, after going
//           away and coming back, and when somebody scrolls in the first moments, before the scripts are ready: the texts, and whether the picture is that of the place.
//   jumps   It presses every link and button that moves the scroll, and compares texts and picture with what is there after
//           scrolling to the same place by hand: a page can jump and go on showing the picture it had. At the first size only.
//   start   It films the first five seconds, at the top and after a reload in the middle: a picture that was seen doesn't vanish
//           and come back.
//   press   It walks down once and presses each control where it is met: what is pressed stays under the finger, unless it leaves or
//           the page scrolls. A button that leads on through a stage in less time than anybody can watch is advice, not a fault.
//   phone   It opens the page as two phones do, with a touch screen, their own pixels and a window that changes its size while the page
//           loads: a few first loads, reloads from the cache, and one with slow pictures and a change of size. The picture and the
//           texts are those of a quiet load in a plain window of the same size. A page that opens blank one time in two is found here only.
// Links are recognised by their address and other things by their place, not by their text: on a page with a running clock the text
// changes by itself. On such a page a text that has been replaced by another one of the same kind counts as changed, not as missing, and a few
// others that are gone are advice.
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differs, grids, known, knowsPlaces, loadPlaywright, serve } from "./built-site.mjs";

const HELP = `Usage: node factory/scripts/check-return.mjs [options]

  --dir <folder>     the built site (default dist)
  --path </page/>    a page, with ?query if needed; can be repeated (default /)
  --sizes <list>     default 390x844,1280x800
  --at <list>        where to look, in px (default four places spread over the page)
  --only <list>      some of places,jumps,start,press,phone (default all five)
  --out <folder>     save a picture of each place where something is missing
  --json             the faults as JSON

Exit code 1 when a text is missing, a picture is not that of its place or doesn't stay, a control jumps away when it is pressed, a
phone shows less than a plain window, or the page reports an error. Numbers in texts don't count, because clocks and counters move. What is meant is marked on the element: data-return="ok".
Advice, such as a Next that is too fast to watch, is printed and doesn't fail; in the JSON it has "advice": true.`;
const PATIENCE = 7000; // how long a text may take to come back
export const WAYS = { reload: "after a reload there", back: "after going away and coming back", early: "when scrolled there in the first moments" };

const LOOKS = ["places", "jumps", "start", "press", "phone"];
const CONTROLS = "a[href], button, summary, [role=button]";
const MOST_JUMPS = 24; // each needs a new start, some of them ten seconds until the button is there
const PHONES = ["iPhone 13", "Pixel 7"], FIRST_LOADS = 3, RELOADS = 6; // the first page that had it was blank in every second load
const MOST_PRESSES = 24, WATCHABLE = 1500; // ms for a screen or more of the story

/**
 * What was seen, vanished and came back in a film: per frame a time and cells of a grid with their colour and their detail.
 * Something new that passes in front brings detail with it; what vanishes leaves an even surface.
 * @param {{ t: number, cells: { r: number, g: number, b: number, detail: number }[] }[]} frames
 */
export function vanished(frames, share = 0.08) {
  const n = frames[0]?.cells.length ?? 0, gone = frames.map(() => 0), near = (a, b) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b) < 40;
  for (let c = 0; c < n; c++) {
    let last = -1; // the last frame in which this cell had a picture
    for (let f = 0; f < frames.length; f++) {
      if (frames[f].cells[c].detail < 9) continue;
      if (last >= 0 && f - last > 1 && near(frames[last].cells[c], frames[f].cells[c])) for (let g = last + 1; g < f; g++) if (frames[g].cells[c].detail < 3) gone[g]++;
      last = f;
    }
  }
  for (let from = 0; n && from < frames.length; from++) {
    if (gone[from] < n * share) continue;
    let to = from;
    while (to + 1 < frames.length && gone[to + 1] >= n * share) to++;
    const ms = Math.round(frames[Math.min(to + 1, frames.length - 1)].t - frames[from].t);
    if (ms >= 50) return { at: Math.round(frames[from].t), ms, share: Math.round((Math.max(...gone.slice(from, to + 1)) / n) * 100) }; // less can't be told from how a browser swaps two layers
    from = to;
  }
  return null;
}

/**
 * The texts of `before` that `now` doesn't have, without their numbers. On a page that is `alive`, one whose kind is still there was changed by the page itself.
 * @param {{ text: string, kind: string }[]} before
 * @param {{ text: string, kind: string }[]} now
 */
export function gone(before, now, alive = false) {
  const plain = (t) => t.replace(/\d+/g, "#"), have = new Set(now.map((x) => plain(x.text))), kinds = new Set(alive ? now.map((x) => x.kind) : []);
  return before.filter((x) => !have.has(plain(x.text)) && !kinds.has(x.kind)).map((x) => x.text);
}
/** Does the page change by itself? It was read several times without a touch: once can be an opening, twice is a clock. */
export const changesByItself = (reads, times = 2) => reads.slice(1).filter((r, i) => { const was = new Set(reads[i].map((x) => x.text)); return r.some((x) => !was.has(x.text) && reads[i].some((y) => y.kind === x.kind)); }).length >= times;

// Runs in the page: whole texts that can be read on the screen now, and what kind of thing each is. `slack` lets a text stand a little outside it.
function readable(slack) {
  const out = new Map(), kind = (e) => { const way = []; for (let n = e; n && n !== document.body && way.length < 4; n = n.parentElement) way.unshift(`${n.nodeName}.${n.classList[0] ?? ""}`); return way.join(">"); };
  for (const e of document.querySelectorAll("body *")) {
    if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "OPTION"].includes(e.nodeName)) continue;
    const text = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(" ").replace(/\s+/g, " ").trim(), b = e.getBoundingClientRect();
    if (text.length < 8 || b.width < 3 || b.height < 3 || b.top < -slack || b.bottom > innerHeight + slack || b.right < 0 || b.left > innerWidth || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (!out.has(text.slice(0, 60))) out.set(text.slice(0, 60), { text: text.slice(0, 60), kind: kind(e) });
  }
  return [...out.values()];
}

// Runs in the page. Without a key: what can be pressed and stays on this page, whether it is on the screen now, and whether a finger gets to it. With one: presses it.
function controls([css, key]) {
  const name = (e) => (e.getAttribute("aria-label") || e.textContent || e.id).replace(/\s+/g, " ").trim().slice(0, 60);
  const keyOf = (e) => { const h = e.getAttribute("href"); return `${e.tagName}|${h && h !== "#" ? h : placeOf(e)}`; };
  const all = [...document.querySelectorAll(css)].filter((e) => { const h = e.getAttribute("href"); return !e.closest("[data-return=ok]") && (h === null || (h.includes("#") && new URL(e.href).pathname === location.pathname)); });
  if (key) {
    const e = all.find((x) => keyOf(x) === key);
    e?.click();
    return Boolean(e);
  }
  return all.map((e) => {
    const b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, top = document.elementFromPoint(x, y);
    const on = b.width > 0 && b.top < innerHeight && b.bottom > 0 && b.left < innerWidth && b.right > 0 && e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    return { k: keyOf(e), name: name(e), on, x, y, free: on && !e.disabled && Boolean(top) && (top === e || e.contains(top)), kind: [e, e.parentElement].map((n) => `${n.nodeName}.${n.classList[0] ?? ""}`).join("<"), list: Boolean(e.closest("nav")) || (e.tagName === "A" && e.parentElement.parentElement?.querySelectorAll('a[href*="#"]').length > 2) };
  });
}
// Runs in the page: watches a control from the moment it is pressed until nothing about it has moved for a while.
function watch([css, x, y]) {
  const e = document.elementFromPoint(x, y)?.closest(css);
  if (!e) return null;
  const box = (n) => { const b = n.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); };
  const texts = () => document.body.innerText.split("\n").map((t) => t.trim()).filter((t) => t.length > 7);
  const big = () => [...document.querySelectorAll("body *")].some((n) => { if (!/fixed|sticky/.test(getComputedStyle(n).position)) return false; const b = n.getBoundingClientRect(), w = Math.min(b.right, innerWidth) - Math.max(b.left, 0), h = Math.min(b.bottom, innerHeight) - Math.max(b.top, 0); return w > 0 && h > 0 && w * h > innerWidth * innerHeight * 0.4; });
  const near = [e.parentElement, ...e.parentElement.children].filter((n) => n !== e && n !== document.body), before = box(e), around = near.map((n) => box(n).join()), from = scrollY, href = location.href, read = texts(), stage = big();
  return new Promise((ok) => {
    const start = performance.now();
    let last = start, was = "", scroll = scrollY, first = 0, end = 0;
    const look = () => {
      const now = performance.now(), s = `${box(e)}|${Math.round(scrollY)}`;
      if (Math.abs(scrollY - scroll) >= 1) { first ||= last === start ? now : last; end = now; scroll = scrollY; }
      if (s !== was) last = now;
      was = s;
      if (now - start < 9000 && (now - start < 900 || now - last < 600)) return requestAnimationFrame(look);
      const after = texts(), stays = read.filter((t) => after.includes(t)).length;
      ok({
        before, after: box(e), from, to: Math.round(scrollY), ms: Math.round(end - first), stage: stage || big(),
        there: e.isConnected && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }), alone: near.every((n, i) => n.isConnected && box(n).join() === around[i]),
        open: Boolean(document.querySelector("dialog[open]")), elsewhere: location.href !== href || (read.length > 0 && stays < read.length * 0.4),
      });
    };
    requestAnimationFrame(look);
  });
}
/** What is wrong with how a control answered a press: it isn't under the finger any more, or it led on too fast to watch. Null when nothing is. */
export function judgePress(p, height, list = false) {
  if (!p) return null;
  const by = p.to - p.from, x = (p.before[0] + p.before[2]) / 2, y = (p.before[1] + p.before[3]) / 2, [l, t, r, b] = p.after;
  // Further than five screens it leaves the story, for its text or its sources.
  if (by > height && by < height * 5 && p.ms < WATCHABLE && p.stage && !list) return { kind: "too fast", advice: true, by, ms: p.ms };
  if (Math.abs(by) > 4 || !p.there || p.open || p.elsewhere || (x >= l - 4 && x <= r + 4 && y >= t - 4 && y <= b + 4)) return null;
  // Alone, it may be the thing that is moved: a piece that goes to its place. With everything around it, the page has jumped.
  return { kind: "moved", ...(p.alone && { advice: true }), from: [p.before[0], p.before[1]], to: [l, t] };
}

export async function check({ dir, paths = ["/"], sizes = ["390x844", "1280x800"], at, out, only = LOOKS }) {
  for (const path of paths) known(dir, path);
  const { chromium, devices } = loadPlaywright();
  const site = await serve(dir), launch = () => chromium.launch({ args: ["--enable-unsafe-swiftshader", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] }), browsers = [await launch()], found = [];
  const walk = async (browser, ours, path, size, only) => {
    const [width, height] = size.split("x").map(Number), context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage(), errors = new Map();
    let doing = "while opening";
    const note = (t) => { const k = t.replace(/\d+/g, "#").slice(0, 160); if (!errors.has(k)) errors.set(k, { kind: "error", text: t.slice(0, 160), way: doing }); };
    await context.addInitScript(knowsPlaces);
    await context.route((u) => u.origin !== site.origin && u.protocol.startsWith("http"), (r) => r.abort());
    await context.route(`${site.origin}/__elsewhere`, (r) => r.fulfill({ contentType: "text/html", body: "<title>elsewhere</title><p>Another page</p>" }));
    page.on("pageerror", (e) => note(e.message));
    // A control that was just pressed may still be leading somewhere else: try again when it has.
    const go = page.goto.bind(page);
    page.goto = async (to, o) => { for (let i = 0; ; i++) try { return await go(to, { timeout: i < 3 ? 8000 : 30000, ...o }); } catch (e) { if (i > 3 || !/interrupted by another|ERR_ABORTED|Timeout/.test(e.message)) throw e; await page.waitForTimeout(400); } };
    // A page that asks before it is left gets a yes: unanswered, each way out of it takes half a minute.
    page.on("dialog", (d) => (d.type() === "beforeunload" ? d.accept() : d.dismiss()).catch(() => {}));
    page.on("console", (m) => m.type() === "error" && !/ERR_FAILED/.test(m.text()) && note(m.text()));
    const settle = async (p = page) => {
      let last = "", same = 0;
      for (let i = 0; i < 20 && same < 3; i++) { await p.waitForTimeout(250); const now = (await p.evaluate(readable, 0)).map((x) => x.text).join("|").replace(/\d+/g, "#"); same = now === last ? same + 1 : 0; last = now; }
    };
    const scroll = (y) => page.evaluate((v) => scrollTo({ top: v, behavior: "instant" }), y);
    // Texts are there before a scene is drawn: wait until the picture rests too, for a page that always moves 6 seconds.
    let restless = 0;
    const calm = async (p = page) => {
      await settle(p);
      let last = null, same = 0;
      for (let i = 0; i < (restless > 1 ? 6 : 18) && same < 3; i++) { const now = (await ours.evaluate(grids, [await shot(p)]))[0]; same = last && differs(last, now) < 1 ? same + 1 : 0; last = now; if (same < 3) await p.waitForTimeout(350); }
      restless = same < 3 ? restless + 1 : 0; // twice without rest: it never rests, and waiting longer shows nothing new
    };
    const byHand = async (from, to) => { for (let i = 1; i <= 8; i++) { await scroll(from + ((to - from) * i) / 8); await page.waitForTimeout(80); } await calm(); };
    const shot = async (p = page) => `data:image/jpeg;base64,${(await p.screenshot({ type: "jpeg", quality: 80, scale: "css" })).toString("base64")}`;
    const save = async (name, src) => { if (out) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, `${size}-${name}.jpg`), Buffer.from(src.split(",")[1], "base64")); } };
    await page.goto(site.origin + path, { waitUntil: "load" });
    await settle();
    const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    // A page with a clock or a running game changes under our eyes: known before anything is called missing.
    const reads = [await page.evaluate(readable, 0)];
    if (["places", "jumps", "phone"].some((x) => only.includes(x))) for (let i = 0; i < 4 && (i < 2 || changesByItself(reads, 1)); i++) { await page.waitForTimeout(1500); reads.push(await page.evaluate(readable, 0)); }
    const alive = changesByItself(reads);
    const places = (at ?? [0.2, 0.45, 0.7, 0.95].map((x) => Math.round(end * x))).filter((y) => y > 0 && y <= end);
    // On a screen that hardly scrolls, four places a few pixels apart are one place.
    if (!at) for (let i = places.length - 2; i >= 0; i--) if (places[i + 1] - places[i] < height / 5) places.splice(i, 1);
    if (only.includes("places")) for (const y of [...new Set(places)]) {
      doing = `at ${y} px`;
      await page.goto(site.origin + path, { waitUntil: "load" });
      await settle();
      for (let i = 1; i <= 6; i++) { await scroll((y * i) / 6); await page.waitForTimeout(80); }
      await settle();
      await calm();
      const before = await page.evaluate(readable, 0), stood = [await shot()];
      await page.waitForTimeout(700);
      stood.push(await shot());
      const compare = async (way) => {
        // A page that starts again at its top hides nothing: only the same place can be compared.
        const until = Date.now() + PATIENCE;
        let missing = before, there = y;
        do { await page.waitForTimeout(300); there = await page.evaluate(() => scrollY); missing = gone(before, await page.evaluate(readable, 60), alive); } while (missing.length && Date.now() < until);
        if (Math.abs(there - y) > height / 2) return;
        if (!missing.length) {
          // The right words under the picture of another place are a fault too.
          await calm();
          const now = await shot(), [a, b, c] = await ours.evaluate(grids, [now, ...stood]), share = differs(a, b);
          if (share <= Math.max(alive ? 60 : 25, differs(b, c) * 2)) return;
          found.push({ path, size, at: y, way, kind: "picture", text: "", differs: share });
          await save(`${y}-${way}-picture`, now);
          return;
        }
        const left = (await page.evaluate(readable, 0)).length;
        // On a page that changes by itself some texts also leave by themselves. Only when most are gone it is another place, or nothing.
        const itself = alive && left > 0 && missing.length < before.length / 2;
        found.push({ path, size, at: y, way, kind: left ? "missing" : "blank", ...(itself && { advice: true }), text: missing.slice(0, 4).join(" | "), missing: missing.length, of: before.length });
        if (out) { mkdirSync(out, { recursive: true }); await page.screenshot({ path: join(out, `${size}-${y}-${way}.png`) }); }
      };
      for (const way of Object.keys(WAYS)) {
        doing = `${WAYS[way]}, ${y} px`;
        if (way === "reload") await page.reload({ waitUntil: "load" });
        if (way === "back") { await page.goto(`${site.origin}/__elsewhere`); await page.goBack({ waitUntil: "load" }); }
        if (way === "early") {
          await page.goto(`${site.origin}/__elsewhere`);
          await page.goto(site.origin + path, { waitUntil: "commit" });
          for (let i = 0; i < 10; i++) { await scroll(y).catch(() => {}); await page.waitForTimeout(10); } // as soon as the page is long enough
          await page.waitForLoadState("load");
          if (Math.abs((await page.evaluate(() => scrollY)) - y) > 5) await scroll(y);
        }
        await compare(way);
      }
    }
    if (only.includes("jumps") && size === sizes[0] && end >= height / 3) { // less is no jump, see below
      // What can be pressed, at the top, on the way and at the end: some buttons come only with their scene.
      const seen = new Map();
      let was = 0;
      for (const y of [0, ...new Set([0.25, 0.5, 0.75].map((x) => Math.round(end * x))), end]) {
        await byHand(was, y);
        was = y;
        if (y === end) await page.waitForTimeout(3000); // the last scene often goes on by itself before its buttons come
        for (const { k, on, name } of await page.evaluate(controls, [CONTROLS])) if (!seen.has(k) || (on && !seen.get(k).on)) seen.set(k, { y, on, name });
      }
      for (const [key, { y, name }] of [...seen].slice(0, MOST_JUMPS)) {
        const what = name || key;
        doing = `pressing "${what}"`;
        await page.goto(`${site.origin}/__elsewhere`);
        await page.goto(site.origin + path, { waitUntil: "load" });
        await settle();
        await byHand(0, y);
        const from = await page.evaluate(() => scrollY), before = new URL(page.url()).pathname;
        let pressed = false;
        for (let i = 0; i < 20 && !(pressed = await page.evaluate(controls, [CONTROLS, key])); i++) await page.waitForTimeout(500);
        if (!pressed) continue;
        let there = from, still = 0;
        for (let i = 0; i < 40 && still < 6; i++) { await page.waitForTimeout(150); const now = await page.evaluate(() => scrollY).catch(() => there); still = Math.abs(now - there) < 2 ? still + 1 : 0; there = now; }
        if (new URL(page.url()).pathname !== before || Math.abs(there - from) < height / 3 || (await page.evaluate(() => Boolean(document.querySelector("dialog[open]"))))) continue;
        await calm();
        const jumped = { texts: await page.evaluate(readable, 60), picture: await shot() };
        // The same place, arrived at by hand, twice: what differs between those two is only movement.
        const away = there > height ? there - height * 0.8 : there + height * 0.8;
        const hand = [];
        for (let i = 0; i < 2; i++) { await byHand(there, away); await byHand(away, there); hand.push({ texts: await page.evaluate(readable, 0), picture: await shot() }); }
        const [a, b, c] = await ours.evaluate(grids, [jumped.picture, hand[0].picture, hand[1].picture]);
        const lost = gone(hand[0].texts, jumped.texts, alive).filter((t) => hand[1].texts.some((x) => x.text === t)), share = differs(a, b), moves = differs(b, c);
        if (!lost.length && share <= Math.max(12, moves * 2)) continue;
        found.push({ path, size, at: Math.round(there), way: "jump", kind: "jump", what, text: lost.slice(0, 4).join(" | "), missing: lost.length, differs: share });
        await save(`jump-${found.length}-pressed`, jumped.picture);
        await save(`jump-${found.length}-by-hand`, hand[0].picture);
      }
    }
    if (only.includes("start")) for (const y of [0, Math.round(end * 0.45)]) {
      if (y === 0 && end > 0 && found.some((f) => f.kind === "flicker" && f.size === size)) continue;
      doing = y ? `in the first seconds after a reload at ${y} px` : "in the first seconds";
      const wire = await context.newCDPSession(page), film = [];
      wire.on("Page.screencastFrame", (f) => { film.push({ t: f.metadata.timestamp * 1000, src: `data:image/jpeg;base64,${f.data}` }); wire.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
      await page.goto(`${site.origin}/__elsewhere`);
      if (y) { await page.goto(site.origin + path, { waitUntil: "load" }); await settle(); await byHand(0, y); }
      await wire.send("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 480, maxHeight: 960 });
      if (y) await page.reload({ waitUntil: "commit" });
      else await page.goto(site.origin + path, { waitUntil: "commit" });
      await page.waitForTimeout(5000);
      await wire.send("Page.stopScreencast");
      // Only what this page has painted: the page before it is still on the screen for a moment.
      const first = await page.evaluate(() => performance.timeOrigin + (performance.getEntriesByType("paint")[0]?.startTime ?? 0));
      const mine = film.filter((f) => f.t >= first - 1 && f.t <= first + 5000);
      const cells = await ours.evaluate(grids, mine.map((f) => f.src)), v = vanished(mine.map((f, i) => ({ t: f.t - first, cells: cells[i] })));
      if (v) {
        found.push({ path, size, at: y, way: "start", kind: "flicker", text: "", after: v.at, ms: v.ms, share: v.share });
        const i = mine.findIndex((f) => f.t - first >= v.at - 1);
        await save(`start-${y}-before`, mine[Math.max(0, i - 1)].src);
        await save(`start-${y}-gone`, mine[i].src);
      }
      await wire.detach();
    }
    if (only.includes("press")) {
      const pressed = new Set(), kinds = new Map(), told = new Set();
      const enter = async (y) => { await page.goto(`${site.origin}/__elsewhere`); await page.goto(site.origin + path, { waitUntil: "load" }); await settle(); if (y) { for (let i = 1; i <= 8; i++) { await scroll((y * i) / 8); await page.waitForTimeout(80); } await page.waitForTimeout(400); } };
      doing = "before anything was pressed";
      await enter(0);
      for (let y = 0; pressed.size < MOST_PRESSES; y = Math.min(end, y + Math.round(height * 0.6))) {
        await scroll(y);
        await page.waitForTimeout(350);
        for (let next; pressed.size < MOST_PRESSES; ) {
          // Two of a kind are enough: the first press moves a row of buttons, or none does.
          next = (await page.evaluate(controls, [CONTROLS])).find((c) => c.free && !pressed.has(c.k) && (kinds.get(c.kind) ?? 0) < 2);
          if (!next) break;
          pressed.add(next.k);
          kinds.set(next.kind, (kinds.get(next.kind) ?? 0) + 1);
          doing = `pressing "${next.name}"`;
          const watching = page.evaluate(watch, [CONTROLS, next.x, next.y]).catch(() => null);
          await page.mouse.click(next.x, next.y);
          const p = await watching, f = judgePress(p, height, next.list);
          if (f && !told.has(`${f.kind}|${next.name}`)) { told.add(`${f.kind}|${next.name}`); found.push({ path, size, at: y, what: next.name, ...f }); }
          if (!p || p.open || p.elsewhere) await enter(y);
          else if (Math.abs(p.to - p.from) > 4) { await scroll(y); await page.waitForTimeout(500); }
        }
        if (y >= end) break;
      }
    }
    if (only.includes("phone") && size === sizes[0]) {
      const cached = await serve(dir, undefined, { "cache-control": "max-age=600" });
      for (const name of PHONES) {
        const { defaultBrowserType: _, ...device } = devices[name], loads = [];
        const start = async (more = {}) => { const c = await browser.newContext({ ...device, ...more }); await c.addInitScript(knowsPlaces); return c.newPage(); };
        const quiet = await start({ isMobile: false });
        await quiet.goto(cached.origin + path, { waitUntil: "load" });
        await calm(quiet);
        const texts = await quiet.evaluate(readable, 0), stood = [await shot(quiet)];
        await quiet.waitForTimeout(700);
        stood.push(await shot(quiet));
        await quiet.context().close();
        const [ref, later] = await ours.evaluate(grids, stood), most = Math.max(20, differs(ref, later) * 2), detail = (cells) => cells.filter((c) => c.detail > 6).length;
        const look = async (p, way) => {
          let l = null;
          for (const until = Date.now() + PATIENCE / 2; ; await p.waitForTimeout(400)) {
            const src = await shot(p), [cells] = await ours.evaluate(grids, [src]);
            l = { way, src, share: differs(ref, cells), missing: gone(texts, await p.evaluate(readable, 60), alive), emptier: detail(cells) < detail(ref) * 0.7 };
            l.good = l.share <= most && !l.missing.length;
            if (l.good || Date.now() > until) break;
          }
          loads.push(l);
        };
        for (let i = 0; i < FIRST_LOADS; i++) {
          const p = await start();
          await p.goto(cached.origin + path, { waitUntil: "load" });
          await look(p, "a first load");
          if (i === FIRST_LOADS - 1) for (let k = 0; k < RELOADS && loads.filter((l) => !l.good && l.way === "a reload").length < 2; k++) { await p.reload({ waitUntil: "load" }); await look(p, "a reload"); }
          await p.context().close();
        }
        const slow = await start(), { width, height } = device.viewport;
        await slow.route(/\.(png|jpe?g|webp|avif|svg)(\?|$)/, async (r) => { await new Promise((ok) => setTimeout(ok, 1200)); await r.continue().catch(() => {}); });
        await slow.goto(cached.origin + path, { waitUntil: "commit" });
        for (const h of [height - 80, height]) { await slow.waitForTimeout(400); await slow.setViewportSize({ width, height: h }); }
        await slow.waitForLoadState("load");
        await look(slow, "a load with slow pictures, while the window changes its size");
        await slow.context().close();
        // Different every time and with nothing missing, it is another design for a finger, not a fault.
        const other = loads.every((l) => !l.good && !l.emptier && !l.missing.length);
        for (const way of new Set(loads.map((l) => l.way))) {
          const of = loads.filter((l) => l.way === way), bad = of.filter((l) => !l.good);
          if (!bad.length) continue;
          const worst = bad.sort((a, b) => b.share - a.share)[0];
          found.push({ path, size: `${width}x${height}`, way, kind: "phone", device: name, ...(other && { advice: true }), times: bad.length, of: of.length, differs: worst.share, missing: worst.missing.length, text: worst.missing.slice(0, 4).join(" | ") });
          await save(`phone-${name.replace(/ /g, "-")}-${way.split(" ").slice(1, 3).join("-")}`, worst.src);
          await save(`phone-${name.replace(/ /g, "-")}-quiet`, stood[0]);
        }
      }
      cached.close();
    }
    for (const e of errors.values()) if (!found.some((f) => f.kind === "error" && f.path === path && f.size === size && f.text === e.text)) found.push({ path, size, ...e });
    await context.close();
  };
  try {
    // Nearly all of a look is waiting for the page to rest, so several go side by side. A scene drawn without a graphics card needs the processor for itself.
    const first = await browsers[0].newPage();
    await first.goto(site.origin + paths[0], { waitUntil: "load" });
    await first.waitForTimeout(500);
    const atOnce = (await first.evaluate(() => [...document.querySelectorAll("canvas")].some((c) => c.getContext("webgl2") || c.getContext("webgl")))) ? 2 : Math.min(8, cpus().length * 2);
    await first.close();
    const todo = paths.flatMap((p) => sizes.flatMap((s) => LOOKS.filter((l) => only.includes(l) && (!["jumps", "phone"].includes(l) || s === sizes[0])).map((l) => [p, s, [l]])));
    // One browser takes its pictures one after another: three looks share one.
    while (browsers.length * 3 < Math.min(atOnce, todo.length)) browsers.push(await launch());
    await Promise.all(Array.from({ length: atOnce }, async (_, i) => { const b = browsers[i % browsers.length], ours = await b.newPage(); while (todo.length) await walk(b, ours, ...todo.shift()); }));
    const place = (f) => paths.indexOf(f.path) * 10 + Math.max(0, sizes.indexOf(f.size));
    found.sort((a, b) => place(a) - place(b));
  } finally {
    await Promise.all(browsers.map((b) => b.close()));
    site.close();
  }
  return found;
}

export function parseArgs(argv) {
  const o = { dir: "dist", paths: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === "--json" || a === "--help") o[a.slice(2)] = true;
    else if (!/^--(dir|path|sizes|at|out|only)$/.test(a)) throw new Error(`Unknown argument: ${a}. See --help.`);
    else if (v === undefined) throw new Error(`${a} needs a value`);
    else if (a === "--path") o.paths.push(argv[++i]);
    else if (a === "--sizes") o.sizes = argv[++i].split(",");
    else if (a === "--only") o.only = argv[++i].split(",");
    else if (a === "--at") o.at = argv[++i].split(",").map(Number);
    else o[a.slice(2)] = argv[++i];
  }
  if (o.sizes?.some((s) => !/^\d{3,4}x\d{3,4}$/.test(s))) throw new Error("--sizes must be like 390x844,1280x800");
  if (o.only?.some((x) => !LOOKS.includes(x))) throw new Error(`--only takes ${LOOKS.join(", ")}`);
  if (o.at?.some((n) => !(n > 0))) throw new Error("--at must be places in px, like 800,2100");
  return { ...o, paths: o.paths.length ? o.paths : ["/"] };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) return console.log(HELP);
  const r = await check(o);
  const faults = r.filter((f) => !f.advice), advice = r.length - faults.length;
  if (o.json) console.log(JSON.stringify(r, null, 1));
  else {
    for (const f of r) if (f.kind === "moved") console.log(`${f.advice ? "advice: " : ""}${f.path} ${f.size}, ${f.at} px: "${f.what}" goes from ${f.from.join(",")} to ${f.to.join(",")} when it is pressed${f.advice ? ", alone: right only if it is itself the thing that is moved" : ": the next press misses it"}`);
    else if (f.kind === "too fast") console.log(`advice: ${f.path} ${f.size}, ${f.at} px: "${f.what}" runs through ${f.by} px of the story in ${(f.ms / 1000).toFixed(1)} s: nobody can watch that`);
    else if (f.kind === "phone") console.log(`${f.advice ? "advice: " : ""}${f.path} on a phone (${f.device}): after ${f.way}, ${f.times} of ${f.of} times ${[f.differs ? `${f.differs}% of the picture is not that of a plain window of its size` : "", f.missing ? `${f.missing} texts are missing: ${f.text}` : ""].filter(Boolean).join(", and ")}`);
    else if (f.kind === "jump") console.log(`${f.path} ${f.size}: "${f.what}" goes to ${f.at} px, but ${[f.differs ? `${f.differs}% of the picture is not that of the place` : "", f.missing ? `${f.missing} texts are missing: ${f.text}` : ""].filter(Boolean).join(", and ")}`);
    else if (f.kind === "picture") console.log(`${f.path} ${f.size}, ${f.at} px, ${WAYS[f.way]}: the texts are there, but ${f.differs}% of the picture is not that of the place`);
    else if (f.kind === "flicker") console.log(`${f.path} ${f.size}, ${f.at ? `after a reload at ${f.at} px` : "after loading"}: ${f.share}% of the screen had a picture that vanished after ${f.after} ms and came back ${f.ms} ms later`);
    else console.log(f.kind === "error" ? `${f.path} ${f.size}: error ${f.way}: ${f.text}` : `${f.advice ? "advice, the page changes by itself: " : ""}${f.path} ${f.size}, ${f.at} px, ${WAYS[f.way]}: ${f.kind === "blank" ? "nothing can be read" : `${f.missing} of ${f.of} texts missing`}: ${f.text}`);
    console.log(`${faults.length ? `${faults.length} ${faults.length === 1 ? "fault" : "faults"}` : "The page is whole wherever one arrives, and holds still under the finger"}${advice ? `, ${advice} to look at` : ""}`);
  }
  if (faults.length) process.exit(1);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
