#!/usr/bin/env node
// Every sentence a visitor can read on a built page, in every state and after every order of steps, for somebody who didn't write it.
// A sentence is seldom false where it was written; it is false after what the visitor did before. The script doesn't judge.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { known, knowsPlaces, loadPlaywright, serve, step as take } from "./built-site.mjs";

const HELP = `Usage: node factory/scripts/sentences.mjs --dir <built> --out <folder> [options]

  --path </page?x#y>  a page or an address of a state; can be repeated (default /)
  --do "<steps>"      a state on every path, as check-craft.mjs takes it: "#start > wait:4000 > type:#name=Ada"; can be repeated
  --checks <file>     checks.json: { paths, states: ["<steps>"] } or { pages, scenes: [{ path }], states: [{ name, path, do }] }; it can hold next, not, wait and long too
  --facts <file>      what is true about the subject: makes the folder ready for a reader who never sees the page, with TASK.md and FACTS.md
  --next <css>        what leads on (default: a button or link named Next, Continue, Ďalej, Pokračovať, Weiter …)
  --not <css>         leave out what stands in here, such as a demo bar or a list of names
  --wait, --long <s>  how long to wait for what changes by itself: after a press (default 7), and where nothing was pressed (35)
  --most <n>          how many states on how many paths, each state at least on one path (default 40)
  --tries <n>         how many controls to press by itself, over all paths (default 16); the others are named
  --size, --pages     the screen (default 390x844), and how many pages work side by side (default 6)

From every path, every state and every control it pressed itself, it goes on in three ways: scrolls to the end, presses Next to the
end, and waits. Writes sentences.md (start here), orders.md and sheet-<n>.jpg. (heard) is for screen readers only, [ ] is a control.`;
const NEXT = "^(next|continue|go on|onwards?|keep going|ďalej|dalej|pokračovať|pokračuj|další|pokračovat|weiter|suivant|siguiente)(?!\\p{L})";
const MOST_NEXT = 30;

