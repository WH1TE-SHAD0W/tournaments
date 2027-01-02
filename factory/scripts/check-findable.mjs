#!/usr/bin/env node
// Scores how well search engines (SEO) and AI agents (AI readiness) can read each page of a built site, and says what is
// missing. The requirement is factory/rules/findable.md. It reads the HTML as it is served, without running a script,
// because that is what most crawlers and AI agents get.
//
// Usage: node factory/scripts/check-findable.mjs [--dir dist] [--page </page/>]... [--json]
// Without --page it scores every page. Exit code 1 when a named page misses anything; without --page it only reports.
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", ndash: "–" };
const decode = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, d, x, n) => (d ? String.fromCodePoint(d) : x ? String.fromCodePoint(parseInt(x, 16)) : (ENTITIES[n] ?? all)));
const textOf = (html) => decode(html.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const wordsOf = (text) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const attributes = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].slice(1).map((m) => [m[1].toLowerCase(), decode(m[2] ?? m[3] ?? m[4] ?? "")]));

/** The text of the element that carries `data-plain-summary`, up to its own closing tag, or "". */
export function plainSummary(html) {
  const open = /<(\w+)\b[^>]*\sdata-plain-summary\b[^>]*>/i.exec(html);
  if (!open) return "";
  const tag = new RegExp(`<(/?)${open[1]}\\b[^>]*>`, "gi");
  tag.lastIndex = open.index + open[0].length;
  let depth = 1;
  for (let m; (m = tag.exec(html)); ) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return textOf(html.slice(open.index + open[0].length, m.index));
  }
  return "";
}

