#!/usr/bin/env node
// Can people use a page who can't see it, can't use a mouse, or need it larger? Four looks at a built page:
//   axe     the rules of axe-core for WCAG 2.0 to 2.2, A and AA, at two sizes, with and without movement, light and dark, in every
//           state it is told to click to. Its best practices are advice.
//   keys    walks through the page with Tab and back: what can be clicked can be reached and used, the focus is seen and not
//           covered, nothing holds it, the order follows the page, Escape closes what opens.
//   zoom    200 % and wide text spacing (WCAG 1.4.4, 1.4.12): nothing is cut off, covered or sideways.
//   reader  writes down what a screen reader is given, in order, and what is announced on the way, for somebody to read as a blind
//           visitor would. Large pictures without a text are named.
// A link is known by its address and everything else by its place, not by its text: a clock or a score changes that by itself. What the
// page itself has taken away or replaced during the walk isn't called unreachable.
//
// What it can't replace: a real screen reader, and real people who depend on one. "No faults" means that nothing a machine can see is
// wrong. Whether a text says what the picture says, whether the order makes sense, whether an announcement comes at the right moment
// and whether the page is any good to a blind visitor, somebody has to judge: first from the reader's text, then with people.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { known, knowsPlaces, likeness, loadPlaywright, reached, rest, serve, step } from "./built-site.mjs";
import { check as craft } from "./check-craft.mjs";

const HELP = `Usage: node factory/scripts/check-access.mjs [options]

  --dir <folder>     the built site (default dist)
  --path </page/>    a page, with ?query if needed; can be repeated (default /)
  --do "<steps>"     also look at the page after these steps; can be repeated, once per state. Steps are joined with " > ": the first
                     visible match of a selector is clicked, wait:<ms> lets time pass, type:<selector>=<text> fills a field in. The same as for
                     check-craft.mjs
  --sizes <list>     default 390x844,1280x800
  --only <list>      some of axe,keys,zoom,reader (default all)
  --out <folder>     writes reader-<size>.txt, what a screen reader is given, one for each state
  --json             faults, advice and the numbers as JSON

A state that isn't there on one of several pages is skipped there and named; one that works on none is an error.

The first page gets everything. Further pages get axe at each size, Tab at the first size, and the reader's text; a state gets that on the
first page that has it, and axe at the first size on the others: enough for what differs between pages of one app. What is the same to the
last element, colour and place as something looked at before isn't looked at again. For another page in full, run it alone.

Exit code 1 when there is a fault. Advice is printed and doesn't fail. axe-core comes from this project's packages, from the machine, or
from the folder in AXE.`;
const LOOKS = ["axe", "keys", "zoom", "reader"];
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
const SPACING = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}";
const USED = "a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex], [contenteditable=true], audio[controls], video[controls]";
const MOST_STOPS = 150, MOST_USES = 14;