// Runs in the page: the texts that can be read now, the controls that can be pressed now, and `still`, which changes while something moves.
function read({ not, next, nextCss }) {
  const W = innerWidth, H = innerHeight, seen = new Set(), heard = new Set(), controls = [], css = (e) => getComputedStyle(e);
  const dead = new Set([...document.querySelectorAll("body *")].filter((e) => css(e).pointerEvents === "none"));
  // elementsFromPoint passes over what takes no clicks, though it is read and covers like everything else.
  const all = new CSSStyleSheet(); all.replaceSync("*{pointer-events:auto!important}");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, all];
  const tidy = (t) => (t ?? "").replace(/\s+/g, " ").trim(), out = (e) => not && e.closest(not);
  const up = function* (e) { for (let n = e; n?.nodeType === 1; n = n.parentElement) yield n; };
  const solid = (e) => up(e).reduce((o, n) => o * Number(css(n).opacity), 1);
  const there = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true }) && solid(e) > 0.4;
  const paints = (e) => /^(IMG|VIDEO)$/.test(e.nodeName) || css(e).backgroundImage !== "none" || !/^(transparent|rgba\(.*, 0(\.[0-4]\d*)?\))$/.test(css(e).backgroundColor);
  const forEars = (e) => up(e).some((n) => { const c = css(n), b = n.getBoundingClientRect(); return n !== document.body && (((b.width <= 2 || b.height <= 2) && c.overflow !== "visible") || /inset\((50|100)%/.test(c.clipPath) || b.right < 0); });
  const open = (e, b) => [0.1, 0.5, 0.9].some((k) => {
    const x = Math.max(b.left, 0) + (Math.min(b.right, W) - Math.max(b.left, 0)) * k, y = (Math.max(b.top, 0) + Math.min(b.bottom, H)) / 2;
    const pile = document.elementsFromPoint(x, y), i = pile.findIndex((s) => s === e);
    return i >= 0 && !pile.slice(0, i).some((s) => !s.contains(e) && !e.contains(s) && paints(s) && solid(s) > 0.9);
  });
  const inside = (b) => b.width > 3 && b.height > 5 && b.bottom > 3 && b.top < H - 3 && b.right > 3 && b.left < W - 3;
  const PRESS = "button, a[href], summary, select, input, textarea, [role=button], [role=tab], [role=switch]", LINE = "p, li, h1, h2, h3, h4, h5, h6, td, th, dt, dd, figcaption, caption, legend, text";
  // The words that are read as one: a link in the middle of a sentence belongs to the sentence.
  const block = (e) => {
    const b = e.closest(`${PRESS}, ${LINE}, label, output, [role=status], [role=alert]`), line = b?.parentElement?.closest(LINE);
    return b ? (line && css(b).display === "inline" ? line : b) : (up(e).find((n) => !css(n).display.startsWith("inline")) ?? e);
  };
  const name = (e) => tidy(e.getAttribute("aria-label") || e.innerText || e.labels?.[0]?.innerText || e.title || e.value || e.id || e.nodeName).slice(0, 48);
  const blocks = new Map(), ears = new Map(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode()); ) {
    const e = n.parentElement;
    if (!n.data.trim() || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TEXTAREA)$/.test(e.nodeName) || out(e) || !there(e)) continue;
    const b = block(e), before = blocks.get(b), a = before?.end;
    if (forEars(e)) { if (!e.closest("[aria-hidden=true]")) ears.set(b, `${ears.get(b) ?? ""} ${n.data}`); continue; }
    const r = document.createRange(); r.selectNodeContents(n);
    const boxes = [...r.getClientRects()], z = boxes[0];
    if (!boxes.filter(inside).some((x) => open(e, x))) continue;
    const joined = a && Math.abs(a.bottom - z.bottom) < 6 && Math.abs(a.right - z.left) < 1.5;
    blocks.set(b, { text: (before?.text ?? "") + (joined ? "" : " ") + n.data, end: boxes.at(-1) });
  }
  for (const [e, { text }] of blocks) seen.add(e.matches(PRESS) ? `[${tidy(text)}]` : tidy(text));
  ears.forEach((t) => heard.add(tidy(t)));
  for (const e of document.querySelectorAll(`${PRESS}, img[alt], [role=img]`)) {
    const b = e.getBoundingClientRect();
    if (out(e) || !there(e) || !inside(b) || !open(e, b)) continue;
    const said = tidy(e.getAttribute("aria-label") || e.alt), field = e.matches("select") ? e.selectedOptions[0]?.text : e.matches("textarea, input:not([type=range], [type=checkbox], [type=radio], [type=password])") ? e.value || e.placeholder : "";
    if (!e.closest("[aria-hidden=true]")) for (const t of [said, tidy(e.getAttribute("aria-valuetext"))]) if (t && t !== tidy(e.innerText)) heard.add(t);
    if (field) seen.add(`[${tidy(field)}]`);
    const away = e.matches("a") && (e.origin !== location.origin || e.target === "_blank" || e.hasAttribute("download"));
    if (!e.matches(PRESS) || dead.has(e) || e.disabled || e.ariaDisabled === "true") continue;
    const kind = away || e.href === location.href ? "leads away or nowhere" : e.matches("textarea, input:not([type=range], [type=checkbox], [type=radio], [type=button], [type=submit])") ? "wants to be filled in" : e.type === "range" ? "range" : e.matches("select") ? "select" : e.matches("a") ? "link" : "button";
    controls.push({ place: placeOf(e), name: name(e), kind, on: nextCss ? e.matches(nextCss) : new RegExp(next, "iu").test(name(e)) && name(e).length < 32 });
  }
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== all);
  // A status that is said as it is written is one sentence.
  const bare = (t) => t.replace(/[^\p{L}\d]/gu, "").toLowerCase(), written = new Set([...seen].map(bare));
  const texts = [...seen, ...[...heard].filter((t) => !written.has(bare(t))).map((t) => `(heard) ${t}`), `(tab) ${tidy(document.title)}`].filter((t) => /\p{L}/u.test(t.replace(/^\(\w+\)/, "")));
  let still = texts.join();
  for (const e of document.querySelectorAll("body *")) { const b = e.getBoundingClientRect(); if (b.width && b.bottom > 0 && b.top < H) still += `${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.width)};`; }
  // An app scrolls in a part of its own.
  const own = document.scrollingElement, s = globalThis.scroller = own.scrollHeight > H + 4 ? own : [...document.querySelectorAll("body *")].filter((e) => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(css(e).overflowY) && e.clientHeight > H * 0.4).at(-1) ?? own;
  return { texts, controls, still, y: Math.round(s.scrollTop), end: s.scrollHeight - s.clientHeight };
}

