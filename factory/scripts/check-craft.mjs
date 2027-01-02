#!/usr/bin/env node
// Finds the finishing faults that cost every design its points for Craft: text or a control covered by something else, two
// texts on top of each other, cut-off text, things over the edge, drawings with tiny lettering, screens with nothing on them, and
// targets that are to be pressed but lie outside the screen.
// It walks through the page at every size, forwards, in small steps. On the way, at 390 and 1280 px, it also finds a stage that stands
// still: more than one screen of scrolling on which the picture doesn't change, so that who only scrolls thinks nothing is left to come.
// In a state in which something was typed, it follows a link that names it ("Log in with this email") and looks whether it came along.
//
// "No faults" does not mean finished. By its nature it misses: words drawn as SVG paths, in a canvas or in a picture; a label over
// the wrong part of a drawing; wrong proportions; everything that happens during a movement, because it waits until things
// rest; and beauty. Look at the pictures yourself, and let `reviewer` look.
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differs, drawsNothing, drawsSmall, grids, known, likeness, loadPlaywright, reached, rest, serve, step as take } from "./built-site.mjs";

const HELP = `Usage: node factory/scripts/check-craft.mjs [options]

  --dir <folder>     the built site (default dist)
  --path </page/>    a page, with ?query if needed; can be repeated (default /)
  --do "<steps>"     also walk the page after these steps; can be repeated, once per state. Steps are joined with " > ": a
                     selector is clicked, wait:<ms> lets time pass, type:<selector>=<text> fills a field in; after each step it
                     looks whether what can be pressed is on the screen. --do "#start > wait:4000 > #mute"
                     --do "type:#email=ada@example.org > #send"
  --sizes <list>     default 320x640,390x844,768x1024,1280x800,844x390
  --step <px>        how far to scroll each time (default a quarter of the screen)
  --out <folder>     save one picture per fault
  --json             the faults as JSON

With several pages, a state is walked at every size on the first page that has it, and at 390 and 1280 px on the others. Where it isn't there it
is skipped and named; one that works on none is an error.

Exit code 1 when there is a fault. A fault that is meant is marked on the element: data-craft="ok". What only passes by is no
fault: text that scrolls under a bar that stays, a layer that replaces the whole scene, a label that takes another one's place, or what an open dialog lies on.
It misses words drawn as paths or in a canvas, labels over the wrong part of a drawing, wrong proportions, and anything during a
movement: no faults doesn't mean finished. A stage that moves by itself while the scroll changes nothing isn't seen either, and a link that
names what was typed is known only when it holds the typed words, or says "this" with the name of the field.`;
const SIZES = ["320x640", "390x844", "768x1024", "1280x800", "844x390"], FILMED = ["390x844", "1280x800"];