/** Everything a JSON-LD block describes, with @graph opened up. A block that is not JSON is returned as null. */
function structuredData(html) {
  return [...html.matchAll(/<script\b[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)].flatMap((m) => {
    try {
      const data = JSON.parse(m[1]);
      return (Array.isArray(data) ? data : [data]).flatMap((d) => d["@graph"] ?? [d]);
    } catch {
      return [null];
    }
  });
}

/**
 * @param {string} html the page as served
 * @param {{ path: string, sitemap?: string, llms?: string, robots?: string, exists?: (path: string) => boolean }} site
 * @returns {{ seo: Check[], ai: Check[] }} where Check is { name, ok, found }
 */
export function auditPage(html, { path, sitemap = "", llms = "", robots = "", exists = () => true }) {
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => attributes(m[0]));
  const meta = (name) => metas.find((m) => (m.name ?? m.property)?.toLowerCase() === name)?.content?.trim() ?? "";
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => attributes(m[0]));
  const canonical = links.find((l) => l.rel === "canonical")?.href ?? "";
  const body = html.slice(Math.max(0, html.search(/<body\b/i)));
  const title = textOf(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  const description = meta("description");
  const headings = [...body.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => ({ level: Number(m[1]), text: textOf(m[2]) }));
  const h1 = headings.filter((h) => h.level === 1);
  const skipped = headings.find((h, i) => i > 0 && h.level > headings[i - 1].level + 1);
  const noAlt = [...body.matchAll(/<img\b[^>]*>/gi)].map((m) => attributes(m[0])).filter((a) => !("alt" in a)).length;
  const local = (url) => {
    try {
      return new URL(url, canonical || "https://page.invalid").pathname;
    } catch {
      return "";
    }
  };
  const image = meta("og:image");
  const data = structuredData(html);
  const about = data.find((d) => d && ["Article", "TechArticle", "BlogPosting", "CreativeWork", "Person", "ProfilePage", "WebSite", "WebPage"].some((t) => [d["@type"]].flat().includes(t)));
  const summary = plainSummary(body);
  const words = wordsOf(textOf(body));
  const listed = llms.split("\n").find((line) => canonical && line.includes(`(${canonical})`)) ?? "";
  const blocked = /^\s*disallow:\s*\/\s*$/im.test(robots);
  const check = (name, ok, found = "") => ({ name, ok: Boolean(ok), found: String(found) });
  return {
    seo: [
      check("title of 10 to 65 characters", title.length >= 10 && title.length <= 65, `${title.length} characters`),
      check("description of 50 to 160 characters", description.length >= 50 && description.length <= 160, `${description.length} characters`),
      check("one h1", h1.length === 1 && h1[0].text, `${h1.length}`),
      check("heading levels in order", headings.length > 0 && !skipped, skipped ? `"${skipped.text.slice(0, 40)}" skips a level` : `${headings.length} headings`),
      check("canonical link to itself", /^https:\/\//.test(canonical) && local(canonical) === path, canonical || "none"),
      check("in the sitemap", canonical && sitemap.includes(`<loc>${canonical}</loc>`), canonical ? "" : "no canonical link to look for"),
      check("indexable", !/noindex/i.test(meta("robots")) && !blocked, blocked ? "robots.txt blocks the site" : meta("robots") || "not blocked"),
      check("social title, description and address", meta("og:title") && meta("og:description") && meta("og:url")),
      check("social preview image that exists", image && exists(local(image)), image || "none"),
      check("language named", /<html\b[^>]*\slang=/i.test(html)),
      check("every image has alt text", noAlt === 0, noAlt ? `${noAlt} without` : ""),
    ],
    ai: [
      check("structured data that says what it is and who made it", about && !data.includes(null) && (about.author || about.creator || about.name), data.includes(null) ? "a block is not valid JSON" : about ? [about["@type"]].flat().join() : "none"),
      check("plain summary of 40 to 150 words", wordsOf(summary) >= 40 && wordsOf(summary) <= 150, summary ? `${wordsOf(summary)} words` : "none"),
      check("at least 150 words readable without a script", words >= 150, `${words} words`),
      check("in llms.txt, with a sentence about it", wordsOf(listed.split("):")[1] ?? "") >= 5, listed ? "listed" : "not listed"),
      check("AI crawlers allowed", !blocked && !/user-agent:\s*(?:GPTBot|ClaudeBot|PerplexityBot|Google-Extended)[\s\S]*?disallow:\s*\/\s*$/im.test(robots)),
    ],
  };
}

export const share = (checks) => Math.round((checks.filter((c) => c.ok).length / checks.length) * 100);

/** Every page of a built site as { path, seo, ai }. */
export function auditSite(dir, only = []) {
  const root = resolve(dir);
  const read = (name) => (existsSync(join(root, name)) ? readFileSync(join(root, name), "utf8") : "");
  const pages = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith("index.html"))
    .map((f) => `/${f.split(sep).join("/").replace(/index\.html$/, "")}`)
    .sort();
  for (const p of only) if (!pages.includes(p)) throw new Error(`No page ${p} in ${root}. Pages: ${pages.join(", ")}`);
  const site = { sitemap: read("sitemap.xml"), llms: read("llms.txt"), robots: read("robots.txt"), exists: (p) => existsSync(join(root, p)) };
  return pages.filter((p) => !only.length || only.includes(p)).map((path) => ({ path, ...auditPage(read(join(path, "index.html")), { ...site, path }) }));
}

function main() {
  const o = { dir: "dist", page: [], json: false };
  for (let argv = process.argv.slice(2), i = 0; i < argv.length; i++) {
    if (argv[i] === "--json") o.json = true;
    else if (argv[i] === "--dir" && argv[i + 1]) o.dir = argv[++i];
    else if (argv[i] === "--page" && argv[i + 1]) o.page.push(argv[++i]);
    else throw new Error(`Unknown argument: ${argv[i]}. Usage: check-findable.mjs [--dir dist] [--page </page/>]... [--json]`);
  }
  const pages = auditSite(o.dir, o.page);
  if (o.json) console.log(JSON.stringify(pages, null, 2));
  else {
    for (const p of pages) {
      console.log(`${p.path}  SEO ${share(p.seo)}%, AI readiness ${share(p.ai)}%`);
      for (const c of [...p.seo, ...p.ai].filter((x) => !x.ok)) console.log(`  missing: ${c.name}${c.found ? ` (${c.found})` : ""}`);
    }
  }
  if (o.page.length && pages.some((p) => [...p.seo, ...p.ai].some((c) => !c.ok))) process.exit(1);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  }
}