const masked = (t) => t.replace(/\d+/g, "0");
const listed = (names) => names.reduce((l, n) => { const last = l.at(-1); if (last?.n === n) last.times++; else l.push({ n, times: 1 }); return l; }, []).map(({ n, times }) => (times > 1 ? `${n} ×${times}` : n)).join(" > ");

/** Walks every order: { path, state, way, steps: [{ did, texts, passing, pressed, pic }] }. "left" holds what was not done: "path: why" to names. */
async function walkAll(o, browser, origin) {
  const [width, height] = o.size.split("x").map(Number), third = Math.round(height / 3), asked = { not: o.not, next: NEXT, nextCss: o.next };
  const queue = o.paths.map((path) => ({ path, state: "", way: "scroll", rank: 0, first: true })), orders = [], left = new Map(), pics = new Map(), offered = new Map(), met = new Map(), used = new Set();
  let starts = queue.length, states = 0, running = 0, waiting = 0;
  const skip = (path, why, name) => { const k = `${path}: ${why}`; left.set(k, (left.get(k) ?? new Set()).add(name)); };

  async function run(order) {
    const context = await browser.newContext({ viewport: { width, height } }), page = await context.newPage(), pressed = [], did = [], steps = (order.steps = []);
    await page.addInitScript(knowsPlaces);
    await page.route((u) => u.origin !== origin && u.protocol.startsWith("http"), (r) => r.abort());
    let now = null;
    // Reads while something is being done and until nothing moves, so that a text that only passes by is caught too.
    const look = async (what, { doing, quiet = 350, most = 4000 } = {}) => {
      let busy = Boolean(doing), was = null, same = 0, since = Date.now();
      const start = since, views = [], result = doing?.finally(() => { busy = false; since = Date.now(); });
      for (; ; await sleep(80)) {
        const v = await page.evaluate(read, asked).catch(() => null), took = Date.now() - start; // null: between two addresses
        if (v) { same = v.still === was ? same + 1 : 0; if (!same) since = Date.now(); was = v.still; views.push(v); }
        if (!busy && ((same >= 2 && Date.now() - since >= quiet) || took > (v ? most : most + 10000))) break;
      }
      if (!views.length) throw new Error("the page could not be read");
      const ok = await result, last = steps.at(-1);
      now = views.at(-1);
      for (const c of now.controls) if (!c.on) met.set(`${order.path}|${c.name}`, { ...c, path: order.path });
      const texts = new Set(now.texts), words = new Set(now.texts.map(masked)), passing = [...new Set(views.flatMap((v) => v.texts))].filter((t) => !last?.texts.has(t) && !texts.has(t)), key = [...words].sort().join("|");
      // Only a number has changed: the same step.
      if (!doing && last?.key === key && passing.every((t) => words.has(masked(t)))) { for (const t of [...texts, ...passing]) last.texts.add(t); return ok; }
      // The same words after the same presses are one picture; after another press they can stand beside another picture.
      const id = [order.path, listed(pressed), key].join("\n"), pic = pics.get(id) ?? {};
      steps.push({ did: what, key, texts, passing, pressed: listed(pressed), pic });
      if (!pics.has(id)) pics.set(id, pic).get(id).src = (await page.screenshot({ type: "jpeg", quality: 60, timeout: 20000 }).catch(() => null))?.toString("base64");
      return ok;
    };
    // A third of the screen at a time: captions of a story told by scrolling often stand for less than half of one.
    const to = (y) => page.evaluate((top) => { scroller.scrollTo({ top, behavior: "instant" }); return Math.round(scroller.scrollTop); }, y);
    const go = async (y, quiet) => look(`scrolled to ${await to(y)} px`, { quiet, most: quiet * 9 });
    const set = async (c) => {
      const e = (await page.evaluateHandle((p) => [...document.querySelectorAll("body *")].find((x) => placeOf(x) === p), c.place)).asElement();
      if (c.kind === "range") return e.press("End");
      if (c.kind === "select") return e.selectOption({ index: 1 });
      // With the mouse where it stands: Playwright's own click scrolls the page when something is in the way, and a story moves on.
      const at = await e.evaluate((n) => { const b = n.getBoundingClientRect(), x = (Math.max(b.left, 0) + Math.min(b.right, innerWidth)) / 2, y = (Math.max(b.top, 0) + Math.min(b.bottom, innerHeight)) / 2; return n.contains(document.elementFromPoint(x, y)) ? [x, y] : null; });
      return page.mouse.click(...at); // an error when it is covered
    };
    const idle = async (ms, what) => { waiting++; for (const start = Date.now(); Date.now() - start < ms; await sleep(300)) await look(what(Math.round((Date.now() - start) / 1000)), { quiet: 0 }).catch(() => {}); waiting--; };
    // What a press sets off in a drawing can take a second before the words follow.
    const press = (c) => look(c.name, { quiet: c.on ? 500 : 1500, doing: set(c).then(() => true, () => false) });
    const fail = (why) => skip(order.path, why, order.state || listed(did) || "start");
    const offer = () => { if (order.first) { order.first = false; if (--starts === 0) choose(); } };
    try {
      await page.goto(origin + order.path, { waitUntil: "load" });
      await look("opened", { quiet: 600 });
      if (order.first) for (const [i, s] of o.states.entries()) {
        // An app has states that exist on some of its addresses only.
        const one = s.do.split(/\s+>\s+/)[0], sel = /^type:(.+)=/.exec(one)?.[1] ?? one;
        if ((!s.path || s.path === order.path) && (/^wait:/.test(one) || (await page.locator(sel).count()))) {
          if (s.on && states >= o.most) { skip(order.path, `states not walked here too, over --most ${o.most}`, s.name ?? s.do); continue; }
          s.on = true; states++; queue.push({ path: order.path, do: s.do, state: s.name ?? "", way: "scroll", rank: 1 + i });
        }
      }
      for (const s of order.do?.split(/\s+>\s+/) ?? []) {
        const ms = Number(/^wait:(\d+)$/.exec(s)?.[1]), typed = /^type:(.+)=([^=]*)$/.exec(s)?.[2];
        if (ms) { await idle(ms, () => "by itself"); continue; }
        const label = typed !== undefined ? `typed "${typed}"` : await page.locator(s).locator("visible=true").first().evaluate((e) => (e.getAttribute("aria-label") || e.innerText || e.id).replace(/\s+/g, " ").trim().slice(0, 48), null, { timeout: 4000 }).catch(() => s);
        did.push(label); used.add(`${order.path}|${label}`);
        if (!now.controls.some((c) => c.on && c.name === label)) pressed.push(label);
        if (!(await look(label, { quiet: 1200, doing: take(page, s, 5000) }))) return fail(`"${s}" can't be done after`);
      }
      order.state ||= listed(did);
      if (order.press) {
        const c = order.press, there = () => now.controls.some((x) => x.place === c.place && x.name === c.name);
        // A story follows the scroll late, so the control can belong to a place a little higher; or it is there only after the whole way.
        for (const up of [0, 1, 2]) if (!there()) await go(c.y - up * third, 500);
        if (!there()) for (await go(0, 350); !there() && now.y < now.end - 2 && now.y <= c.y; ) await go(now.y + third, 350);
        if (!there()) return fail("not there when one comes back to it");
        pressed.push(c.name);
        if (!(await press(c))) return fail("covered, so it can't be pressed");
      }
      if (order.way === "scroll") {
        if (now.controls.some((c) => c.on)) queue.push({ ...order, first: false, way: "Next" });
        // Where there is nothing to scroll, this page can do the waiting.
        if (now.end - now.y > 8) queue.push({ ...order, first: false, way: "wait" }); else order.way = "wait";
      }
      for (let from = -1; ; await go((from = now.y) + third, 160)) {
        if (order.first) for (const c of now.controls) { const k = `${order.path}|${c.place}|${c.name}`; if (!c.on && !offered.has(k)) offered.set(k, { ...c, path: order.path, y: now.y }); }
        if (order.way !== "scroll" || now.y >= now.end - 2 || now.y <= from) break;
      }
      offer();
      if (order.way === "wait") await idle((order.state ? o.wait : o.long) * 1000, (n) => `by itself, after ${n} s`);
      if (order.way === "Next") for (let been = new Set(), c; (c = now.controls.find((x) => x.on)) && !been.has(now.still); ) {
        been.add(now.still);
        if (been.size > MOST_NEXT) { fail(`stopped after ${MOST_NEXT} times ${c.name}, after`); break; }
        if (!(await press(c))) { fail(`${c.name} is covered the ${been.size}. time, after`); break; }
      }
    } catch (e) { fail(e.message.split("\n")[0]); } finally { orders.push(order); offer(); await context.close(); }
  }
  // Each control once: a name that was not pressed yet before one that was, buttons before links, in turn from each path.
  function choose() {
    const names = new Set(), nth = new Map(), can = [];
    for (const c of offered.values()) {
      used.add(`${c.path}|${c.name}`);
      if (/ /.test(c.kind)) { skip(c.path, c.kind, c.name); continue; }
      nth.set(c.path, (nth.get(c.path) ?? 0) + 1);
      can.push({ ...c, late: nth.get(c.path) + (names.has(c.name) ? 1000 : 0) + (c.kind === "link" ? 500 : 0) });
      names.add(c.name);
    }
    can.sort((a, b) => a.late - b.late).forEach((c, i) => (i < o.tries ? queue.push({ path: c.path, press: c, state: c.name, way: "scroll", rank: 1000 }) : skip(c.path, `not pressed, over --tries ${o.tries}`, c.name)));
  }
  // A page that only waits needs no processor: others go on beside it.
  for (; queue.length || running; await sleep(40)) while (queue.length && running - waiting < o.pages && running < o.pages * 2) { running++; run(queue.shift()).finally(() => running--); }
  for (const s of o.states) if (!s.on) skip("no path", "the first step of this state is nowhere", s.do);
  for (const [k, c] of met) if (!used.has(k)) skip(c.path, "came only later, so it was not pressed", c.name);
  return { orders, left };
}

