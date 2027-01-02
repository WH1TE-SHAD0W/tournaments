#!/usr/bin/env node
// What a design job needs on this machine, and what is missing (FAC-002: any tool, any machine).
//   node factory/scripts/design-tools.mjs            what is there, what is missing, who can put it right
//   node factory/scripts/design-tools.mjs --install  installs what needs no permission: WebKit, once its host is allowed
//   node factory/scripts/design-tools.mjs --json     the same as data, for the hook that runs when a design agent is started
// It asks nobody by itself and allows nothing by itself: a site is allowed by the person, once for each environment.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Every site a design job may need, and what stays undone without it. */
export const SITES = [
  { host: "registry.npmjs.org", for: "packages and fonts", must: true },
  { host: "raw.githubusercontent.com", for: "logos from the icon collections" },
  { host: "cdn.playwright.dev", for: "WebKit, to try a page as an iPhone shows it" },
  { host: "dl.polyhaven.org", for: "free light and textures, when something must look real", only: "real" },
  { host: "api.polyhaven.com", for: "free light and textures, when something must look real", only: "real" },
  { host: "generativelanguage.googleapis.com", for: "generated pictures (needs a key as well)", only: "generated" },
];
export const WEBKIT = [process.env.PW_WEBKIT, "/opt/pw-webkit", join(homedir(), ".cache/pw-webkit")].filter(Boolean);
/** Libraries that WebKit needs on Debian and Ubuntu and that a small image lacks. */
const LIBS = "libgtk-4-1 libgraphene-1.0-0 libevent-2.1-7t64 libgstreamer-gl1.0-0 libgstreamer-plugins-bad1.0-0 libavif16 libwayland-server0 libmanette-0.2-0 libenchant-2-2 libsecret-1-0 libgles2";

export function playwright() {
  const from = [import.meta.url, join(process.cwd(), "x.js"), "/opt/node-tools/x.js"];
  for (const f of from) try { return dirname(createRequire(f).resolve("playwright/package.json")); } catch {}
  const root = spawnSync("npm", ["root", "-g"], { encoding: "utf8" }).stdout?.trim();
  return root && existsSync(join(root, "playwright/package.json")) ? join(root, "playwright") : null;
}
const starts = (dir, browser, path) => spawnSync(process.execPath, ["-e", `require(${JSON.stringify(dir)}).${browser}.launch().then((b)=>b.close())`], { timeout: 30000, env: { ...process.env, ...(path ? { PLAYWRIGHT_BROWSERS_PATH: path } : {}) } }).status === 0;
export const webkitAt = (dir) => (dir && WEBKIT.find((p) => existsSync(p) && starts(dir, "webkit", p))) || null;
/** curl, because it uses the machine's proxy and certificates; without it nothing is said about the site. */
export function reach(host) {
  const r = spawnSync("curl", ["-s", "-o", process.platform === "win32" ? "NUL" : "/dev/null", "-m", "8", "-w", "%{http_code}", `https://${host}/`], { encoding: "utf8" });
  return r.error ? null : r.stdout !== "000";
}

/** The parts of the report from what was found. Pure, so that it can be tested. */
export function report({ playwright: pw, chromium, webkit, sites, blender }) {
  const missing = [], optional = [];
  if (!pw) missing.push({ what: "Playwright", how: "npm install -g playwright, then npx playwright install chromium" });
  else if (!chromium) missing.push({ what: "Chromium for Playwright", how: "npx playwright install chromium" });
  const blocked = sites.filter((s) => s.open === false);
  const allow = blocked.filter((s) => !s.only).map((s) => s.host);
  if (pw && !webkit) optional.push({ what: "Safari's engine (WebKit)", why: "without it no page is tried as an iPhone shows it", how: allow.includes("cdn.playwright.dev") ? "allow the site cdn.playwright.dev, then node factory/scripts/design-tools.mjs --install" : "node factory/scripts/design-tools.mjs --install" });
  if (!blender) optional.push({ what: "Blender", why: "only for things that must look real", how: "node factory/scripts/blender.mjs setup" });
  const later = blocked.filter((s) => s.only).map((s) => s.host);
  return { ready: !missing.length, missing, optional, allow, later, why: Object.fromEntries(blocked.map((s) => [s.host, s.for])) };
}
/** What the session that starts a design agent is told. Empty when there is nothing to ask. */
export function ask(r) {
  const webkit = r.optional.find((o) => o.what.startsWith("Safari"));
  if (r.ready && !r.allow.length && !webkit) return "";
  const lines = [...r.missing.map((m) => `- missing: ${m.what}. ${m.how}`), ...(webkit ? [`- missing: ${webkit.what}, ${webkit.why}. ${webkit.how}`] : []), ...r.allow.map((h) => `- not allowed: ${h} (${r.why[h]})`)];
  return `This environment lacks something that design work needs:\n${lines.join("\n")}\n${r.allow.length ? `Ask the person once to allow these sites, in the way this tool has for it (in a Claude Code cloud session: update_environment with add_allowed_hosts ${JSON.stringify(r.allow)}); it holds for every later session in the same environment. ` : ""}Then install what needs no permission. If the person says no, go on without it and say in the report what was not checked.`;
}

export function look() {
  const pw = playwright();
  return report({
    playwright: pw, chromium: !!pw && starts(pw, "chromium"), webkit: webkitAt(pw), sites: SITES.map((s) => ({ ...s, open: reach(s.host) })),
    blender: spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "blender.mjs"), "where"], { timeout: 20000 }).status === 0,
  });
}

function install() {
  const pw = playwright();
  if (!pw) throw new Error("Playwright isn't installed");
  if (webkitAt(pw)) return console.log(`WebKit is there: ${webkitAt(pw)}`);
  const to = process.env.PW_WEBKIT ?? (process.getuid?.() === 0 ? "/opt/pw-webkit" : join(homedir(), ".cache/pw-webkit"));
  mkdirSync(to, { recursive: true });
  spawnSync(process.execPath, [join(pw, "cli.js"), "install", "webkit"], { stdio: "inherit", env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: to } });
  if (!starts(pw, "webkit", to) && process.getuid?.() === 0 && existsSync("/usr/bin/apt-get")) {
    spawnSync("apt-get", ["update", "-qq"], { stdio: "ignore" });
    spawnSync("apt-get", ["install", "-y", "-qq", "--no-install-recommends", ...LIBS.split(" ")], { stdio: "ignore", env: { ...process.env, DEBIAN_FRONTEND: "noninteractive" } });
  }
  if (!starts(pw, "webkit", to)) throw new Error(`WebKit is in ${to} but doesn't start: it needs system libraries (${LIBS})`);
  console.log(`WebKit installed: ${to}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    if (process.argv.includes("--help")) console.log("Usage: node factory/scripts/design-tools.mjs [--install | --json]");
    else if (process.argv.includes("--install")) install();
    else {
      const r = look();
      if (process.argv.includes("--json")) console.log(JSON.stringify(r));
      else {
        console.log(ask(r) || "Everything that design work needs is here.");
        for (const o of r.optional.filter((x) => !x.what.startsWith("Safari"))) console.log(`Not here, ${o.why}: ${o.what}. ${o.how}`);
        if (r.later.length) console.log(`Not allowed, needed only for some jobs: ${r.later.map((h) => `${h} (${r.why[h]})`).join(", ")}`);
      }
      process.exitCode = r.ready ? 0 : 1;
    }
  } catch (e) { console.error(e.message); process.exitCode = 2; }
}
