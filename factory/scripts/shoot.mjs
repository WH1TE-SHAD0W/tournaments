#!/usr/bin/env node
// Pictures and measurements of a built page, for `designer` and `reviewer` (ADR 0017): screenshots at
// every size and theme, filmstrips of motion, and what a visitor meets (words, overflow, text size, tap areas, errors).
// It serves a folder itself on a free port and stops the server at the end. Needs Playwright with a browser on the
// machine; it is not a dependency of the project.
import { createServer } from "node:http";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const HELP = `Usage: node factory/scripts/shoot.mjs --out <folder> [options]

  --dir <folder>      the built site (default dist)
  --path </page/>     the page (default /)
  --sizes 390,1280    widths in px (default 320,390,768,1280)
  --theme dark,light  sets localStorage "theme" before loading; one set of pictures per theme
  --reduced           ask for reduced motion
  --no-js             JavaScript off
  --safari            how it looks on an iPhone: pictures in Safari's engine, 390x664 as with the browser's bars, all screens of
                      the scroll on one sheet, safari-<size>.png. For the eye only: nothing is measured or tested. With --film too
  --film "<steps>"    also make a filmstrip per size: what happens, frame by frame. Steps run in order:
                        see:<css>            scroll it to the middle of the screen
                        click:<css>          a real mouse click (tap on touch)
                        key:<name>           press a key, e.g. key:ArrowRight
                        drag:<css>:<dx>,<dy> press on it, move by dx,dy pixels, let go
                        scroll:<px>:<ms>     scroll down (or up, with a minus) by px, evenly over ms, recording
                        wait:<ms>            let time pass, recording
                      Join steps with " > ". Recording starts after the first see: step.
                        --film "see:#scene > click:#break > wait:2500"
  --name <word>       file name for this filmstrip (default film)
  --every <ms>        time between frames (default 150)
  --frames <n>        most frames in one strip (default 24)
  --only-film         skip the screenshots and the measurements
  --width-of-frame <px>  width of one frame in the strip (default 300)

Writes <size>[-theme]-first.png, <size>[-theme]-full.png and <name>-<size>[-theme].png, and prints the measurements
(kept in measurements.json too), with the share of each colour (near shades counted together; logos included). The words
are those on screen at the top of the page; when a pinned picture changes its text while scrolling, --reduced gives the total.`;

const FLAGS = new Set(["reduced", "no-js", "safari", "only-film", "help"]);
const VALUES = { out: null, dir: "dist", path: "/", sizes: "320,390,768,1280", theme: "", film: "", name: "film", every: "150", frames: "24", "width-of-frame": "300" };

/** @param {string[]} argv */
export function parseArgs(argv) {
  const o = { ...VALUES };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].replace(/^--/, "");
    if (!argv[i].startsWith("--")) throw new Error(`Unexpected argument: ${argv[i]}`);
    if (FLAGS.has(name)) o[name] = true;
    else if (name in VALUES) {
      if (argv[i + 1] === undefined) throw new Error(`--${name} needs a value`);
      o[name] = argv[++i];
    } else throw new Error(`Unknown option: --${name}`);
  }
  if (o.help) return o;
  if (!o.out) throw new Error("--out <folder> is required");
  const list = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);
  o.sizes = list(o.sizes).map(Number);
  if (!o.sizes.length || o.sizes.some((n) => !(n >= 200 && n <= 4000))) throw new Error("--sizes must be widths between 200 and 4000");
  o.theme = list(o.theme);
  for (const n of ["every", "frames", "width-of-frame"]) {
    o[n] = Number(o[n]);
    if (!(o[n] > 0)) throw new Error(`--${n} must be a positive number`);
  }
  o.film = parseSteps(o.film);
  return o;
}

