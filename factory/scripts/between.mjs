#!/usr/bin/env node
// The way from one state to the next, for the eye: films what happens after the last press of every state and puts the films below each other.
// States are looked at when they rest; what goes through something, sinks through a floor or flashes up on the way is seen by nobody.
// The script judges nothing: a row in which something moves wrongly has to be seen.
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differs, grids, known, loadPlaywright, rest, serve, step as take } from "./built-site.mjs";

const HELP = `Usage: node factory/scripts/between.mjs --out <folder> [options]

  --dir <folder>      the built site (default dist)
  --checks <file>     checks.json, as check-craft.mjs takes its states: { "paths": ["/"], "states": ["#start", "#start > wait:4000 > #stop"] }
  --path, --do        or a page and the steps to a state; can be repeated
  --sizes <list>      default 390x844,1280x800
  --for <ms>          how long to film after the last press (default 2400)

Name every ending and every way back among the states: stop, leave, lose, undo, change. Writes between-<size>-<n>.jpg, a row for each
state with the pictures in which something had changed, and prints the rows in which nothing moved.`;
const PER_SHEET = 8, FRAMES = 12;

export function parseArgs(argv) {
  const o = { dir: "dist", paths: [], states: [], sizes: ["390x844", "1280x800"], for: 2400 };
  for (let i = 0; i < argv.length; i += 2) {
    const [a, v] = [argv[i], argv[i + 1]];
    if (a === "--help") return { help: true };
    if (!/^--(dir|out|checks|path|do|sizes|for)$/.test(a) || v === undefined) throw new Error(`Unknown or without a value: ${a}. See --help.`);
    if (a === "--path") o.paths.push(v); else if (a === "--do") o.states.push(v); else o[a.slice(2)] = a === "--sizes" ? v.split(",") : a === "--for" ? Number(v) : v;
  }
  if (!o.out) throw new Error("--out <folder> is required");
  if (o.checks) { const c = JSON.parse(readFileSync(o.checks, "utf8")); o.paths.push(...(c.paths ?? c.pages ?? [])); o.states.push(...(c.states ?? []).map((s) => s.do ?? s)); }
  if (!o.states.length) throw new Error("No states: --do or --checks");
  return { ...o, paths: o.paths.length ? [...new Set(o.paths)] : ["/"] };
}
/** The pictures worth showing: the first, each that differs from the one shown before, and the last. At most `most`, spread evenly. */
export function worth(cells, most = FRAMES) {
  const keep = cells.map((_, i) => i).filter((i, k, all) => i === 0 || differs(cells[all[k - 1]], cells[i]) >= 1);
  if (keep.at(-1) !== cells.length - 1) keep.push(cells.length - 1);
  return keep.length <= most ? keep : Array.from({ length: most }, (_, k) => keep[Math.round((k * (keep.length - 1)) / (most - 1))]);
}

export async function between(o) {
  for (const p of o.paths) known(o.dir, p);
  const site = await serve(o.dir), browser = await loadPlaywright().chromium.launch({ args: ["--enable-unsafe-swiftshader"] }), ours = await browser.newPage(), said = [];
  mkdirSync(o.out, { recursive: true });
  try {
    for (const size of o.sizes) {
      const [width, height] = size.split("x").map(Number), todo = o.states.map((s, n) => ({ s, n })), rows = [];
      const film = async ({ s, n }) => {
        const steps = s.split(/\s+>\s+/), last = steps.findLastIndex((x) => !/^wait:/.test(x));
        for (const path of o.paths) {
          const page = await browser.newPage({ viewport: { width, height } });
          try {
            await page.route((u) => u.origin !== site.origin && u.protocol.startsWith("http"), (r) => r.abort());
            await page.goto(site.origin + path, { waitUntil: "load" });
            await rest(page, { quiet: 500, most: 2500 });
            let there = last >= 0;
            for (const x of steps.slice(0, Math.max(last, 0))) there &&= await take(page, x, 3000, true);
            if (!there || !(await page.locator(steps[last].replace(/^type:(.+)=[^=]*$/, "$1")).count())) continue;
            const shots = [], shot = async () => shots.push(`data:image/jpeg;base64,${(await page.screenshot({ type: "jpeg", quality: 70 })).toString("base64")}`);
            await shot();
            // Without waiting for rest: the way there is what is filmed.
            const type = /^type:(.+)=([^=]*)$/.exec(steps[last]), at = page.locator(type?.[1] ?? steps[last]).locator("visible=true").first();
            if (!(await (type ? at.fill(type[2], { timeout: 3000 }) : at.click({ timeout: 3000 })).then(() => true, () => false))) continue;
            for (const start = Date.now(); Date.now() - start < o.for; ) await shot();
            const keep = worth(await ours.evaluate(grids, shots));
            return rows.push({ n, name: `${path} ${s}`, moved: keep.length > 2, pictures: keep.map((i) => shots[i]) });
          } finally { await page.close(); }
        }
        said.push(`${size}: not reached: ${s}`);
      };
      await Promise.all([0, 1].map(async () => { while (todo.length) await film(todo.shift()); }));
      const moving = rows.filter((r) => r.moved).sort((a, b) => a.n - b.n), wide = width > height ? 230 : 116;
      for (let k = 0; k * PER_SHEET < moving.length; k++) {
        const sheet = await browser.newPage({ viewport: { width: wide * (width > height ? 6 : FRAMES) + 16, height: 600 } });
        await sheet.setContent(`<style>body{margin:8px;font:13px sans-serif}p{margin:10px 0 3px}div{display:flex;flex-wrap:wrap}img{width:${wide - 4}px;margin:0 4px 4px 0}</style>${moving.slice(k * PER_SHEET, (k + 1) * PER_SHEET).map((r) => `<p>${r.name.replace(/</g, "&lt;")}</p><div>${r.pictures.map((p) => `<img src="${p}">`).join("")}</div>`).join("")}`);
        await sheet.screenshot({ path: join(o.out, `between-${size}-${k + 1}.jpg`), type: "jpeg", quality: 80, fullPage: true });
        await sheet.close();
      }
      said.push(`${size}: ${moving.length} ways in ${Math.ceil(moving.length / PER_SHEET)} sheets`, ...rows.filter((r) => !r.moved).map((r) => `${size}: nothing moved: ${r.name}`));
    }
  } finally { await browser.close(); site.close(); }
  return said;
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) (async () => {
  const o = parseArgs(process.argv.slice(2));
  console.log(o.help ? HELP : (await between(o)).join("\n"));
})().catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
