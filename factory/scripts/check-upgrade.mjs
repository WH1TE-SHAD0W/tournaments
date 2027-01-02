#!/usr/bin/env node
// Compares a page or app with the version it replaces, so that an upgrade loses nothing and invents nothing. The
// requirement is factory/rules/upgrade.md.
//
//   read     node factory/scripts/check-upgrade.mjs read --dir <built site> [--path </page/>]... [--also <content file>]... --out before.json
//            Opens each page in a browser, opens and presses everything on it, and writes down what it says and what it can do.
//   compare  node factory/scripts/check-upgrade.mjs compare before.json after.json [--ledger upgrade.json] [--sources facts.md]... [--json]
//            Exit code 1 unless every fact, quote, name, link, film, picture, address and control of the old version is in the new
//            one or answered for in the ledger, and every number, name and quote in the new one is in the old one or in a source.
//
// It compares words, not meaning: the reviewer still reads both. --also adds the text of a content file, for what no press reaches.
import { createServer } from "node:http";
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/* ---------- what a text claims ---------- */
const clean = (s) => s.normalize("NFC").replace(/[\u00a0\u202f\u2009]/g, " ").replace(/[‘’]/g, "'").replace(/[ \t]+/g, " ");
const fold = (s) => clean(s).toLowerCase().replace(/[“”"„«».,;:!?()[\]–—-]/g, " ").replace(/\s+/g, " ").trim();
const sentences = (text) => clean(text).split(/\n+|(?<=[.!?])\s+(?=[\p{Lu}\d“"])/u).map((s) => s.trim()).filter(Boolean);
/** "4,800" and "4 800" are the same number; "7:19:32" and "0.15" stay as they are. */
const number = (s) => s.replace(/(?<=\d)[ ,](?=\d{3}(?!\d))/g, "").replace(/[.,:]+$/, "").replace(/^0(?=\d:)/, "");
const NUMBER = /(?<![\p{L}\d.])\d+(?:[ ,]\d{3}(?!\d))*(?:[.:,]\d+)*/gu;
const NOT_A_FACT = /^0\d$/; // 01, 02: a counter
const roots = (s) => fold(s).split(" ").filter((w) => w.length > 3 && !/\d/.test(w)).map((w) => w.slice(0, 5));

/** Numbers, names and quotes in a text, each once, with the sentence it stands in. */
export function claims(text) {
  const found = new Map();
  const add = (kind, value, where) => { const key = `${kind}: ${value}`; if (!found.has(key)) found.set(key, { kind, value, where: where.slice(0, 200) }); };
  const plain = clean(text).replace(/https?:\/\/\S+|\[\d+\]|\b\d+ ?\/ ?\d+\b(?= *(?:\n|$))/g, " "); // addresses, footnote marks, slide counters
  const lower = new Set(plain.match(/(?<!\p{L})\p{Ll}[\p{L}'-]*/gu) ?? []);
  for (const s of sentences(plain)) {
    for (const m of s.matchAll(NUMBER)) if (!NOT_A_FACT.test(m[0])) add("number", number(m[0]), s);
    for (const m of s.matchAll(/(?<=(?:^|[\s(])\p{Ll}[\p{L}'-]*,? )\p{Lu}[\p{L}'-]{2,}(?: \p{Lu}[\p{L}'-]+)*/gu)) for (const w of m[0].split(" ")) if (w.length > 2 && !lower.has(w.toLowerCase())) add("name", w.replace(/'s$/, ""), s);
  }
  for (const m of plain.matchAll(/[“„"]([^“”„"\n]{12,300})[”“"]/gu)) if (m[1].trim().split(/\s+/).length > 2) add("quote", m[1].trim(), m[0]);
  return [...found.values()];
}

/** Is this claim also made in `text`? A short number counts only next to a word it stood next to before. */
export function made(claim, text) {
  const t = clean(text);
  if (claim.kind === "quote") return fold(t).includes(fold(claim.value));
  if (claim.kind === "name") return ` ${fold(t).replace(/'s(?= |$)/g, "")} `.includes(` ${fold(claim.value)} `);
  const words = new Set(roots(claim.where));
  for (const m of t.matchAll(NUMBER)) {
    const n = number(m[0]);
    if (n !== claim.value && !(claim.value.includes(":") && n.startsWith(`${claim.value}:`))) continue; // 7:19:32 also says 7:19
    if (claim.value.length > 2 || !words.size) return true;
    if (roots(t.slice(Math.max(0, m.index - 140), m.index + 140)).some((w) => words.has(w))) return true;
  }
  return false;
}

/* ---------- comparing two versions ---------- */
const FEATURES = ["link", "address", "film", "picture", "control", "field", "head"];
/**
 * @param {{ text: string, features: { kind: string, value: string }[] }} before
 * @param {{ text: string, features: { kind: string, value: string }[], places?: string[] }} after places: every address that exists, linked or not (#top always does)
 * @param {{ kept?: { old: string, now?: string, covered?: string, nothing?: string, reason?: string, approved?: string }[], added?: { text: string, source: string }[], repeats?: { text: string, reason: string }[] }} ledger
 * @param {string} sources text that may be used although the old version doesn't say it
 */
export function compare(before, after, ledger = {}, sources = "") {
  const problems = [];
  const has = new Set([...after.features.map((f) => `${f.kind}: ${f.value}`), ...["/#top", ...(after.places ?? [])].map((p) => `address: ${p}`)]);
  const inNew = (now) => has.has(now) || fold(after.text).includes(fold(now));
  // `*` in a ledger line stands for anything, so that one line can answer for a row of buttons.
  const lines = (ledger.kept ?? []).map((e) => ({ ...e, fits: new RegExp(`^${e.old.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "su") }));
  const used = new Set();
  const judge = (group, item, key, present) => {
    if (present) return "same";
    const e = lines.find((l) => l.old === key) ?? lines.find((l) => l.fits.test(key));
    if (e) {
      used.add(e.old);
      if (e.now && inNew(e.now)) return "changed";
      if (e.now) { problems.push({ group, item: key, problem: `the ledger says it is now "${e.now}", which the new version doesn't have` }); return "lost"; }
      if (e.covered && inNew(e.covered)) return "left";
      if (e.covered) { problems.push({ group, item: key, problem: `the ledger says that "${e.covered}" already tells it, but the new version doesn't have that` }); return "lost"; }
      if (e.nothing || (e.reason && e.approved)) return "left";
      problems.push({ group, item: key, problem: e.reason ? "information left out without the owner's approval" : "in the ledger without `now`, `covered`, `nothing`, or `reason` and `approved`", where: item.where });
      return "lost";
    }
    problems.push({ group, item: key, problem: "not in the new version", where: item.where });
    return "lost";
  };
  const tally = (states) => ({ total: states.length, ...Object.fromEntries(["same", "changed", "left", "lost"].map((s) => [s, states.filter((x) => x === s).length])) });

  const content = claims(before.text).map((c) => judge("content", c, `${c.kind}: ${c.value}`, made(c, after.text)));
  const features = before.features.filter((f) => FEATURES.includes(f.kind)).map((f) => judge("features", f, `${f.kind}: ${f.value}`, has.has(`${f.kind}: ${f.value}`)));

  const known = `${before.text}\n${before.features.map((f) => f.value).join("\n")}\n${sources}`;
  const added = new Map((ledger.added ?? []).map((e) => [e.text, e]));
  const fresh = claims(after.text).map((c) => {
    if (made(c.kind === "number" ? { ...c, where: "" } : c, known)) return "same";
    const key = `${c.kind}: ${c.value}`;
    if (added.has(key)) used.add(key);
    if (added.get(key)?.source) return "changed";
    problems.push({ group: "invented", item: key, problem: "neither in the old version nor in a source", where: c.where });
    return "lost";
  });
  for (const again of after.repeats ?? []) if (!(ledger.repeats ?? []).some((e) => e.text === again && e.reason)) problems.push({ group: "repeated", item: again, problem: "shown twice on one page: it adds nothing the second time" });
  for (const key of [...lines.map((e) => e.old), ...added.keys()]) if (!used.has(key)) problems.push({ group: "ledger", item: key, problem: "a ledger line that nothing needs: a typing mistake, or already back" });
  return { content: tally(content), features: tally(features), invented: tally(fresh), problems };
}

const share = (t) => (t.total ? Math.floor(((t.total - t.lost) / t.total) * 100) : 100);
/** The three results in percent; an upgrade needs 100 in each. */
export const scores = (r) => ({ content: share(r.content), features: share(r.features), sourced: share(r.invented) });

/* ---------- reading a built version in a browser ---------- */
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".mp4": "video/mp4", ".webm": "video/webm", ".woff2": "font/woff2", ".txt": "text/plain", ".xml": "text/xml" };
function serve(dir) {
  const root = resolve(dir);
  const file = (p) => { const f = join(root, p); return f.startsWith(root + sep) || f === root ? (existsSync(f) && statSync(f).isDirectory() ? join(f, "index.html") : f) : ""; };
  const server = createServer((req, res) => {
    let f = file(decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!existsSync(f) && !extname(f)) f = join(root, "index.html"); // an app's own routes
    if (!f || !existsSync(f)) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f));
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

function playwright() {
  const roots = [process.cwd()];
  try { roots.push(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim()); } catch { /* no npm */ }
  for (const root of roots) for (const name of ["playwright", "@playwright/test"]) {
    try { return createRequire(join(root, "x.js"))(name); } catch { /* try the next */ }
  }
  throw new Error("Playwright is not installed on this machine. In a Claude cloud session it is; elsewhere: npm install -g playwright && npx playwright install chromium");
}

// Runs in the page: everything it says and can do at this moment, hidden parts included.
function look() {
  const name = (e) => (e.getAttribute("aria-label") || e.labels?.[0]?.innerText || e.innerText || e.title || e.placeholder || e.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const f = [];
  const own = (u) => { try { return new URL(u, location.href).origin === location.origin; } catch { return true; } };
  for (const a of document.querySelectorAll("a[href]")) f.push(own(a.href) ? { kind: "address", value: new URL(a.href).pathname.replace(/index\.html$/, "") + new URL(a.href).hash } : { kind: "link", value: a.href });
  for (const b of document.querySelectorAll("button, [role=button], [role=tab], [role=switch], summary")) if (name(b)) f.push({ kind: "control", value: name(b) });
  for (const i of document.querySelectorAll("input:not([type=hidden]), select, textarea")) f.push({ kind: "field", value: `${name(i)} (${i.type || i.tagName.toLowerCase()})` });
  for (const v of document.querySelectorAll("video, audio, iframe")) f.push({ kind: "film", value: (v.currentSrc || v.src || v.querySelector("source")?.src || v.dataset.src || "").replace(location.origin, "").replace(/^.*\//, "").replace(/\?.*/, "") });
  for (const i of document.querySelectorAll("img[alt]")) f.push({ kind: "picture", value: i.alt.replace(/\s+/g, " ").trim() }); // no words: decoration
  for (const m of document.querySelectorAll("title, meta[name=description], meta[property^='og:'], link[rel=canonical], script[type='application/ld+json']")) f.push({ kind: "head", value: m.getAttribute("name") || m.getAttribute("property") || m.rel || (m.tagName === "TITLE" ? "title" : "structured data") });
  const text = (n) => (n.nodeType === 3 ? n.data : ["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"].includes(n.nodeName) ? "" : [...n.childNodes].map(text).join("") + (/^(P|LI|H\d|DIV|TD|TH|DT|DD|BUTTON|A|SECTION|FIGCAPTION|LABEL|OPTION|SUMMARY|SPAN)$/.test(n.nodeName) ? "\n" : ""));
  const alts = [...document.querySelectorAll("img[alt]")].map((i) => i.alt).join("\n");
  const times = new Map(), again = (k) => times.set(k, (times.get(k) ?? 0) + 1);
  for (const i of document.images) if (i.currentSrc && i.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && i.getBoundingClientRect().width > 120) again(`picture: ${decodeURIComponent(i.currentSrc.split("/").pop().split("?")[0])}`);
  for (const p of document.querySelectorAll("p, li, figcaption, h1, h2, h3")) if (p.checkVisibility() && p.innerText.trim().split(/\s+/).length > 7) again(`text: ${p.innerText.replace(/\s+/g, " ").trim()}`);
  const repeats = [...times].filter(([, n]) => n > 1).map(([k]) => k);
  const places = [location.pathname.replace(/index\.html$/, ""), ...[...document.querySelectorAll("[id]")].map((e) => `${location.pathname.replace(/index\.html$/, "")}#${e.id}`)];
  return { places, repeats, text: `${text(document.body)}\n${alts}\n${document.querySelector("meta[name=description]")?.content ?? ""}`, features: f };
}

/** Opens the pages, presses every control once (it stays on the page and off other sites), and merges what it saw. */
export async function read(dir, paths, also = []) {
  const { chromium } = playwright();
  const site = await serve(dir);
  const lines = new Set();
  const features = new Map();
  const places = new Set();
  const repeats = new Set();
  const keep = (r) => { for (const p of r.repeats) repeats.add(p); for (const p of r.places) places.add(p); for (const l of r.text.split("\n")) if (l.trim()) lines.add(l.replace(/\s+/g, " ").trim()); for (const f of r.features) if (f.value) features.set(`${f.kind}: ${f.value}`, f); };
  const browser = await chromium.launch();
  try {
    for (const path of paths) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.route((u) => u.origin !== site.origin && u.protocol.startsWith("http"), (r) => r.abort());
      page.on("dialog", (d) => d.dismiss());
      page.on("popup", (p) => p.close());
      const open = async () => { await page.goto(site.origin + path, { waitUntil: "load" }); await page.waitForTimeout(500); };
      await open();
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      for (let y = 0; y < Math.min(height, 40000); y += 700) { await page.evaluate((v) => scrollTo(0, v), y); await page.waitForTimeout(40); }
      keep(await page.evaluate(look));
      const buttons = "button:not([type=submit]), [role=tab], [role=button], summary";
      const count = Math.min(120, await page.locator(buttons).count());
      const start = page.url();
      for (let i = 0; i < count; i++) {
        await page.locator(buttons).nth(i).dispatchEvent("click", {}, { timeout: 1000 }).catch(() => {});
        await page.waitForTimeout(60);
        if (page.url().split("#")[0] !== start.split("#")[0]) await open();
        else keep(await page.evaluate(look));
      }
      await page.close();
    }
  } finally {
    await browser.close();
    site.close();
  }
  for (const f of also) for (const m of readFileSync(f, "utf8").replace(/^\s*(?:import|export .* from) .*$/gm, "").replace(/^\s*\/\/.*$/gm, "").matchAll(/'((?:[^'\\\n]|\\.)+)'|"((?:[^"\\\n]|\\.)+)"|`((?:[^`\\]|\\.)+)`/g)) {
    const s = (m[1] ?? m[2] ?? m[3]).replace(/\\(['"`])/g, "$1");
    if (/(?:^|\s)\p{Ll}{2,}/u.test(s) && /\s/.test(s.trim()) && !/^[\w-]*:\/\//.test(s)) lines.add(s.trim()); // prose, not code
  }
  return { text: [...lines].join("\n"), features: [...features.values()], places: [...places], repeats: [...repeats] };
}

/* ---------- command line ---------- */
async function main() {
  const [what, ...argv] = process.argv.slice(2);
  const o = { path: [], also: [], sources: [], rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") o.json = true;
    else if (/^--(path|also|sources)$/.test(a) && argv[i + 1]) o[a.slice(2)].push(argv[++i]);
    else if (/^--(dir|out|ledger)$/.test(a) && argv[i + 1]) o[a.slice(2)] = argv[++i];
    else if (!a.startsWith("--")) o.rest.push(a);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (what === "read" && o.dir && o.out) {
    const r = await read(o.dir, o.path.length ? o.path : ["/"], o.also);
    writeFileSync(o.out, JSON.stringify(r, null, 1));
    console.log(`${o.out}: ${claims(r.text).length} claims (numbers, names, quotes) and ${r.features.length} features`);
    return;
  }
  if (what === "compare" && o.rest.length === 2) {
    const json = (f) => JSON.parse(readFileSync(f, "utf8"));
    const r = compare(json(o.rest[0]), json(o.rest[1]), o.ledger ? json(o.ledger) : {}, o.sources.map((f) => readFileSync(f, "utf8")).join("\n"));
    const s = scores(r);
    if (o.json) console.log(JSON.stringify({ scores: s, ...r }, null, 1));
    else {
      const line = (name, pct, t) => console.log(`${name.padEnd(16)} ${String(pct).padStart(3)}%  ${t.total} in all: ${t.same} the same, ${t.changed} changed${t.left ? `, ${t.left} left out on purpose` : ""}, ${t.lost} unanswered`);
      line("Content kept", s.content, r.content);
      line("Features kept", s.features, r.features);
      line("Nothing invented", s.sourced, r.invented);
      const why = json(o.ledger ?? o.rest[0]).kept?.filter((e) => !e.now) ?? [];
      if (why.length) console.log("Left out on purpose:");
      for (const e of why) console.log(`  ${e.old}: ${e.covered ? `already told by "${e.covered}"` : (e.nothing ?? `${e.reason}${e.approved ? ` (${e.approved})` : ""}`)}`);
      if (r.problems.length) console.log("To answer:");
      for (const p of r.problems) console.log(`  ${p.group}: ${p.item}: ${p.problem}${p.where ? `\n      "${p.where}"` : ""}`);
    }
    if (r.problems.length) process.exit(1);
    return;
  }
  throw new Error("Usage: check-upgrade.mjs read --dir <built site> [--path </page/>]... [--also <content file>]... --out before.json | compare before.json after.json [--ledger upgrade.json] [--sources facts.md]... [--json]");
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
}
