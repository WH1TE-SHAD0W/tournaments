// What the checks that look at a built page share: Playwright, a small server for the built folder, comparing two pictures, and
// saying which element is meant without its text, because a clock or a score changes that by itself.
// Used by check-craft.mjs, check-return.mjs, check-access.mjs and check-media.mjs. shoot.mjs stays on its own, because a critic gets it as a single file.
import { execSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, resolve, sep } from "node:path";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".mp4": "video/mp4", ".webm": "video/webm", ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain", ".xml": "text/xml" };

/** Playwright from the project or the machine, or null when there is none. */
export function findPlaywright() {
  const from = [import.meta.url];
  try {
    from.push(join(execSync("npm root -g", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(), "x.js"));
  } catch {
    // no global folder
  }
  for (const base of from) for (const name of ["playwright", "@playwright/test"]) {
    try {
      return createRequire(base)(name);
    } catch {
      // the next place
    }
  }
  return null;
}

export function loadPlaywright() {
  const found = findPlaywright();
  if (!found) throw new Error("Playwright is not installed on this machine. In a Claude cloud session it is; elsewhere: npm install -g playwright && npx playwright install chromium");
  return found;
}

/** The file an address means in a built folder, or null. An address without a file is the app's own route: the nearest index.html. */
export function fileOf(root, address) {
  let path;
  try {
    path = decodeURIComponent(address.split(/[?#]/)[0]);
  } catch {
    return null;
  }
  const inside = resolve(root), file = resolve(inside, `.${path}`);
  if (file !== inside && !file.startsWith(inside + sep)) return null;
  if (existsSync(file) && statSync(file).isFile()) return file;
  if (extname(file)) return null;
  for (const f of [join(file, "index.html"), join(inside, "index.html")]) if (existsSync(f)) return f;
  return null;
}

/** Serves a built folder on a free port. Films are sent in the parts the browser asks for. `sent` hears of each answer: address and bytes. `headers` go with every one. */
export function serve(root, sent = () => {}, headers = {}) {
  const server = createServer((req, res) => {
    const file = fileOf(root, req.url ?? "/");
    if (!file) return res.writeHead(404).end();
    const all = readFileSync(file), type = { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "accept-ranges": "bytes", ...headers };
    const part = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
    if (!part) sent(req.url ?? "/", all.length);
    if (!part) return res.writeHead(200, { ...type, "content-length": all.length }).end(all);
    const from = Number(part[1]), to = part[2] ? Math.min(Number(part[2]), all.length - 1) : all.length - 1;
    sent(req.url ?? "/", to - from + 1);
    res.writeHead(206, { ...type, "content-range": `bytes ${from}-${to}/${all.length}`, "content-length": to - from + 1 }).end(all.subarray(from, to + 1));
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

export const known = (root, path) => {
  if (!existsSync(resolve(root))) throw new Error(`There is no folder ${resolve(root)}. Build the site first.`);
  if (!fileOf(root, path)) throw new Error(`No page ${path} in ${resolve(root)}. Build the site first.`);
};

/** Waits until nothing on the screen has moved, come or gone for `quiet` ms, for `most` ms at most: a page that always moves is looked at anyway. */
export const rest = (page, { quiet = 300, most = 900 } = {}) => page.evaluate(([calm, end]) => new Promise((ok) => {
  const look = () => { let s = `${scrollY}|`; for (const e of document.querySelectorAll("body *")) { const b = e.getBoundingClientRect(); if (b.bottom > 0 && b.top < innerHeight && b.width) s += `${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.width)},${getComputedStyle(e).opacity};`; } return s; };
  const start = performance.now();
  let was = look(), since = start;
  const again = () => { const now = performance.now(), s = look(); if (s !== was) { was = s; since = now; } now - since >= calm || now - start >= end ? ok(null) : setTimeout(again, 50); };
  setTimeout(again, 50);
}), [quiet, most]).catch(() => page.waitForTimeout(most)); // the page has just gone to another address

/**
 * One step of a `--do` state: wait:<ms>, type:<selector>=<text>, or a selector whose first visible match is clicked.
 * False when it can't be done. It gives the page time to answer. With `several` addresses, what isn't on this one at all isn't waited for.
 */
export async function step(page, s, timeout = 20000, several = false) {
  const wait = /^wait:(\d+)$/.exec(s);
  if (wait) return page.waitForTimeout(Number(wait[1])).then(() => true);
  const type = /^type:(.+)=([^=]*)$/.exec(s), first = (css) => page.locator(css).locator("visible=true").first();
  if (several && !(await page.locator(type ? type[1] : s).count())) return false;
  const done = await (type ? first(type[1]).fill(type[2], { timeout }) : first(s).click({ timeout })).then(() => true, () => false);
  if (done) await rest(page);
  return done;
}

/**
 * Where a state could be reached and where not. An app has states that exist on some of its addresses only: there they are skipped and named.
 * It is an error when there is one address, or when a state works on none.
 */
export function reached(paths) {
  const works = new Set(), not = new Map();
  return {
    timeout: paths.length > 1 ? 8000 : 20000, // 2.5 s were too short for a page that draws in 3D without a graphics card
    several: paths.length > 1,
    /** With several addresses: which states can't begin on this page, so that nobody opens it again for them. */
    async without(page, states, path, size) {
      if (paths.length > 1) for (const state of states) { const [first] = state.split(/\s+>\s+/), css = /^type:(.+)=/.exec(first)?.[1] ?? first; if (state && !/^wait:/.test(first) && !(await page.locator(css).count())) this.no(state, path, size, first); }
    },
    yes: (state) => { works.add(state); },
    no: (state, path, size, step) => {
      if (paths.length === 1) throw new Error(`"${step}" can't be clicked on ${path} at ${size}${state === step ? "" : ` (in "${state}")`}`);
      not.set(`${state}|${path}|${size}`, { state, path, size, step });
    },
    knownNot: (state, path, size) => not.has(`${state}|${path}|${size}`),
    /** What was skipped: the state, the step that isn't there, and where. */
    skipped: () => {
      const by = new Map();
      for (const { state, path, size, step } of not.values()) {
        if (!works.has(state)) throw new Error(`"${step}" can't be clicked on any of ${paths.join(", ")}${state === step ? "" : ` (in "${state}")`}`);
        const s = by.get(state) ?? { state, step, where: [] };
        s.where.push(`${path} ${size}`);
        by.set(state, s);
      }
      return [...by.values()];
    },
  };
}

/* ---------- run in a page ---------- */
/** For checks that read texts and boxes and need no picture: give it to a page with `addInitScript(drawsNothing)`. Without a graphics card a 3D scene takes seconds for each picture. `drawing = true` draws again. */
export function drawsNothing() {
  for (const C of [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext]) for (const k of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements"]) {
    const real = C?.prototype[k];
    if (real) C.prototype[k] = function (...a) { if (globalThis.drawing) return real.apply(this, a); };
  }
}
/** For checks that compare pictures of 160 pixels: a scene draws itself small, as it does for any screen that says it has few pixels. */
export function drawsSmall() { Object.defineProperty(globalThis, "devicePixelRatio", { get: () => 0.2 }); }
/** Where an element stands: the way to it from the nearest id. A text can change by itself, its place stays. Give it to a page with `addInitScript(knowsPlaces)`. */
export function placeOf(e) {
  const way = [];
  for (let n = e; n && n !== document.body && n.parentElement; n = n.parentElement) {
    if (n.id) { way.unshift(`#${n.id}`); break; }
    way.unshift(`${n.nodeName}:${[...n.parentElement.children].filter((x) => x.nodeName === n.nodeName).indexOf(n)}`);
  }
  return way.join(">");
}
export const knowsPlaces = `globalThis.placeOf = ${placeOf}`;
/** Runs in a page of our own: pictures as grids of 8 by 8 pixels, 160 pixels wide. */
export async function grids(pictures) {
  const all = [];
  for (const src of pictures) {
    const i = new Image();
    i.src = src;
    await i.decode();
    const c = document.createElement("canvas"), w = (c.width = 160), h = (c.height = Math.floor((i.height * 160) / i.width / 8) * 8), g = c.getContext("2d");
    g.drawImage(i, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, cells = [];
    for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) {
      const s = [0, 0, 0];
      let light = 0, square = 0;
      for (let k = 0; k < 64; k++) { const p = ((y + (k >> 3)) * w + x + (k & 7)) * 4, l = 0.3 * d[p] + 0.59 * d[p + 1] + 0.11 * d[p + 2]; s[0] += d[p]; s[1] += d[p + 1]; s[2] += d[p + 2]; light += l; square += l * l; }
      cells.push({ r: s[0] / 64, g: s[1] / 64, b: s[2] / 64, detail: Math.sqrt(Math.max(0, square / 64 - (light / 64) ** 2)) });
    }
    all.push(cells);
  }
  return all;
}
/** How much of two pictures differs, in percent of the screen. */
export const differs = (a, b) => Math.round((a.filter((c, i) => Math.hypot(c.r - b[i].r, c.g - b[i].g, c.b - b[i].b) > 24 || Math.abs(c.detail - b[i].detail) > 14).length / a.length) * 100);
/** Everything that can be seen or pressed on a page, as one number: the elements with their attributes and words, their colours, sizes and places. `bare` leaves the attributes out: a link's address can't be seen. */
export function likeness(bare = false) {
  let a = 5381, b = 52711;
  const add = (t) => { for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = (a * 33) ^ c; b = (b * 31) ^ c; } };
  for (const e of document.querySelectorAll("*")) {
    const r = e.getBoundingClientRect(), c = getComputedStyle(e);
    add(e.nodeName);
    if (!bare) for (const { name, value } of e.attributes) if (name !== "data-access-n") add(`${name}=${value}`);
    for (const n of e.childNodes) if (n.nodeType === 3) add(n.data);
    add([r.left, r.top, r.width, r.height].map(Math.round).join() + c.color + c.backgroundColor + c.opacity + c.visibility + c.display + c.position + c.fontSize + c.outline + e.matches(":modal"));
  }
  return `${a >>> 0}.${b >>> 0}`;
}