/** "see:#a > click:#b > wait:500" as a list of steps. The selector may hold a colon. */
export function parseSteps(text) {
  return text.split(/\s+>\s+(?=(?:see|click|key|drag|scroll|wait):)/).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = /^(see|click|key|drag|scroll|wait):(.+)$/s.exec(s);
    if (!m) throw new Error(`Unknown step "${s}": use see:, click:, key:, drag:, scroll: or wait:`);
    const [, kind, rest] = m;
    if (kind === "wait") {
      if (!/^\d+$/.test(rest)) throw new Error(`wait: needs milliseconds, got "${rest}"`);
      return { kind, ms: Number(rest) };
    }
    if (kind === "scroll") {
      const d = /^(-?\d+):(\d+)$/.exec(rest);
      if (!d) throw new Error(`scroll: needs <px>:<ms>, got "${rest}"`);
      return { kind, px: Number(d[1]), ms: Number(d[2]) };
    }
    if (kind === "drag") {
      const d = /^(.+):(-?\d+),(-?\d+)$/s.exec(rest);
      if (!d) throw new Error(`drag: needs <css>:<dx>,<dy>, got "${rest}"`);
      return { kind, target: d[1], dx: Number(d[2]), dy: Number(d[3]) };
    }
    return { kind, target: rest };
  });
}