// Runs in the page: the faults in what is on the screen now.
export function faults() {
  const W = innerWidth, H = innerHeight, out = [];
  const say = (e) => (e.getAttribute("aria-label") || e.innerText || e.textContent || e.id || e.tagName).replace(/\s+/g, " ").trim().slice(0, 50);
  const seen = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  // How solid an element is, with everything it stands in: half faded things are on their way in or out.
  const solid = (e) => { let o = 1; for (let n = e; n && n.nodeType === 1; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; };
  // Text for screen readers only is squeezed into a pixel.
  const forEars = (e) => { for (let n = e; n && n !== document.body; n = n.parentElement) { const c = getComputedStyle(n), b = n.getBoundingClientRect(); if ((b.width <= 2 || b.height <= 2) && c.overflow !== "visible" || /inset\(50%|rect\((0|1)px/.test(c.clipPath + c.clip)) return true; } return false; };
  const meant = (e) => e.closest("[data-craft=ok]");
  const kin = (a, b) => a === b || a.contains(b) || b.contains(a);
  const add = (kind, e, more = "") => out.push({ kind, what: say(e), more });

  // Behind an open dialog nothing is read or pressed: only the dialog counts.
  const over = [...document.querySelectorAll("dialog:modal, [aria-modal=true]")].filter(seen).at(-1), root = over ?? document.body;
  // The ink of a text: the box around it is higher than its letters, which large type in close lines shows.
  const pen = document.createElement("canvas").getContext("2d");
  const inkOf = (e, text, b) => {
    const c = getComputedStyle(e);
    pen.font = `${c.fontStyle} ${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
    const m = pen.measureText(text), scale = b.height / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) || 1;
    return { top: b.top + (m.fontBoundingBoxAscent - m.actualBoundingBoxAscent) * scale, bottom: b.bottom - (m.fontBoundingBoxDescent - m.actualBoundingBoxDescent) * scale };
  };
  // Every line of text as it stands on the screen.
  const lines = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode()); ) {
    const e = n.parentElement;
    if (!n.data.trim() || !e || ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "OPTION"].includes(e.nodeName) || !seen(e) || meant(e) || forEars(e) || solid(e) < 0.9) continue;
    const r = document.createRange();
    r.selectNodeContents(n);
    for (const b of r.getClientRects()) if (b.width > 3 && b.height > 6 && b.bottom > 4 && b.top < H - 4 && b.width < W * 2) lines.push({ e, b, ink: inkOf(e, n.data.trim(), b) });
  }
  const name = (e) => say(e).replace(/^\w+$/, (t) => (t === e.tagName && e.getAttribute("class") ? `${t}.${e.getAttribute("class").split(" ")[0]}` : t));
  const alpha = (colour) => (colour === "none" || colour === "transparent" ? 0 : Number(/^rgba\(.*,\s*([\d.]+)\)$/.exec(colour)?.[1] ?? 1));
  const paints = (e) => {
    const c = getComputedStyle(e);
    if (["IMG", "VIDEO"].includes(e.nodeName)) return true;
    if (["circle", "ellipse", "path", "polygon", "rect"].includes(e.nodeName)) return alpha(c.fill) * Number(c.fillOpacity) > 0.5;
    return alpha(c.backgroundColor) > 0.5 || c.backgroundImage !== "none";
  };
  // Does it stay on the screen while the page scrolls?
  const stays = (e) => { for (let n = e; n && n.nodeType === 1; n = n.parentElement) if (/fixed|sticky/.test(getComputedStyle(n).position)) return true; return false; };
  // What lies under a bar can be scrolled clear, except the first lines at the top of the page and the last at its end.
  const stuck = (y) => (y < H / 2 ? scrollY < 2 : scrollY + H > document.documentElement.scrollHeight - 2);
  const replaces = (e) => { const b = e.getBoundingClientRect(); return b.width * b.height > W * H * 0.6; };
  // One label takes the place of another: same corner, and nothing of the old one looks out.
  const swaps = (c, e) => {
    const n = c.getBoundingClientRect(), o = e.getBoundingClientRect();
    return c.innerText?.trim() && Math.abs(n.top - o.top) < 12 && Math.abs(n.bottom - o.bottom) < 12 && (Math.abs(n.left - o.left) < 12 || Math.abs(n.right - o.right) < 12) && n.left <= o.left + 1 && n.right >= o.right - 1;
  };
  // What lies on this line of text: looked up every 8 px along it, because a small thing over one word is a fault too.
  const covering = (e, b) => {
    const from = Math.max(b.left, 0), to = Math.min(b.right, W), n = Math.max(3, Math.min(40, Math.round((to - from) / 8))), found = [];
    const at = (x, y) => {
      if (y <= 0 || y >= H) return null;
      const stack = document.elementsFromPoint(x, y), i = stack.findIndex((s) => s === e || e.contains(s));
      return stack.slice(0, Math.max(i, 0)).find((s) => !kin(s, e) && paints(s) && solid(s) > 0.9 && !meant(s) && !replaces(s) && !swaps(s, e) && (stuck(y) || stays(s) === stays(e))) ?? null;
    };
    for (let i = 0; i < n; i++) { const x = from + ((to - from) * (i + 0.5)) / n, c = at(x, b.top + b.height * 0.35); if (c && at(x, b.top + b.height * 0.65)) found.push(c); }
    return found.length >= Math.max(2, n * 0.1) ? found[0] : null;
  };
  for (const { e, b } of lines) {
    const c = covering(e, b);
    if (c) add("covered", e, `by ${name(c)}`);
    if (b.left < -1 || b.right > W + 1) { if (!e.closest("[data-scroll]") && ![...parents(e)].some((p) => /auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX) && p !== document.body && p !== document.documentElement)) add("over the edge", e, `${Math.round(Math.max(-b.left, b.right - W))} px`); }
  }
  function* parents(e) { for (let p = e.parentElement; p; p = p.parentElement) yield p; }
  // Two different texts in one place.
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const a = lines[i], c = lines[j];
    if (kin(a.e, c.e)) continue;
    const w = Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left), h = Math.min(a.ink.bottom, c.ink.bottom) - Math.max(a.ink.top, c.ink.top);
    if (w > 6 && h > 2 && h > Math.min(a.ink.bottom - a.ink.top, c.ink.bottom - c.ink.top) * 0.25) {
      const x = Math.max(a.b.left, c.b.left) + w / 2, y = Math.max(a.b.top, c.b.top) + h / 2, top = document.elementFromPoint(x, y);
      const bg = (e) => { for (let n = e; n && n !== document.body; n = n.parentElement) if (!["rgba(0, 0, 0, 0)", "transparent"].includes(getComputedStyle(n).backgroundColor)) return n; return null; };
      if (!(top && bg(top) && !(bg(top).contains(a.e) && bg(top).contains(c.e)))) add("text on text", a.e, `with "${say(c.e)}"`);
    }
  }
  // Text that is cut off, and lettering in drawings that nobody can read.
  for (const e of root.querySelectorAll("button, a, h1, h2, h3, p, li, td, th, label, figcaption, summary, select, dd, dt")) {
    if (!seen(e) || meant(e) || !e.innerText?.trim()) continue;
    const b = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (b.bottom < 0 || b.top > H || b.width < 2) continue;
    if (/hidden|clip/.test(s.overflowX + s.overflowY) && (e.scrollWidth > e.clientWidth + 2 || e.scrollHeight > e.clientHeight + 4) && s.position !== "absolute") add("cut off", e);
  }
  for (const t of root.querySelectorAll("svg text")) if (seen(t) && !meant(t)) { const b = t.getBoundingClientRect(); if (b.bottom > 0 && b.top < H && b.height > 0 && b.height < 11) add("tiny in a drawing", t, `${Math.round(b.height)} px high`); }
  // Controls that lie on each other.
  const controls = [...root.querySelectorAll("button, a[href], input, select, summary, [role=button]")].filter((e) => seen(e) && !meant(e) && solid(e) > 0.9).map((e) => ({ e, b: e.getBoundingClientRect() })).filter(({ b }) => b.width > 8 && b.bottom > 0 && b.top < H);
  for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
    const a = controls[i], c = controls[j];
    if (kin(a.e, c.e)) continue;
    const w = Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left), h = Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top);
    if (w > 4 && h > 4) add("control on control", a.e, `with "${say(c.e)}"`);
  }
  // What can be pressed can be reached: a target that stays with the screen, or lies beside it, can't be scrolled into view.
  const shown = (b) => (Math.max(0, Math.min(b.right, W) - Math.max(b.left, 0)) * Math.max(0, Math.min(b.bottom, H) - Math.max(b.top, 0))) / (b.width * b.height);
  const pressable = [...root.querySelectorAll("button, a[href], input, select, summary, [role=button], [role=slider]")].filter((e) => seen(e) && !meant(e) && !forEars(e) && !e.disabled && solid(e) > 0.5).map((e) => ({ e, b: e.getBoundingClientRect() })).filter(({ b }) => b.width > 8 && b.height > 8);
  for (const { e, b } of pressable) {
    if (shown(b) >= 0.6 || [...parents(e)].some((p) => p !== document.body && p !== document.documentElement && /auto|scroll/.test(getComputedStyle(p).overflowX + getComputedStyle(p).overflowY))) continue;
    const beside = b.right > W + 1 || b.left < -1, stays_ = stays(e);
    if (!beside && !stays_) continue; // further down or up the page
    if (beside && !stays_ && (b.bottom < 0 || b.top > H)) continue; // its turn comes when the page is there
    // One of a row whose neighbour is on the screen, such as the next slide, is reached by moving the row. A skip link waits above for the keyboard.
    const row = [...parents(e)].find((p) => p !== document.body && p !== document.documentElement && getComputedStyle(p).overflowX !== "visible");
    if (pressable.some((o) => o.e !== e && row?.contains(o.e) && o.e.nodeName === e.nodeName && shown(o.b) >= 0.6) || (e.nodeName === "A" && b.bottom <= 0 && /#/.test(e.getAttribute("href")))) continue;
    add("out of reach", e, `${Math.round(shown(b) * 100)}% of it on the screen`);
  }
  // Nothing to look at. A canvas or a picture that fills the place counts as something.
  const media = [...document.querySelectorAll("canvas, img, video, svg")].some((m) => { const b = m.getBoundingClientRect(); return seen(m) && Math.min(b.bottom, H) - Math.max(b.top, 0) > H * 0.15 && b.width > W * 0.15; });
  if (!over && !media && lines.reduce((n, l) => n + (l.b.bottom > 0 && l.b.top < H ? l.b.width * l.b.height : 0), 0) < W * H * 0.012) out.push({ kind: "empty screen", what: `at ${Math.round(scrollY)} px`, more: "" });
  return out;
}

// Runs in the page: a picture that is meant to stay while one scrolls stands here now.
function staged() {
  for (const e of document.querySelectorAll("body *")) {
    if (!/fixed|sticky/.test(getComputedStyle(e).position) || e.closest("[data-craft=ok]") || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const b = e.getBoundingClientRect(), w = Math.min(b.right, innerWidth) - Math.max(b.left, 0), h = Math.min(b.bottom, innerHeight) - Math.max(b.top, 0);
    if (w > 0 && h > 0 && w * h > innerWidth * innerHeight * 0.4) return true;
  }
  return false;
}
/**
 * Stretches of at least `least` px on which a stage shows the same picture.
 * @param {{ at: number, staged: boolean, cells: object[] }[]} steps the way down the page
 */
export function standsStill(steps, least) {
  const out = [];
  for (let i = 0; i < steps.length; ) {
    let j = i;
    while (steps[i].staged && j + 1 < steps.length && steps[j + 1].staged && differs(steps[i].cells, steps[j + 1].cells) < 1) j++;
    if (steps[j].at - steps[i].at >= least) out.push({ from: steps[i].at, to: steps[j].at });
    i = Math.max(j, i + 1);
  }
  return out;
}

// Runs in the page. Without a number: the links and buttons that name what stands in a field, by its words or as "this email". With one: presses it.
function promises(n) {
  const seen = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 2;
  const label = (e) => (e.labels?.[0]?.innerText || e.getAttribute("aria-label") || e.name || "").split("\n")[0].replace(/[^\p{L}\p{N} ]/gu, "").trim().toLowerCase();
  const fields = [...document.querySelectorAll("input, textarea")].filter((e) => seen(e) && ["email", "tel", "text", "url", "search", "textarea"].includes(e.type)).map((e) => ({ label: label(e), type: e.type, value: e.value.trim() }));
  const out = [];
  for (const e of document.querySelectorAll("a[href], button")) {
    const says = e.innerText?.replace(/\s+/g, " ").trim().toLowerCase() ?? "";
    if (!seen(e) || !says || /\b(not|don.t|another|other|different|change|clear|delete|remove|forget)\b/.test(says)) continue;
    const f = fields.find((x) => x.value.length > 2 && (says.includes(x.value.toLowerCase()) || (x.label && ` ${says} `.includes(` this ${x.label} `))));
    if (f) out.push({ e, says, ...f });
  }
  if (n === null) return { fields, links: out.map(({ e: _, ...x }) => x) };
  out[n]?.e.click();
}
/** What was typed and is gone after following a link that names it. The new view asks for the same thing, and its field is empty. */
export const lost = (link, fields) => {
  const same = fields.filter((f) => f.label === link.label || (f.type === link.type && ["email", "tel", "url"].includes(f.type)));
  return same.length > 0 && same.every((f) => !f.value);
};

// Runs in the page: scrolls there and waits until nothing moves any more, for 0.8 s at most. A scene that follows the scroll
// arrives later on a busy machine, and a fault would be seen on one run and missed on the next.
function goTo(top) {
  const state = () => { let s = ""; for (const e of document.querySelectorAll("body *")) { const b = e.getBoundingClientRect(); if (b.bottom > 0 && b.top < innerHeight && b.width) s += `${Math.round(b.left)},${Math.round(b.top)},${getComputedStyle(e).opacity};`; } return s; };
  const until = performance.now() + 800;
  scrollTo({ top, behavior: "instant" });
  return new Promise((ok) => {
    let last = null, same = 0;
    const again = () => { const now = state(); same = now === last ? same + 1 : 0; last = now; same >= 2 || performance.now() > until ? ok(null) : setTimeout(again, 70); };
    setTimeout(again, 70);
  });
}

export function group(found) {
  const by = new Map();
  for (const f of found) {
    const key = `${f.size}|${f.state}|${f.kind}|${f.kind === "empty screen" ? "" : f.what}|${f.more}`;
    const g = by.get(key);
    if (g) { g.to = f.at; g.times++; } else by.set(key, { ...f, from: f.at, to: f.at, times: 1 });
  }
  // One step can be a thing passing by; an empty screen matters from half a screen on.
  return [...by.values()].filter((g) => g.kind !== "empty screen" || g.to - g.from >= g.height / 2);
}

const steps = (state) => state.split(/\s+>\s+/).filter(Boolean);

/** `style` is added to the page before it is walked: check-access.mjs spaces its text out with it, and leaves the films out. */
export async function check({ dir, paths = ["/"], sizes = SIZES, states = [""], step, out, style, films = true }) {
  for (const path of paths) known(dir, path);
  const { chromium } = loadPlaywright();
  const site = await serve(dir), browser = await chromium.launch(), found = [], onIt = reached(paths), ours = await browser.newPage();
  const filmed = sizes.some((s) => FILMED.includes(s)) ? FILMED : sizes;
  try {
    const walk = async (size) => {
      const [width, height] = size.split("x").map(Number);
      const seen = new Set(), worked = new Set();
      for (const path of paths) for (const state of states) {
        // On further pages a state is looked at in two sizes: in all five it was seen where it was found first.
        if (onIt.knownNot(state, path, size) || (state && worked.has(state) && !filmed.includes(size))) continue;
        const page = await browser.newPage({ viewport: { width, height } }), pictured = films && !state && filmed.includes(size);
        await page.addInitScript(pictured ? drawsSmall : drawsNothing);
        await page.route((u) => u.origin !== site.origin && u.protocol.startsWith("http"), (r) => r.abort());
        await page.goto(site.origin + path, { waitUntil: "load" });
        await rest(page, { quiet: 500, most: 1500 });
        if (style) await page.addStyleTag({ content: style });
        const keep = async (at, list, after) => {
          for (const f of list) {
            const first = !found.some((g) => g.size === size && g.state === after && g.path === path && g.kind === f.kind && g.what === f.what);
            found.push({ path, size, height, state: after, at, ...f });
            if (out && first && f.kind !== "empty screen") {
              mkdirSync(out, { recursive: true });
              // The picture of a fault shows the scene too: a small scroll makes the page draw it.
              if (!pictured && (await page.locator("canvas").count())) { await page.evaluate(() => { globalThis.drawing = true; const y = scrollY; scrollTo(0, y + 1); scrollTo(0, y); }); await page.waitForTimeout(600); }
              await page.screenshot({ path: join(out, `${size}-${at}-${f.kind.replace(/ /g, "-")}.png`) });
              await page.evaluate(() => { globalThis.drawing = false; });
            }
          }
        };
        const reach = async (after) => {
          const list = (await page.evaluate(faults)).filter((f) => f.kind === "out of reach");
          await keep(await page.evaluate(() => Math.round(scrollY)), list, after);
          return list.length > 0;
        };
        const taken = [];
        let blocked = false, absent = false;
        for (const s of steps(state)) {
          if (!(await take(page, s, onIt.timeout, onIt.several))) {
            // The page shows it and nobody can press it: that is the fault, not a wrong step.
            blocked = await reach([...taken, s].join(" > "));
            if (!blocked) { absent = true; onIt.no(state, path, size, s); }
            break;
          }
          taken.push(s);
          // Each step on the way: is the next thing to press within reach, where the page is now?
          await reach(taken.join(" > "));
        }
        if (!absent) { onIt.yes(state); worked.add(state); }
        if (blocked || absent) { await page.close(); continue; }
        // What was typed goes along: at one size, and the page is opened again for each link that names it.
        if (/(^|> *)type:/.test(state) && size === sizes[0]) for (let n = 0, links = (await page.evaluate(promises, null)).links; n < links.length; n++) {
          const again = await browser.newPage({ viewport: { width, height } });
          await again.route((u) => u.origin !== site.origin && u.protocol.startsWith("http"), (r) => r.abort());
          await again.goto(site.origin + path, { waitUntil: "load" });
          await again.waitForTimeout(700);
          for (const s of steps(state)) await take(again, s);
          await again.evaluate(promises, n).catch(() => {});
          await again.waitForTimeout(1200);
          if (lost(links[n], (await again.evaluate(promises, null)).fields)) await keep(0, [{ kind: "typed in vain", what: links[n].says, more: `what was typed as "${links[n].label || links[n].type}" doesn't come along` }], state);
          await again.close();
        }
        await page.addStyleTag({ content: "*{pointer-events:auto!important}" }); // or what takes no clicks can't be seen lying on something
        if (!state) await onIt.without(page, states, path, size);
        // The same to the last element, colour and place as one that was walked already, such as a state that leads to the same page from everywhere.
        const like = await page.evaluate(likeness, true);
        if (seen.has(like)) { await page.close(); continue; }
        seen.add(like);
        const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
        const by = step ?? Math.max(60, Math.round(height / 4)), film = [], shot = async () => `data:image/jpeg;base64,${(await page.screenshot({ type: "jpeg", quality: 80 })).toString("base64")}`, still = pictured && end > height;
        for (let y = 0; ; y += by) {
          const at = Math.min(y, end);
          await page.evaluate(goTo, at);
          await keep(at, await page.evaluate(faults), state);
          if (still) film.push({ at, staged: await page.evaluate(staged), src: await shot() });
          if (at >= end) break;
        }
        if (film.some((f) => f.staged)) {
          const cells = await ours.evaluate(grids, film.map((f) => f.src));
          for (const s of standsStill(film.map((f, i) => ({ ...f, cells: cells[i] })), height * 0.7)) {
            // The steps are a quarter of a screen: look between them for where it really begins and ends.
            const { from, to } = s, as = cells[film.findIndex((f) => f.at === from)], same = async (y) => { await page.evaluate(goTo, y); return differs(as, (await ours.evaluate(grids, [await shot()]))[0]) < 1; };
            for (const k of [0.25, 0.5, 0.75]) { const y = Math.round(from - by * k); if (y < 0 || !(await same(y))) break; s.from = y; }
            for (const k of [0.25, 0.5, 0.75]) { const y = Math.round(to + by * k); if (y > end || !(await same(y))) break; s.to = y; }
            if (s.to - s.from <= height) continue;
            found.push({ path, size, height, state, at: s.from, kind: "stands still", what: `${s.to - s.from} px of scrolling`, more: `change nothing in the picture (${((s.to - s.from) / height).toFixed(1)} screens)` });
            if (out) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, `${size}-${s.from}-stands-still.jpg`), Buffer.from(film.find((f) => f.at === from).src.split(",")[1], "base64")); }
          }
        }
        await page.close();
      }
    };
    // Two sizes at a time: with more, a scene falls behind the scroll and its faults are missed.
    const todo = [...sizes];
    await Promise.all([0, 1].map(async () => { while (todo.length) await walk(todo.shift()); }));
  } finally {
    await browser.close();
    site.close();
  }
  return [...group(found), ...onIt.skipped().map((s) => ({ kind: "skipped", advice: true, state: s.state, what: s.step, more: s.where.join(", ") }))];
}

