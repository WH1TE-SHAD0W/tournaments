#!/usr/bin/env node
// What a page loads and shows as pictures and films, on a phone and on a desktop: weight on opening and after a full scroll,
// pictures that are enlarged and so look soft, pictures without alt text, how each film starts, and requests to other sites.
import { existsSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { fileOf, known, loadPlaywright, serve } from "./built-site.mjs";

const HELP = `Usage: node factory/scripts/check-media.mjs [--dir dist] [--path </page/>] [--json]

Exit code 1 for a fault: a picture enlarged by more than a third, a picture without an alt attribute, a film with sound that
starts by itself, or a request to another site. The rest is information. Weights are the files as they are, without the
compression a host adds to scripts and styles.`;
const SCREENS = [{ name: "phone", width: 390, height: 844, scale: 3 }, { name: "desktop", width: 1280, height: 800, scale: 1 }];
const kindOf = (file) => (/\.(png|jpe?g|webp|avif|gif|svg)$/i.test(file) ? "pictures" : /\.(mp4|webm|mov)$/i.test(file) ? "films" : /\.(js|mjs|css|wasm)$/i.test(file) ? "code" : "other");

/** Bytes per kind, and the three heaviest files. */
export function weigh(got) {
  const by = { pictures: 0, films: 0, code: 0, other: 0 };
  for (const [file, bytes] of got) by[kindOf(file)] += bytes;
  return by;
}
export const mb = (n) => `${(n / 1048576).toFixed(2)} MB`;

/** What is wrong, in words. A picture may be enlarged by a third; more looks soft. A sharp screen counts as two pixels, not three. */
export function faultsOf(r) {
  const out = [];
  for (const s of r) {
    for (const p of s.shown) {
      if (p.enlarged > 1.34) out.push(`${s.name}: ${p.file} is enlarged ${p.enlarged.toFixed(1)} times`);
      if (p.alt === null) out.push(`${s.name}: ${p.file} has no alt attribute`);
    }
    for (const f of s.films) if (f.startsAlone && !f.muted) out.push(`${s.name}: ${f.file} starts by itself with sound`);
    for (const h of s.outside) out.push(`${s.name}: asks ${h}`);
  }
  return out;
}

// Runs in the page: the pictures and films on the screen now.
async function look() {
  const seen = (e) => { const b = e.getBoundingClientRect(); return b.width > 2 && b.bottom > 0 && b.top < innerHeight && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }); };
  globalThis.trueSizes ??= new Map(); // naturalWidth of an <img> with srcset is not the size of the file
  const trueSize = async (src) => {
    if (!trueSizes.has(src)) { const i = new Image(); i.src = src; await i.decode().catch(() => {}); trueSizes.set(src, [i.naturalWidth, i.naturalHeight]); }
    return trueSizes.get(src);
  };
  const shown = [];
  for (const i of document.images) if (i.complete && i.currentSrc && seen(i)) {
    const b = i.getBoundingClientRect(), [w, h] = await trueSize(i.currentSrc);
    const by = /\.svg(\?|$)/.test(i.currentSrc) || !w ? 0 : getComputedStyle(i).objectFit === "cover" ? Math.max(b.width / w, b.height / h) : b.width / w;
    shown.push({ src: i.currentSrc, by, alt: i.getAttribute("alt") });
  }
  const films = [...document.querySelectorAll("video")].map((v) => ({ src: v.currentSrc || v.src || v.querySelector("source")?.src || v.dataset.src || "", poster: Boolean(v.poster), muted: v.muted, controls: v.controls, preload: v.preload, label: v.getAttribute("aria-label") || v.title || "", playing: !v.paused, size: v.videoWidth ? `${v.videoWidth}x${v.videoHeight}` : "", seconds: Number.isFinite(v.duration) ? Math.round(v.duration) : null }));
  return { shown, films };
}