/** The file a request path means inside `root`, or null when there is none or it leaves the folder. */
export function fileFor(root, urlPath) {
  let path;
  try {
    path = decodeURIComponent(urlPath.split(/[?#]/)[0]);
  } catch {
    return null;
  }
  let file = resolve(root, `.${path}`);
  if (file !== resolve(root) && !file.startsWith(resolve(root) + sep)) return null;
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  return existsSync(file) && statSync(file).isFile() ? file : null;
}

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".mp4": "video/mp4", ".webm": "video/webm", ".woff2": "font/woff2", ".woff": "font/woff", ".xml": "application/xml", ".txt": "text/plain" };

function serve(root) {
  const server = createServer((req, res) => {
    const file = fileFor(root, req.url ?? "/");
    res.writeHead(file ? 200 : 404, { "content-type": TYPES[extname(file ?? "")] ?? "application/octet-stream" });
    res.end(file ? readFileSync(file) : "not found");
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
}

function loadPlaywright() {
  const from = [import.meta.url];
  try {
    from.push(join(execSync("npm root -g", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(), "x.js"));
  } catch {
    // no global folder: only the project's own packages are tried
  }
  for (const base of from) {
    for (const name of ["playwright", "@playwright/test"]) {
      try {
        return createRequire(base)(name);
      } catch {
        // try the next place
      }
    }
  }
  throw new Error("Playwright is not installed on this machine. In a Claude cloud session it is; elsewhere: npm install -g playwright && npx playwright install chromium");
}

// Runs in the page.
function measure() {
  const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const box = (el) => el.getBoundingClientRect();
  const clipped = (el) => {
    const r = box(el);
    return r.width <= 2 || r.height <= 2; // text for screen readers only
  };
  // Out of sight inside a scroller, such as a carousel slide that is not the current one.
  const scrolledAway = (el) => {
    const r = box(el);
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (!/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) continue;
      const q = box(p);
      if (r.right <= q.left + 1 || r.left >= q.right - 1) return true;
    }
    return false;
  };
  const parts = (c) => (c.match(/[\d.]+/g) ?? []).map(Number);
  const light = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  /** Contrast of text on the nearest plain background, or null when that is a picture, a gradient or see-through. */
  const contrast = (el) => {
    const ink = el.ownerSVGElement ? getComputedStyle(el).fill : getComputedStyle(el).color;
    if (el.ownerSVGElement || !/^rgb/.test(ink)) return null;
    for (let p = el; p; p = p.parentElement) {
      const c = getComputedStyle(p);
      if (c.backgroundImage !== "none") return null;
      const bg = parts(c.backgroundColor);
      if (bg.length === 4 && bg[3] === 0) continue;
      if (!/^rgb/.test(c.backgroundColor) || (bg.length === 4 && bg[3] < 1)) return null;
      const [a, b] = [light(parts(ink)), light(bg)];
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    }
    return null;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let words = 0;
  let away = 0;
  let faintest = { ratio: Infinity, text: "" };
  let longest = { words: 0, text: "" };
  let smallest = { px: Infinity, text: "" };
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement;
    const text = walker.currentNode.textContent.trim();
    if (!text || !el || el.closest("script,style,noscript,template,title,desc") || !shown(el) || clipped(el)) continue;
    const n = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
    if (scrolledAway(el)) {
      away += n;
      continue;
    }
    words += n;
    const ratio = n ? contrast(el) : null;
    if (ratio !== null && ratio < faintest.ratio) faintest = { ratio: Math.round(ratio * 100) / 100, text: text.slice(0, 40) };
    if (n > longest.words) longest = { words: n, text: text.slice(0, 60) };
    const svg = el.ownerSVGElement;
    const scale = svg?.viewBox?.baseVal?.width ? svg.getScreenCTM().a : 1;
    const px = Math.round(parseFloat(getComputedStyle(el).fontSize) * scale * 10) / 10;
    if (n && px < smallest.px) smallest = { px, text: text.slice(0, 40) };
  }
  const small = [...document.querySelectorAll("a[href],button,input,select,summary,[role=button],[role=slider],[role=tab]")]
    .filter((el) => shown(el) && !clipped(el))
    .map((el) => ({ name: (el.getAttribute("aria-label") || el.textContent || el.id).trim().replace(/\s+/g, " ").slice(0, 30), w: Math.round(box(el).width), h: Math.round(box(el).height) }))
    .filter((r) => r.w < 44 || r.h < 44);
  return { overflow: document.documentElement.scrollWidth - Math.min(innerWidth, document.documentElement.clientWidth), // a phone zooms out until the overflow fits its window
     height: document.documentElement.scrollHeight, words, away, longest, smallest, faintest, small };
}

async function film(page, steps, { every, frames }) {
  const shots = [];
  const start = { t: Date.now() };
  let recording = !steps.some((s) => s.kind === "see");
  const snap = async (label = "") => {
    if (!recording || shots.length >= frames) return;
    shots.push({ data: (await page.screenshot({ type: "jpeg", quality: 80 })).toString("base64"), t: Date.now() - start.t, label });
  };
  const during = async (ms, label) => {
    const end = Date.now() + ms;
    let first = label;
    while (Date.now() < end && shots.length < frames) {
      const next = Date.now() + every;
      await snap(first);
      first = "";
      await page.waitForTimeout(Math.max(0, next - Date.now()));
    }
  };
  for (const s of steps) {
    if (s.kind === "wait") {
      await during(s.ms, "");
      continue;
    }
    if (s.kind === "scroll") {
      const steps = Math.max(1, Math.round(s.ms / 40));
      const from = await page.evaluate(() => scrollY);
      const started = Date.now();
      let next = started;
      for (let i = 1; i <= steps; i++) {
        await page.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), from + (s.px * i) / steps);
        if (Date.now() >= next) {
          await snap(`at ${Math.round(from + (s.px * i) / steps)}px`);
          next = Date.now() + every;
        }
        await page.waitForTimeout(Math.max(0, started + (s.ms * i) / steps - Date.now()));
      }
      await snap("end of scroll");
      continue;
    }
    if (s.kind === "key") {
      await page.keyboard.press(s.target);
      await during(every, `key ${s.target}`);
      continue;
    }
    const target = page.locator(s.target).first();
    // see: always centres; a click or drag moves the page only when its target is out of view, so the strip holds still.
    await target.evaluate((el, always) => {
      const r = el.getBoundingClientRect();
      if (always || r.top < 0 || r.bottom > innerHeight) el.scrollIntoView({ block: "center", behavior: "instant" });
    }, s.kind === "see");
    if (s.kind === "see") {
      if (!recording) {
        recording = true;
        start.t = Date.now();
      }
      await snap(`see ${s.target}`);
    } else if (s.kind === "click") {
      await snap("before");
      await target.click();
      await during(every, `click ${s.target}`);
    } else {
      const b = await target.boundingBox();
      if (!b) throw new Error(`drag: ${s.target} is not on screen`);
      const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let i = 1; i <= 8; i++) {
        await page.mouse.move(x + (s.dx * i) / 8, y + (s.dy * i) / 8);
        await during(every, i === 1 ? `drag ${s.target}` : "");
      }
      await page.mouse.up();
      await during(every, "let go");
    }
  }
  return shots;
}

/**
 * The share of each colour in a picture, largest first: near colours are counted together, and what is under 1% is left out.
 * @param {Uint8ClampedArray | number[]} rgba
 */
export function colourShares(rgba) {
  const groups = [];
  const exact = new Map();
  for (let i = 0; i < rgba.length; i += 4) {
    const key = ((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3);
    exact.set(key, (exact.get(key) ?? 0) + 1);
  }
  const rgb = (k) => [((k >> 10) & 31) * 8 + 4, ((k >> 5) & 31) * 8 + 4, (k & 31) * 8 + 4];
  for (const [key, n] of [...exact].sort((a, b) => b[1] - a[1])) {
    const c = rgb(key);
    const near = groups.find((g) => Math.hypot(g.c[0] - c[0], g.c[1] - c[1], g.c[2] - c[2]) < 48);
    if (near) near.n += n;
    else groups.push({ c, n });
  }
  const total = rgba.length / 4;
  return groups
    .map((g) => ({ colour: `#${g.c.map((v) => Math.min(255, v).toString(16).padStart(2, "0")).join("")}`, percent: Math.round((g.n / total) * 100) }))
    .filter((g) => g.percent >= 1)
    .sort((a, b) => b.percent - a.percent);
}

/** The colour shares over all these screenshots together. */
async function sharesOf(browser, shots) {
  const page = await browser.newPage();
  const pixels = [];
  for (const shot of shots) {
    const part = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = Math.round((img.height * 160) / img.width);
      const g = canvas.getContext("2d");
      g.imageSmoothingEnabled = false;
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
      return Array.from(g.getImageData(0, 0, canvas.width, canvas.height).data);
    }, `data:image/png;base64,${shot.toString("base64")}`);
    for (const v of part) pixels.push(v);
  }
  await page.close();
  return colourShares(pixels).slice(0, 7).map((g) => `${g.colour} ${g.percent}%`).join(", ");
}