async function sheets(browser, o, list) {
  const [w, h] = o.size.split("x").map(Number), wide = w > h ? 360 : 180, per = (1440 / wide) * (w > h ? 5 : 3), page = await browser.newPage({ viewport: { width: 1440, height: 800 } });
  for (let n = 0; n * per < list.length; n++) {
    const tiles = list.slice(n * per, (n + 1) * per).map((p) => `<figure>${p.id}<img src="data:image/jpeg;base64,${p.src}"></figure>`);
    await page.setContent(`<style>body{margin:0;display:flex;flex-wrap:wrap;font:bold 15px sans-serif}figure{margin:0;width:${wide}px}img{width:${wide - 6}px;display:block}</style>${tiles.join("")}`);
    await page.screenshot({ path: join(o.out, `sheet-${n + 1}.jpg`), type: "jpeg", quality: 75, fullPage: true });
  }
}

/** Writes sentences.md and orders.md, and gives back the pictures with their numbers. */
function write(o, { orders, left }) {
  const at = (r) => o.paths.indexOf(r.path) * 1e4 + r.rank, told = [], same = [], seen = new Set(), values = new Map(), rows = new Map(), paths = new Set(), pictures = [];
  orders.sort((a, b) => at(a) - at(b) || a.state.localeCompare(b.state) || a.way.localeCompare(b.way));
  for (const r of orders) { if (r.steps.length) (r.steps.every((s) => seen.has(s.pic)) ? same : told).push(r); for (const s of r.steps) seen.add(s.pic); }
  const start = (r) => `${r.path}: ${r.state || "start"}, then ${{ scroll: "scrolled to the end", Next: "only Next", wait: "waited" }[r.way]}`, list = (t) => [...t].join(" / ");
  // A clock is one sentence with many values; two servers are two sentences.
  for (const r of told) for (const s of r.steps) for (const t of [...s.texts, ...s.passing]) values.set(masked(t), (values.get(masked(t)) ?? new Set()).add(t));
  const say = (t) => { const v = [...values.get(masked(t))]; return v.length > 3 ? `${v[0]} (${v.length} values of its numbers)` : t; };
  const body = told.map((r, i) => {
    const lines = [];
    let was = new Set(), as = null;
    // After a press, what stood before it and stands on is what can have become false.
    const stay = (all, before, did) => { const on = /^(scrolled|by itself|opened)/.test(did) ? [] : [...all].filter((t) => before.has(t) && !/^(\[|\(tab\))/.test(t)); return on.length ? ` _still: ${list(on)}_` : ""; };
    r.steps.forEach((s, k) => {
      const id = `${i + 1}.${k + 1}`, all = new Set([...s.texts].map(say)), by = new Set(s.passing.map(say).filter((t) => !all.has(t)));
      paths.add(r.path);
      for (const t of new Set([...all, ...by])) {
        const row = rows.get(t) ?? { t, where: new Map(), times: 0 }, on = row.where.get(r.path) ?? new Map(), after = s.pressed || "nothing pressed";
        rows.set(t, row); row.where.set(r.path, on); row.times++;
        if (!on.has(after)) on.set(after, id);
      }
      // What was walked before with the same presses is named, not told again.
      if (s.pic.id) {
        if (!as) lines.push((as = { from: id, same: [] }));
        as.to = id; as.same.push(s.pic.id);
      } else {
        as = null; s.pic.id = id; if (s.pic.src) pictures.push(s.pic);
        const gone = [...was].filter((t) => !all.has(t));
        lines.push(`- **${id} ${s.did}**: ${list([...all].filter((t) => !was.has(t))) || "nothing new"}${stay(all, was, s.did)}${by.size ? ` _passing by: ${list(by)}_` : ""}${gone.length ? ` ~~${list(gone)}~~` : ""}`);
      }
      was = all;
    });
    return `## ${i + 1}. ${start(r)}\n\n${lines.map((l) => (l.same ? `- ${l.from}${l.to === l.from ? "" : ` to ${l.to}`}: the same as ${l.same.join(", ")}` : l)).join("\n")}`;
  });
  const always = [], lines = [], controls = [], steps = told.reduce((n, r) => n + r.steps.length, 0);
  for (const w of rows.values()) (w.times === steps ? always : w.t.startsWith("[") ? controls : lines).push(w);
  const where = (w) => [...w.where].map(([p, on]) => (paths.size > 1 ? `**${p}** ` : "") + [...on].map(([n, id]) => `${n} (${id})`).join(" · ")).join("<br>");
  const table = (l) => `| It says | It stood after (where to see it first) |\n|---|---|\n${l.map((w) => `| ${w.t.replace(/\|/g, "\\|")} | ${where(w).replace(/\|/g, "\\|")} |`).join("\n")}`;
  const file = (name, ...parts) => writeFileSync(join(o.out, name), `${parts.join("\n\n")}\n`), points = (l) => l.map((x) => `- ${x}`).join("\n") || "- nothing";
  const cases = lines.reduce((n, w) => n + [...w.where.values()].reduce((m, on) => m + on.size, 0), 0), sum = `${lines.length} sentences in ${cases} situations, ${controls.length} controls, ${always.length} that always stand`;
  file("sentences.md", `# ${sum}`,
    "Ask of every name beside a sentence: is it still true after that? The number leads to orders.md and to the picture. (heard) is said to screen readers only, (tab) is the title, [ ] is a control.",
    table(lines), "## Buttons, links and fields", table(controls), "## Stood at every step, whatever was pressed", points(always.map((w) => w.t)));
  file("orders.md", `# ${told.length} orders`, "Each step: what was done, what is new, _what still stands after a press_, and ~~what is gone~~. The pictures have the same numbers.", ...body,
    "## Walked, and all of it is told above", points(same.map(start)), "## Not done", points([...left].map(([why, names]) => `${why}: ${list(names)}`)));
  return { pictures, line: `${told.length} orders, ${sum}, ${pictures.length} pictures, in ${o.out}${left.size ? "; what was not done stands at the end of orders.md" : ""}` };
}

async function main(argv) {
  const o = { paths: [], states: [], wait: 7, long: 35, most: 40, tries: 16, size: "390x844", pages: 6 };
  if (!argv.length || argv.includes("--help")) return console.log(HELP);
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i].slice(2), v = argv[i + 1];
    if (!/^--(dir|out|path|do|checks|facts|next|not|wait|long|most|tries|size|pages)$/.test(argv[i]) || v === undefined) throw new Error(`Unknown or without a value: ${argv[i]}. See --help.`);
    if (k === "path") o.paths.push(v); else if (k === "do") o.states.push(v); else o[k] = typeof o[k] === "number" ? Number(v) : v;
  }
  if (!o.dir || !o.out) throw new Error("--dir and --out are needed");
  const c = o.checks ? JSON.parse(readFileSync(o.checks, "utf8")) : {};
  for (const k of ["next", "not", "wait", "long"]) if (c[k] !== undefined && !argv.includes(`--${k}`)) o[k] = c[k];
  o.states = [...o.states, ...(c.states ?? [])].map((s) => (typeof s === "string" ? { do: s } : { ...s })).filter((s) => s.do);
  o.paths = [...new Set([...o.paths, ...(c.paths ?? c.pages ?? []), ...[...(c.scenes ?? []), ...o.states].map((s) => s.path).filter(Boolean)])];
  if (!o.paths.length) o.paths = ["/"];
  for (const p of o.paths) known(o.dir, p);
  mkdirSync(o.out, { recursive: true });
  for (const f of readdirSync(o.out)) if (/^sheet-\d+\.jpg$/.test(f)) rmSync(join(o.out, f)); // of an earlier, longer run
  const site = await serve(o.dir), browser = await loadPlaywright().chromium.launch();
  try {
    const { pictures, line } = write(o, await walkAll(o, browser, site.origin));
    await sheets(browser, o, pictures);
    if (o.facts) { cpSync(new URL("./sentences-task.md", import.meta.url), join(o.out, "TASK.md")); cpSync(o.facts, join(o.out, "FACTS.md")); }
    console.log(line);
  } finally { await browser.close(); site.close(); }
}
main(process.argv.slice(2)).catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