export async function check({ dir, path = "/" }) {
  known(dir, path);
  const { chromium } = loadPlaywright();
  let served = new Map();
  const site = await serve(dir, (url, bytes) => { const f = new URL(url, "http://x").pathname; served.set(f, (served.get(f) ?? 0) + bytes); }), browser = await chromium.launch(), out = [];
  const file = (url) => { const f = fileOf(dir, new URL(url).pathname); return f ? basename(f) : url.slice(0, 60); };
  try {
    for (const { name, width, height, scale } of SCREENS) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, isMobile: width < 700, hasTouch: width < 700 });
      served = new Map();
      const page = await context.newPage(), got = new Map(), names = new Map(), outside = new Set(), shown = new Map(), films = new Map();
      const wire = await context.newCDPSession(page);
      await wire.send("Network.enable");
      wire.on("Network.requestWillBeSent", (e) => { const u = new URL(e.request.url); if (u.origin === site.origin) names.set(e.requestId, u.pathname); else if (u.protocol.startsWith("http")) outside.add(u.hostname); });
      wire.on("Network.dataReceived", (e) => { const f = names.get(e.requestId); if (f) got.set(f.endsWith("/") ? `${f}index.html` : f, (got.get(f) ?? 0) + e.dataLength); });
      await page.route((u) => u.origin !== site.origin && u.protocol.startsWith("http"), (r) => r.abort());
      await page.goto(site.origin + path, { waitUntil: "load" });
      await page.waitForTimeout(2000);
      // What a worker fetches the page itself doesn't hear of: the server does.
      const all = () => { const seen = new Set(names.values()); return new Map([...got, ...[...served].filter(([f]) => !seen.has(f))]); };
      const opening = weigh(all());
      const alone = new Set((await page.evaluate(look)).films.filter((f) => f.playing).map((f) => f.src));
      const end = await page.evaluate(() => document.documentElement.scrollHeight);
      for (let y = 0; y < end; y += height * 0.6) {
        await page.evaluate((v) => scrollTo({ top: v, behavior: "instant" }), y);
        await page.waitForTimeout(200);
        const now = await page.evaluate(look);
        for (const i of now.shown) if (!(shown.get(i.src)?.by >= i.by)) shown.set(i.src, i);
        for (const f of now.films) films.set(f.src, { ...f, playing: f.playing || films.get(f.src)?.playing });
      }
      out.push({
        name, opening, whole: weigh(all()), outside: [...outside],
        heaviest: [...all()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, n]) => ({ file: basename(f), bytes: n })),
        shown: [...shown.values()].map((i) => ({ file: file(i.src), alt: i.alt, enlarged: i.by * Math.min(scale, 2) })),
        films: [...films.values()].map(({ src, playing, ...f }) => ({ file: file(src || site.origin), ...f, startsAlone: alone.has(src) && src !== "", played: Boolean(playing) })),
      });
      await context.close();
    }
  } finally {
    await browser.close();
    site.close();
  }
  return out;
}

async function main() {
  const o = { dir: "dist", path: "/" };
  for (let argv = process.argv.slice(2), i = 0; i < argv.length; i++) {
    if (argv[i] === "--help") return console.log(HELP);
    if (argv[i] === "--json") o.json = true;
    else if (/^--(dir|path)$/.test(argv[i]) && argv[i + 1]) o[argv[i].slice(2)] = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}. See --help.`);
  }
  if (!existsSync(o.dir)) throw new Error(`There is no folder ${o.dir}. Build the site first.`);
  const r = await check(o), faults = faultsOf(r);
  if (o.json) console.log(JSON.stringify({ screens: r, faults }, null, 1));
  else {
    const line = (w) => Object.entries(w).filter(([, n]) => n).map(([k, n]) => `${k} ${mb(n)}`).join(", ");
    for (const s of r) {
      console.log(`${s.name}: on opening ${line(s.opening)}; after a full scroll ${line(s.whole)}; heaviest ${s.heaviest.map((h) => `${h.file} ${mb(h.bytes)}`).join(", ")}; ${s.shown.length} pictures shown`);
      for (const f of s.films) console.log(`  film ${f.file}${f.size ? ` ${f.size}` : ""}${f.seconds ? ` ${f.seconds} s` : ""}: ${f.startsAlone ? "starts by itself" : f.played ? "starts while scrolling" : "waits for the visitor"}, ${f.muted ? "muted" : "with sound"}, ${f.poster ? "poster" : "no poster"}, preload ${f.preload || "not set"}${f.label ? "" : ", no label"}`);
    }
    console.log(faults.length ? faults.join("\n") : "No faults in pictures and films");
  }
  if (faults.length) process.exit(1);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