async function strip(browser, shots, file, width) {
  const columns = Math.min(6, shots.length);
  const page = await browser.newPage({ viewport: { width: columns * (width + 10) + 10, height: 400 } });
  await page.setContent(
    `<style>body{margin:0;padding:10px;display:grid;grid-template-columns:repeat(${columns},${width}px);gap:10px;background:#777;font:13px/1.4 monospace;color:#fff}figure{margin:0}img{width:100%;display:block}</style>` +
      shots.map((s) => `<figure><img src="data:image/jpeg;base64,${s.data}"><figcaption></figcaption></figure>`).join(""),
  );
  await page.evaluate((captions) => document.querySelectorAll("figcaption").forEach((el, i) => (el.textContent = captions[i])), shots.map((s, i) => `${i + 1}. ${typeof s.t === "number" ? `${s.t} ms` : s.t} ${s.label}`));
  await page.screenshot({ path: file, fullPage: true });
  await page.close();
}

/** Safari's engine is a browser of its own, kept apart from Chromium: design-tools.mjs knows where, and installs it. */
async function useSafari(o) {
  const { WEBKIT, playwright, webkitAt } = await import("./design-tools.mjs"), at = webkitAt(playwright());
  if (!at) throw new Error(`Safari's engine is not on this machine (looked in ${WEBKIT.join(", ")}): node factory/scripts/design-tools.mjs --install`);
  process.env.PLAYWRIGHT_BROWSERS_PATH = at;
  if (!process.argv.includes("--sizes")) o.sizes = [390];
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) return console.log(HELP);
  const root = resolve(o.dir);
  if (!fileFor(root, o.path)) throw new Error(`No page ${o.path} in ${root}. Build the site first (npm run build).`);
  if (o.safari) await useSafari(o);
  const playwright = loadPlaywright();
  mkdirSync(o.out, { recursive: true });
  const server = await serve(root);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const measured = {};
  let browser;
  try {
    browser = await (o.safari ? playwright.webkit : playwright.chromium).launch();
    for (const width of o.sizes) {
      for (const theme of o.theme.length ? o.theme : [""]) {
        const phone = width < 600;
        const context = await browser.newContext({
          viewport: { width, height: phone ? (o.safari ? 664 : 844) : 800 },
          deviceScaleFactor: phone ? 2 : 1,
          hasTouch: phone,
          isMobile: phone, // as a phone loads it: its window can change its size while the page starts
          reducedMotion: o.reduced ? "reduce" : "no-preference",
          javaScriptEnabled: !o["no-js"],
        });
        if (theme) await context.addInitScript((t) => localStorage.setItem("theme", t), theme);
        const page = await context.newPage();
        const problems = [];
        page.on("pageerror", (e) => problems.push(`script error: ${e.message}`));
        page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
        page.on("request", (r) => /^https?:/.test(r.url()) && !r.url().startsWith(origin) && problems.push(`outside request: ${r.url()}`));
        const open = async () => {
          await page.goto(origin + o.path);
          // Without JavaScript the promise never settles, so give the fonts a moment instead.
          if (o["no-js"]) await page.waitForTimeout(800);
          else await page.evaluate(() => document.fonts.ready.then(() => null));
        };
        const tag = `${o.safari ? "safari-" : ""}${width}${theme ? `-${theme}` : ""}`;
        await open();
        if (o.safari && !o["only-film"]) {
          const far = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), stops = Math.min(23, Math.ceil(far / 500)), seen = [];
          for (let i = 0; i <= stops; i++) {
            const y = stops ? Math.round((far * i) / stops) : 0;
            await page.evaluate((to) => scrollTo({ top: to, behavior: "instant" }), y);
            await page.waitForTimeout(i ? 700 : 1500);
            seen.push({ t: `${y} px`, label: "", data: (await page.screenshot({ type: "jpeg", quality: 85 })).toString("base64") });
          }
          await strip(browser, seen, join(o.out, `${tag}.png`), o["width-of-frame"]);
          console.log(`${join(o.out, `${tag}.png`)}: ${seen.length} screens. Look at it: is everything there, and does it look as it should?`);
        } else if (!o["only-film"]) {
          await page.waitForTimeout(600);
          await page.screenshot({ path: join(o.out, `${tag}-first.png`) });
          // Scroll through once, so that what waits for being in view has happened in the full picture.
          // What is on screen on the way is what a visitor sees, also when a picture stays pinned: measure the colours there.
          const seen = [await page.screenshot()];
          const far = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
          const stops = Math.min(16, Math.ceil(far / 400));
          for (let i = 1; i <= stops; i++) {
            await page.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), (far * i) / stops);
            await page.waitForTimeout(250);
            seen.push(await page.screenshot());
          }
          await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
          await page.waitForTimeout(300);
          await page.screenshot({ path: join(o.out, `${tag}-full.png`), fullPage: true });
          const m = await page.evaluate(measure);
          console.log(`${tag}: sideways overflow ${m.overflow}px, height ${m.height}px, ${m.words} visible words (${m.away} more scrolled out of view in a carousel), longest block ${m.longest.words} ("${m.longest.text}"), smallest text ${m.smallest.px}px ("${m.smallest.text}"), lowest text contrast ${m.faintest.ratio}:1 ("${m.faintest.text}"; text on pictures is not measured)`);
          console.log(`  colours, first screen: ${await sharesOf(browser, seen.slice(0, 1))}`);
          const colours = await sharesOf(browser, seen);
          console.log(`  colours, whole scroll (${seen.length} screens): ${colours}`);
          measured[tag] = { ...m, colours };
          if (m.small.length) console.log(`  tap areas under 44px: ${m.small.map((r) => `${r.name || "unnamed"} ${r.w}x${r.h}`).join("; ")}`);
        }
        if (o.film.length) {
          if (!o["only-film"]) await open();
          const shots = await film(page, o.film, o);
          await strip(browser, shots, join(o.out, `${o.name}-${tag}.png`), o["width-of-frame"]);
          console.log(`${tag}: ${o.name}, ${shots.length} frames over ${shots.at(-1)?.t ?? 0} ms`);
        }
        for (const p of new Set(problems)) console.log(`  ${p}`);
        if (measured[tag]) measured[tag].problems = [...new Set(problems)];
        await context.close();
      }
    }
    if (!o["only-film"] && !o.safari) writeFileSync(join(o.out, "measurements.json"), JSON.stringify(measured, null, 1));
  } finally {
    await browser?.close();
    server.close();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((e) => {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  });
}