/** The program of axe-core, or null. */
export function findAxe() {
  const from = [import.meta.url];
  try {
    from.push(join(execSync("npm root -g", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(), "x.js"));
  } catch {
    // no global folder
  }
  if (process.env.AXE) return existsSync(join(process.env.AXE, "axe.min.js")) ? join(process.env.AXE, "axe.min.js") : null;
  for (const base of from) {
    try {
      return createRequire(base).resolve("axe-core/axe.min.js");
    } catch {
      // the next place
    }
  }
  return null;
}

/* ---------- run in the page ---------- */
/** Everything that can be clicked, and whether the keyboard should get to it. The number stays on the element, so that it can be found again. */
function clickable([used, keep = false]) {
  const name = (e) => (e.getAttribute("aria-label") || e.innerText || e.value || e.title || e.id || e.tagName).replace(/\s+/g, " ").trim().slice(0, 50);
  const seen = (e) => { const b = e.getBoundingClientRect(); return b.width > 2 && b.height > 2 && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest("[inert]"); };
  const over = [...document.querySelectorAll("dialog:modal, [aria-modal=true]")].filter(seen).at(-1), root = over ?? document.body;
  const all = [], add = (e, native) => { if (!all.some((x) => x.e === e)) all.push({ e, native }); };
  for (const e of root.querySelectorAll(used)) if (seen(e) && !e.disabled && !e.closest("[aria-disabled=true]")) add(e, true);
  // A hand over something that isn't a control and doesn't stand in one or around one: a mouse can use it, a keyboard can't.
  for (const e of root.querySelectorAll("*")) if (getComputedStyle(e).cursor === "pointer" && seen(e) && !e.closest(used + ", label") && !e.querySelector(used) && getComputedStyle(e.parentElement).cursor !== "pointer") add(e, false);
  return all.map(({ e, native }, i) => {
    const was = e.getAttribute("data-access-n");
    if (!keep) e.setAttribute("data-access-n", String(i));
    const group = e.closest("[role=tablist], [role=radiogroup], [role=menu], [role=menubar], [role=listbox], [role=toolbar], [role=grid], [role=tree]") ?? (e.type === "radio" ? e.closest("fieldset, form, body") : null);
    return { n: i, was, same: ["A", "AREA"].includes(e.tagName) && !["", "#"].includes(e.getAttribute("href") ?? "") ? `A|${e.getAttribute("href")}` : `${e.tagName}|${placeOf(e)}`, name: name(e), native, tag: e.tagName, role: e.getAttribute("role") ?? "", tabindex: e.getAttribute("tabindex"), inGroup: Boolean(group && (e.tabIndex < 0 || e.type === "radio")), out: native && e.tabIndex < 0 && !group, hidden: Boolean(e.closest("[aria-hidden=true]")) };
  });
}
/** Where the focus is, whether it is seen there, and whether something lies on it. */
function focused() {
  const e = document.activeElement;
  if (!e || e === document.body || e === document.documentElement) return null;
  const b = e.getBoundingClientRect(), c = getComputedStyle(e), W = innerWidth, H = innerHeight;
  const points = [0.1, 0.5, 0.9].flatMap((x) => [0.2, 0.5, 0.8].map((y) => [b.left + b.width * x, b.top + b.height * y]));
  const free = points.filter(([x, y]) => { const t = x >= 0 && y >= 0 && x < W && y < H ? document.elementFromPoint(x, y) : null; return t && (t === e || e.contains(t) || t.contains(e) || t.closest("label")?.control === e); }).length;
  const kind = [e.tagName, e.getAttribute("role") ?? "", e.type ?? ""].join(" ").trim();
  let stays = false;
  for (let p = e; p && p.nodeType === 1; p = p.parentElement) if (/fixed|sticky/.test(getComputedStyle(p).position)) stays = true;
  return { n: e.getAttribute("data-access-n"), name: (e.getAttribute("aria-label") || e.innerText || e.value || e.title || e.id || e.tagName).replace(/\s+/g, " ").trim().slice(0, 50), kind, free, stays, top: Math.round(b.top + scrollY), left: Math.round(b.left), right: Math.round(b.right), box: { x: b.left, y: b.top, width: b.width, height: b.height }, outline: c.outlineStyle !== "none" && parseFloat(c.outlineWidth) > 0 && !/rgba\(.*, 0\)|transparent/.test(c.outlineColor), same: ["A", "AREA"].includes(e.tagName) && !["", "#"].includes(e.getAttribute("href") ?? "") ? `A|${e.getAttribute("href")}` : `${e.tagName}|${placeOf(e)}`, key: `${e.tagName}|${placeOf(e)}` };
}
/** The look of the focused element with the focus and without it: true when a style differs. */
function looksFocused() {
  const e = document.activeElement, look = () => [e, e.parentElement, e.parentElement?.parentElement, e.querySelector("*"), e.nextElementSibling, e.closest("label")].filter(Boolean).flatMap((x) => [null, "::before", "::after"].map((p) => { const c = getComputedStyle(x, p); return [c.outlineStyle, c.outlineWidth, c.outlineColor, c.boxShadow, c.backgroundColor, c.borderColor, c.borderWidth, c.color, c.textDecoration, c.transform, c.opacity, c.fill, c.stroke, c.filter, c.content].join(); })).join("|");
  const stop = document.createElement("style");
  stop.textContent = "*{transition:none!important}";
  document.head.append(stop);
  const on = look();
  e.blur();
  const off = look();
  e.focus({ preventScroll: true, focusVisible: true });
  stop.remove();
  return on !== off;
}
/** What the page is like, to see whether a key or a click did something. */
function condition() {
  const opened = [...document.querySelectorAll("dialog[open], [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [popover]")].filter((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getBoundingClientRect().height > 2).length;
  let states = "";
  for (const e of document.querySelectorAll("*")) { states += e.className?.baseVal ?? e.className; for (const a of ["aria-expanded", "aria-pressed", "aria-checked", "aria-selected", "aria-current", "aria-valuenow", "open", "hidden", "style"]) states += e.getAttribute(a) ?? ""; }
  return { opened, all: `${location.href}|${Math.round(scrollY / 20)}|${opened}|${document.body.innerText.length}|${states}|${[...document.querySelectorAll("input,select,textarea")].map((e) => `${e.value}${e.checked}`).join()}` };
}
/** Large pictures that tell something and have no name. */
function silent() {
  const out = [], W = innerWidth, H = innerHeight;
  for (const e of document.querySelectorAll("canvas, svg, img, video, [role=img]")) {
    const b = e.getBoundingClientRect(), seenW = Math.min(b.right, W) - Math.max(b.left, 0), seenH = Math.min(b.bottom, H) - Math.max(b.top, 0);
    if (seenW <= 0 || seenH <= 0 || seenW * seenH < W * H * 0.2 || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.parentElement?.closest("svg")) continue;
    const named = e.getAttribute("aria-label")?.trim() || e.getAttribute("aria-labelledby") || e.getAttribute("alt")?.trim() || e.querySelector?.(":scope > title")?.textContent.trim() || (e.nodeName === "CANVAS" && e.textContent.trim()) || e.closest("figure")?.querySelector("figcaption")?.textContent.trim() || e.parentElement?.closest("[role=img][aria-label]");
    if (named) continue;
    const put = e.closest("[aria-hidden=true]") || e.getAttribute("alt") === "" || /presentation|none/.test(e.getAttribute("role") ?? "");
    out.push({ what: `${e.nodeName.toLowerCase()}${e.id ? `#${e.id}` : e.getAttribute("class") ? `.${e.getAttribute("class").split(" ")[0]}` : ""}`, put: Boolean(put) });
  }
  return out;
}

/* ---------- what a screen reader is given ---------- */
const SKIP = new Set(["none", "generic", "InlineTextBox", "LineBreak", "RootWebArea", "paragraph", "StaticText", "ListMarker", "LayoutTableCell", "LayoutTableRow", "LayoutTable"]);
/** Whether a name has said a text already, as whole words: the "4" of "4 badly hurt" isn't said by "46 people were hurt". */
const says = (named, text) => new RegExp(`(?<![\\p{L}\\p{N}])${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(named);

/** The accessibility tree of the browser as lines, in reading order. */
export function spoken(nodes) {
  const by = new Map(nodes.map((n) => [n.nodeId, n])), out = [], root = nodes.find((n) => !n.parentId) ?? nodes[0];
  const prop = (n, k) => n.properties?.find((p) => p.name === k)?.value?.value;
  const walk = (n, named) => {
    if (!n) return;
    const role = n.role?.value ?? "", name = (n.name?.value ?? "").replace(/\s+/g, " ").trim();
    let inside = named;
    if (!n.ignored) {
      if (role === "StaticText" || (role === "paragraph" && name)) { if (name && !says(named, name)) out.push(name); }
      else if (!SKIP.has(role)) {
        const has = [["level", (v) => `level ${v}`], ["expanded", (v) => (v ? "open" : "closed")], ["checked", (v) => (v === "true" || v === true ? "checked" : v === "mixed" ? "partly checked" : "not checked")], ["pressed", (v) => (v === "true" || v === true ? "pressed" : "not pressed")], ["selected", (v) => (v ? "selected" : "")], ["disabled", (v) => (v ? "not available" : "")], ["required", (v) => (v ? "required" : "")], ["invalid", (v) => (v && v !== "false" ? "invalid" : "")], ["modal", (v) => (v ? "modal" : "")], ["live", (v) => (v && v !== "off" ? `announces changes (${v})` : "")]].map(([k, say]) => { const v = prop(n, k); return v === undefined ? "" : say(v); }).filter(Boolean);
        const value = n.value?.value !== undefined && String(n.value.value) !== "" ? `: ${n.value.value}` : "", more = n.description?.value ? ` (${n.description.value})` : "";
        out.push(`[${role}${has.length ? `, ${has.join(", ")}` : ""}] ${name || (["button", "link", "image", "textbox", "slider", "checkbox", "combobox", "Canvas", "dialog"].includes(role) ? "WITHOUT A NAME" : "")}${value}${more}`.trim());
        if (name) inside = `${named} ${name}`;
      }
    }
    for (const id of n.childIds ?? []) walk(by.get(id), inside);
  };
  walk(root, "");
  return out;
}

/* ---------- judging, without a browser ---------- */
/** One fault per rule and place, with every condition it was found under. Advice is one line per rule, with the places counted. */
export function once(list) {
  const by = new Map();
  for (const f of list) {
    const k = f.kind === "advice" ? f.rule : `${f.rule}|${f.what}`, g = by.get(k);
    if (!g) by.set(k, { ...f, when: [f.when], places: [f.what] });
    else {
      if (!g.when.includes(f.when)) g.when.push(f.when);
      if (!g.places.includes(f.what)) g.places.push(f.what);
    }
  }
  return [...by.values()].map(({ places, ...f }) => ({ ...f, what: places.length > 1 ? `${f.what} and ${places.length - 1} more` : f.what }));
}
/**
 * Faults of a walk with Tab. `all` is what can be clicked, `stops` where the focus stood, `back` the same with Shift+Tab, `ended` whether it left the page.
 * `left` is what can be clicked after the walk, for a page that changes by itself: what it has replaced is known by its address or place, what it took away is no fault.
 */
export function judgeWalk({ all, stops, back, ended, left = null }) {
  const out = [], bad = (rule, what, more = "") => out.push({ rule, what, more }), at = new Set(stops.map((s) => s.n)), places = new Set(stops.map((s) => s.same));
  const stays = new Set(left?.map((c) => c.same)), kept = new Set(left?.map((c) => String(c.was)));
  const changed = (c) => left !== null && !kept.has(String(c.n)) && (places.has(c.same) || !stays.has(c.same));
  for (const c of all) {
    if (at.has(String(c.n)) || c.inGroup || c.hidden || changed(c)) continue;
    if (!c.native) bad("only a mouse can use it", c.name);
    else if (c.out) { if (c.tabindex !== null && ["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(c.tag)) bad("the keyboard is kept away from it", c.name, `tabindex=${c.tabindex}`); }
    else if (ended) bad("Tab never gets there", c.name);
  }
  for (const c of all) if (Number(c.tabindex) > 0) bad("an order of its own", c.name, `tabindex=${c.tabindex}`);
  if (!ended && stops.length) {
    const last = stops.at(-1), missed = all.filter((c) => c.native && !c.out && !c.inGroup && !at.has(String(c.n)) && !changed(c));
    if (missed.length) bad("the focus is trapped", last.name, `${missed.length} further controls are never reached`);
  }
  for (const s of stops) {
    if (s.free === 0) bad("the focus is covered or off the screen", s.name);
    if (s.visible === false) bad("the focus can't be seen", s.name);
  }
  // A long way back up the page, in the same column: the order doesn't follow what is seen.
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1], b = stops[i];
    if (!a.stays && !b.stays && a.top - b.top > 400 && b.left < a.right && b.right > a.left) bad("the order jumps back up", b.name, `after "${a.name}", ${a.top - b.top} px`);
  }
  const reverse = new Set(back.map((s) => s.same)), again = new Set(back.map((s) => s.n).filter((n) => n !== null));
  if (ended && back.length) for (const s of stops) if (!reverse.has(s.same) && !again.has(s.n) && (left === null || kept.has(String(s.n)) || stays.has(s.same))) bad("Shift+Tab doesn't come back to it", s.name);
  return out;
}

/* ---------- the four looks ---------- */
const stepsOf = (state) => state.split(/\s+>\s+/).filter(Boolean);
export async function check({ dir, paths = ["/"], sizes = ["390x844", "1280x800"], states = [""], only = LOOKS, out }) {
  for (const p of paths) known(dir, p);
  const axe = only.includes("axe") ? findAxe() : null;
  if (only.includes("axe") && !axe) throw new Error("axe-core is not on this machine: npm ci in this project, npm install -g axe-core, or AXE=<its folder>");
  const { chromium } = loadPlaywright(), site = await serve(dir), browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const found = [], passed = new Set(), broken = new Set(), written = [], onIt = reached(paths);
  const add = (kind, f, when) => { found.push({ kind, more: "", ...f, when }); if (kind === "fault") broken.add(f.rule); };
  /** The page in a state, or null when this address doesn't have it. */
  const open = async (path, state, size, { reduce = false, dark = false } = {}) => {
    if (onIt.knownNot(state, path, size)) return null;
    const [width, height] = size.split("x").map(Number);
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: reduce ? "reduce" : "no-preference", colorScheme: dark ? "dark" : "light" });
    await context.route((u) => u.origin !== site.origin && u.protocol.startsWith("http"), (r) => r.abort());
    await context.addInitScript(knowsPlaces);
    // Everything that is announced, from the first moment on.
    await context.addInitScript((d) => {
      if (d) try { localStorage.setItem("theme", "dark"); } catch { /* no storage */ }
      globalThis.announced = [];
      new MutationObserver((l) => { for (const m of l) { const e = (m.target.nodeType === 1 ? m.target : m.target.parentElement)?.closest("[aria-live]:not([aria-live=off]), [role=status], [role=alert], [role=log], output"); const t = e?.textContent.replace(/\s+/g, " ").trim(); if (t && announced.at(-1) !== t) announced.push(t); } }).observe(document, { subtree: true, childList: true, characterData: true });
    }, dark);
    const page = await context.newPage();
    await page.goto(site.origin + path, { waitUntil: "load" });
    await page.evaluate(() => { announced.length = 0; }); // what stands there from the start is no announcement
    // Scenes bring their controls late: go on when the page has stopped growing for a while, after 8 seconds at most.
    const grown = () => page.evaluate((css) => `${document.querySelectorAll(css).length}|${document.body?.innerText.length}`, USED);
    for (let last = await grown(), since = Date.now(), end = since + 8000; Date.now() - since < 1000 && Date.now() < end; ) { await page.waitForTimeout(100); const now = await grown(); if (now !== last) { last = now; since = Date.now(); } }
    for (const s of stepsOf(state)) if (!(await step(page, s, onIt.timeout, onIt.several))) { onIt.no(state, path, size, s); await context.close(); return null; }
    onIt.yes(state);
    return page;
  };
  const when = (path, size, state, more = "") => [path === "/" && paths.length === 1 ? "" : path, size, more, state && `after ${state}`].filter(Boolean).join(", ");
  const scrollTo = async (page, share) => { await page.evaluate((k) => window.scrollTo({ top: (document.documentElement.scrollHeight - innerHeight) * k, behavior: "instant" }), share); await rest(page, { most: 1000 }); };
  const source = axe && readFileSync(axe, "utf8"), sure = new Set(), used = new Set(), seen = new Set(), owner = new Map(); // of a state: the first page that has it
  /** Has a page that is the same to the last element, colour and place been looked at before? What a state doesn't change isn't looked at again for it. */
  const again = async (page, how) => { const k = `${how}|${await page.evaluate(likeness)}`, had = seen.has(k); seen.add(k); return had; };

  const runAxe = async (page, path, state, size, { reduce, dark }) => {
    await page.evaluate(source);
    // A page that tells its story while one scrolls has its texts only at their place.
    for (const share of !reduce && !state ? [0, 0.33, 0.66, 1] : [0]) {
      if (share || !state) await scrollTo(page, share);
      if (await again(page, `axe ${size} ${dark}`)) continue;
      const r = await page.evaluate((tags) => axe.run(document, { runOnly: { type: "tag", values: [...tags, "best-practice"] }, resultTypes: ["violations"] }).then((x) => ({ passes: x.passes.filter((p) => p.tags.some((t) => tags.includes(t))).map((p) => p.id), violations: x.violations.map((v) => ({ id: v.id, help: v.help, wcag: v.tags.some((t) => tags.includes(t)), nodes: v.nodes.map((n) => ({ target: n.target.join(" "), html: n.html.slice(0, 120), why: (n.any[0] ?? n.all[0] ?? n.none[0])?.message ?? "" })) })) })), WCAG);
      // A target half under a bar that stays is small only where the page stands now: it counts when it is small in the middle of the screen too.
      for (const v of r.violations) if (v.id === "target-size") for (const n of [...v.nodes]) {
        const small = await page.evaluate(async (css) => {
          const e = document.querySelector(css), y = scrollY;
          if (!e) return true;
          e.scrollIntoView({ block: "center", behavior: "instant" });
          const x = await axe.run({ include: [css] }, { runOnly: ["target-size"], resultTypes: ["violations"] });
          scrollTo({ top: y, behavior: "instant" });
          return x.violations.length > 0;
        }, n.target).catch(() => true);
        if (!small) v.nodes.splice(v.nodes.indexOf(n), 1);
      }
      for (const id of r.passes) passed.add(id);
      for (const v of r.violations) for (const n of v.nodes) add(v.wcag ? "fault" : "advice", { rule: v.id, what: n.target, more: `${v.help}. ${n.why}` }, when(path, size, state, [dark && "dark", reduce && "reduced motion"].filter(Boolean).join(", ")));
    }
  };
  /** A walk with the keyboard through this page. `sure` holds what is known to show its focus, so that it isn't photographed for every state. */
  const runKeys = async (page, all, here) => {
    const from = await page.evaluate(() => scrollY), walk = async (key) => {
      const stops = [];
      let ended = false, was = await page.evaluate(() => scrollY);
      // A click before this walk has set where Tab goes on from: start at the very top.
      if (key === "Tab") await page.evaluate(() => { const e = document.createElement("span"); e.tabIndex = -1; document.body.prepend(e); e.focus({ preventScroll: true }); e.remove(); });
      // An open dialog keeps the focus: the walk starts on what has it, and that was reached.
      const held = key === "Tab" && (await page.evaluate(() => !!document.querySelector(":modal")?.contains(document.activeElement))) ? await page.evaluate(focused) : null;
      if (held) stops.push(held);
      for (let i = 0; i < Math.min(MOST_STOPS, all.length * 2 + 20); i++) {
        await page.keyboard.press(key);
        await page.waitForTimeout(40);
        const now = await page.evaluate(() => scrollY);
        if (Math.abs(now - was) > 40) await rest(page, { quiet: 150, most: 500 }); // the focus has moved the page: let its scene arrive
        was = now;
        let s = await page.evaluate(focused);
        for (let k = 0; k < 4 && s?.free === 0; k++) { await page.waitForTimeout(400); s = await page.evaluate(focused); }
        if (!s) { ended = true; break; }
        if (stops.filter((x) => x.key === s.key).length > (stops.at(-1)?.key === s.key ? 6 : 1)) break; // the same again and again; a film or a date has several stops inside it
        if (key === "Tab" && !stops.some((x) => x.key === s.key)) {
          s.visible = s.outline || sure.has(s.key) || (await page.evaluate(looksFocused));
          if (!s.visible && s.box.width > 0 && s.free) {
            // No style differs: do the pixels?
            const v = page.viewportSize(), x = Math.max(0, s.box.x - 8), y = Math.max(0, s.box.y - 8), clip = { x, y, width: Math.max(1, Math.min(v.width - x, s.box.width + 16)), height: Math.max(1, Math.min(v.height - y, s.box.height + 16)) };
            const on = await page.screenshot({ clip }), again = await page.screenshot({ clip });
            await page.evaluate(() => { globalThis.wasFocused = document.activeElement; document.activeElement.blur(); });
            const off = await page.screenshot({ clip });
            await page.evaluate(() => globalThis.wasFocused.focus({ preventScroll: true, focusVisible: true }));
            s.visible = !on.equals(off) || !on.equals(again);
          }
        }
        if (s.visible) sure.add(s.key);
        stops.push(s);
      }
      return { stops: stops.filter((s, i) => stops.findIndex((x) => x.key === s.key) === i), ended };
    };
    const there = await walk("Tab");
    let back = [];
    if (there.ended) back = (await walk("Shift+Tab")).stops;
    // Looked at again from the same place: what only waits further up the page hasn't gone.
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), from);
    await rest(page, { most: 700 });
    const faults = judgeWalk({ all, stops: there.stops, back, ended: there.ended, left: await page.evaluate(clickable, [USED, true]) });
    for (const f of faults) add("fault", f, here);
  };
  /** Using what can be pressed: a key does what a click does, and Escape closes what opened. Each thing once, in the first state that has it. */
  const runUses = async (all, path, state, size, here) => {
    const nameOf = (x) => `${x.same}|${x.name.replace(/\d+/g, "#")}`;
    for (const c of [...new Map(all.filter((x) => x.native && !x.out && !["INPUT", "SELECT", "TEXTAREA", "VIDEO", "AUDIO"].includes(x.tag) && !(x.tag === "A")).map((x) => [x.name, x])).values()].filter((x) => !used.has(nameOf(x))).slice(0, MOST_USES)) {
      used.add(nameOf(c));
      const go = async (how) => {
        const p = await open(path, state, size);
        if (!p) return null;
        // The page may have changed its order or its texts since: the same place, not the same number or name.
        const now = (await p.evaluate(clickable, [USED])).find((x) => x.same === c.same), e = p.locator(`[data-access-n="${now?.n}"]`), calm = await p.evaluate(condition);
        await p.waitForTimeout(400);
        const still = (await p.evaluate(condition)).all === calm.all, before = await p.evaluate(condition);
        if (!now || (await e.count()) !== 1) { await p.context().close(); return null; }
        if (how === "click") await e.click({ timeout: 3000 }).catch(() => {});
        else { await e.focus(); await p.keyboard.press(how); }
        await p.waitForTimeout(600);
        const after = await p.evaluate(condition).catch(() => ({ all: "left the page", opened: 0 }));
        return { page: p, still, did: after.all !== before.all, opened: after.opened > before.opened, before };
      };
      let tried = null;
      for (const how of ["Enter", "Space"]) {
        tried = await go(how);
        if (!tried || tried.did || !tried.still) break;
        await tried.page.context().close();
      }
      if (!tried) continue;
      if (tried.did && tried.opened) {
        await tried.page.keyboard.press("Escape");
        await tried.page.waitForTimeout(500);
        if ((await tried.page.evaluate(condition)).opened > tried.before.opened) add("fault", { rule: "Escape doesn't close it", what: c.name }, here);
      }
      if (!tried.did && tried.still) {
        const mouse = await go("click");
        if (mouse?.did) add("fault", { rule: "a click works, Enter and Space don't", what: c.name }, here);
        await mouse?.page.context().close();
      } else await tried.page.context().close();
    }
  };
  /** What a screen reader is given: what stands there first, and what comes while one scrolls. */
  const runReader = async (page, first, tree, path, state, size, here) => {
        const pictures = new Map();
    for (const share of [0, 0.25, 0.5, 0.75, 1]) { await scrollTo(page, share); for (const s of await page.evaluate(silent)) if (!pictures.has(s.what)) pictures.set(s.what, s); }
    const later = (await tree()).filter((l) => !first.includes(l)), said = await page.evaluate(() => announced), title = await page.title(), lang = await page.evaluate(() => document.documentElement.lang);
    for (const s of pictures.values()) add(s.put ? "advice" : "fault", { rule: s.put ? "a large picture is hidden from screen readers" : "a large picture has no text", what: s.what, more: s.put ? "right only if the texts beside it tell all that it shows: read the reader's text" : "" }, here);
    const text = [`What a screen reader is given on ${path}${state ? ` after ${state}` : ""}, ${size}`, `Title: ${title || "NONE"}. Language: ${lang || "NONE"}`, "", ...first, "", "Only there after scrolling through the page:", ...(later.length ? later : ["nothing"]), "", "Announced by itself, in this order:", ...(said.length ? said : ["nothing"])].join("\n");
    if (out) {
      mkdirSync(out, { recursive: true });
      const file = join(out, `reader-${size}${paths.length > 1 ? `-${paths.indexOf(path) + 1}` : ""}${state ? `-state-${states.indexOf(state)}` : ""}.txt`);
      writeFileSync(file, `${text}\n`);
      written.push(file);
    }
  };
  const runZoom = async (path, [size, style, rule, note], normal) => {
    for (const f of cut(await craft({ dir, paths: [path], sizes: [size], style, films: false }))) if (!(await normal()).has(key(f))) add("fault", { rule, what: f.what, more: `${f.kind} ${f.more}`.trim() }, when(path, size, "", note));
    const page = await open(path, "", size);
    if (style) await page.addStyleTag({ content: style });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 2 && (await page.evaluate(() => { window.scrollTo(99999, 0); return scrollX; })) > 2) add("fault", { rule, what: "the page", more: `${wide} px wider than the window` }, when(path, size, "", note));
    await page.context().close();
  };
  const cut = (l) => l.filter((f) => ["cut off", "over the edge", "text on text", "covered"].includes(f.kind)), key = (f) => `${f.kind}|${f.what}`;

  /** All that is to be seen of a page at one size and in one setting, state by state: each is opened once and used for every look. */
  const setting = async (path, size, how) => {
    const first = path === paths[0], plain = !how.dark && !how.reduce; // everything for the first page; what differs from page to page for the others
    const keys = plain && only.includes("keys") && (first || size === sizes[0]), reader = plain && only.includes("reader") && size === sizes[0];
    if (!axe && !keys && !reader) return;
    let page = null, at = null; // with a dark theme or without movement nothing is pressed but the steps: one state goes on where the last one ended
    for (const state of plain ? states : [...states].sort()) {
      const known = state && owner.has(state) && owner.get(state) !== path;
      if (known && size !== sizes[0]) continue;
      const goesOn = !plain && page && at && state.startsWith(`${at} > `);
      if (goesOn) {
        for (const s of stepsOf(state).slice(stepsOf(at).length)) if (!(await step(page, s, onIt.timeout, onIt.several))) { onIt.no(state, path, size, s); await page.context().close(); page = null; break; }
      } else {
        await page?.context().close();
        page = await open(path, state, size, how);
      }
      at = state;
      if (!page) continue;
      if (state && !owner.has(state)) owner.set(state, path);
      if (!state) await onIt.without(page, states, path, size);
      const here = when(path, size, state), from = await page.evaluate(() => scrollY), look = plain && !(await again(page, `plain ${size}`));
      if (look && reader && !known) {
        const wire = await page.context().newCDPSession(page), tree = async () => spoken((await wire.send("Accessibility.getFullAXTree")).nodes), words = await tree();
        if (axe && state) await runAxe(page, path, state, size, how);
        await runReader(page, words, tree, path, state, size, here);
        if (axe && !state) await runAxe(page, path, state, size, how);
      } else if (axe && (look || !plain)) await runAxe(page, path, state, size, how);
      if (!look || !keys || known) continue;
      await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), from);
      await rest(page, { most: 700 });
      const all = await page.evaluate(clickable, [USED]);
      await runKeys(page, all, here);
      if (first && size === sizes[0]) await runUses(all, path, state, size, here);
    }
    await page?.context().close();
  };

  try {
    const themes = [false];
    if (axe) {
      const look = (p) => p.evaluate(() => [document.documentElement, document.body, ...document.querySelectorAll("h1, main, header, button")].slice(0, 12).map((e) => { const c = getComputedStyle(e); return c.color + c.backgroundColor; }).join());
      const [day, night] = await Promise.all([open(paths[0], "", sizes[0]), open(paths[0], "", sizes[0], { dark: true })]);
      if ((await look(day)) !== (await look(night))) themes.push(true);
      await day.context().close();
      await night.context().close();
    }
    const jobs = paths.flatMap((path) => (path === paths[0] ? themes.flatMap((dark) => [false, true].map((reduce) => ({ dark, reduce }))) : [{ dark: false, reduce: false }]).flatMap((how) => (axe || (!how.dark && !how.reduce) ? sizes.map((size) => () => setting(path, size, how)) : [])));
    if (only.includes("zoom")) {
      // A window of 1280 px at 200 % shows a page of 640 px. What is cut off at the normal size too isn't the zoom's fault, and is looked up only when something is.
      let had = null;
      const normal = () => (had ??= craft({ dir, paths: [paths[0]], sizes: ["1280x800", "390x844"], films: false }).then((l) => new Set(cut(l).map(key))));
      for (const z of [["640x400", undefined, "lost at 200 %", "zoomed to 200 %"], ["390x844", SPACING, "lost with wide text spacing", "text spacing"], ["1280x800", SPACING, "lost with wide text spacing", "text spacing"]]) jobs.push(() => runZoom(paths[0], z, normal));
    }
    // Two pages at a time: with more, a scene falls behind.
    await Promise.all([0, 1].map(async () => { while (jobs.length) await jobs.shift()(); }));
  } finally {
    await browser.close();
    site.close();
  }
  const skipped = onIt.skipped();
  const faults = once(found.filter((f) => f.kind === "fault")), advice = once(found.filter((f) => f.kind === "advice"));
  // The share of rules that hold everywhere: axe's, and each of our own that was looked at.
  const own = [["keys", ["only a mouse can use it", "the keyboard is kept away from it", "Tab never gets there", "an order of its own", "the focus is trapped", "the focus is covered or off the screen", "the focus can't be seen", "the order jumps back up", "Shift+Tab doesn't come back to it", "Escape doesn't close it", "a click works, Enter and Space don't"]], ["zoom", ["lost at 200 %", "lost with wide text spacing"]], ["reader", ["a large picture has no text"]]].filter(([k]) => only.includes(k)).flatMap(([, r]) => r);
  const rules = new Set([...passed, ...own, ...broken]);
  return { faults, advice, percent: rules.size ? Math.floor(((rules.size - broken.size) / rules.size) * 100) : 100, rules: rules.size, broken: broken.size, written, skipped };
}

export function parseArgs(argv) {
  const o = { dir: "dist", paths: [], states: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === "--json" || a === "--help") o[a.slice(2)] = true;
    else if (!/^--(path|do|sizes|only|dir|out)$/.test(a)) throw new Error(`Unknown argument: ${a}. See --help.`);
    else if (v === undefined) throw new Error(`${a} needs a value`);
    else if (a === "--path") o.paths.push(argv[++i]);
    else if (a === "--do") o.states.push(argv[++i]);
    else if (a === "--sizes" || a === "--only") o[a.slice(2)] = argv[++i].split(",");
    else o[a.slice(2)] = argv[++i];
  }
  if (o.sizes?.some((s) => !/^\d{3,4}x\d{3,4}$/.test(s))) throw new Error("--sizes must be like 390x844,1280x800");
  if (o.only?.some((x) => !LOOKS.includes(x))) throw new Error(`--only takes ${LOOKS.join(", ")}`);
  return { ...o, paths: o.paths.length ? o.paths : ["/"], states: ["", ...o.states] };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) return console.log(HELP);
  const r = await check(o);
  if (o.json) console.log(JSON.stringify(r, null, 1));
  else {
    const line = (f) => `${f.rule}: ${f.what}${f.more ? `\n      ${f.more.replace(/\s+/g, " ").trim()}` : ""}\n      ${f.when.slice(0, 4).join("; ")}${f.when.length > 4 ? ` and ${f.when.length - 4} more` : ""}`;
    for (const f of r.faults) console.log(`  FAULT  ${line(f)}`);
    for (const f of r.advice) console.log(`  advice ${line(f)}`);
    for (const s of r.skipped) console.log(`  skipped, "${s.step}" isn't there: ${s.state} on ${s.where.join(", ")}`);
    for (const f of r.written) console.log(`  to read: ${f}`);
    console.log(`Accessibility ${r.percent}%: ${r.rules - r.broken} of ${r.rules} rules hold, ${r.faults.length} ${r.faults.length === 1 ? "fault" : "faults"}, ${r.advice.length} to look at. A machine can't say more: read the reader's text, and ask people.`);
  }
  if (r.faults.length) process.exit(1);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