export function parseArgs(argv) {
  const o = { dir: "dist", paths: [], states: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === "--json" || a === "--help") o[a.slice(2)] = true;
    else if (!/^--(path|do|sizes|step|dir|out)$/.test(a)) throw new Error(`Unknown argument: ${a}. See --help.`);
    else if (v === undefined) throw new Error(`${a} needs a value`);
    else if (a === "--path") o.paths.push(argv[++i]);
    else if (a === "--do") o.states.push(argv[++i]);
    else if (a === "--sizes") o.sizes = argv[++i].split(",");
    else if (a === "--step") o.step = Number(argv[++i]);
    else o[a.slice(2)] = argv[++i];
  }
  if (o.sizes?.some((s) => !/^\d{3,4}x\d{3,4}$/.test(s))) throw new Error("--sizes must be like 390x844,1280x800");
  if (o.step !== undefined && !(o.step > 0)) throw new Error("--step must be a positive number");
  return { ...o, paths: o.paths.length ? o.paths : ["/"], states: ["", ...o.states] };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) return console.log(HELP);
  const all = await check(o), skipped = all.filter((f) => f.advice), r = all.filter((f) => !f.advice).sort((a, b) => a.size.localeCompare(b.size) || a.from - b.from);
  if (o.json) console.log(JSON.stringify([...r, ...skipped], null, 1));
  else {
    for (const f of r) console.log(`${f.path} ${f.size}${f.state ? ` after ${f.state}` : ""}, ${f.from}${f.to > f.from ? `–${f.to}` : ""} px: ${f.kind}: "${f.what}" ${f.more}`);
    for (const s of skipped) console.log(`Skipped, "${s.what}" isn't there: ${s.state} on ${s.more}`);
    console.log(r.length ? `${r.length} ${r.length === 1 ? "fault" : "faults"}` : "No finishing faults found");
  }
  if (r.length) process.exit(1);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
