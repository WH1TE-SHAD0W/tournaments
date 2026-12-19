#!/usr/bin/env node
// Fails when an end-to-end test fakes our own server (#733).
//
// A file under e2e/ that intercepts an address under /api/ (`page.route`, `context.route`,
// `routeFromHAR`) answers with what its author expects, not what the server does; #712, #173,
// #196 and #222 passed CI that way while the real screen was broken. Fakes of other sites
// (Cloudflare Turnstile) stay allowed. Error states that are hard to cause on the real server
// belong in component tests. Not covered: a fake made by overriding `window.fetch` in
// `addInitScript`, or route helpers kept outside e2e/.
//
// Files that already did it are listed in factory/scripts/e2e-api-fakes.json. The list may only
// get shorter: an entry for a file that no longer fakes /api/ fails, and with `--base <git-ref>`
// an entry the base commit's list lacks fails too.
//
// Usage: node factory/scripts/check-e2e-fakes.mjs [--base <git-ref>]

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const LIST_PATH = "factory/scripts/e2e-api-fakes.json";

/** The first argument of each `.route(` / `.routeFromHAR(` call in `code`, as source text. */
export function routeMatchers(code) {
  const out = [];
  for (const m of code.matchAll(/\.route(?:FromHAR)?\s*\(/g)) {
    let i = m.index + m[0].length;
    let depth = 0;
    let quote = null;
    let inClass = false; // inside a regex character class, where `/` does not end the regex
    const start = i;
    for (; i < code.length; i++) {
      const c = code[i];
      if (quote) {
        if (c === "\\") i++;
        else if (quote === "/" && c === "[") inClass = true;
        else if (quote === "/" && c === "]") inClass = false;
        else if (c === quote && !inClass) quote = null;
        continue;
      }
      if (c === "'" || c === '"' || c === "`") quote = c;
      else if (c === "/" && /[(,=:!&|?]\s*$/.test(code.slice(Math.max(0, i - 40), i)) && code[i + 1] !== "/") quote = "/"; // regex literal
      else if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) {
        if (depth === 0) break;
        depth--;
      } else if (c === "," && depth === 0) break;
    }
    out.push(code.slice(start, i).trim());
  }
  return out;
}

const THIRD_PARTY_HOST = /:\/\/|\b[a-z0-9-]+\.(?:com|net|org|io|dev|sk)\b/i;

/**
 * Does this matcher reach our own server? A string literal does when it names `api` or is a catch-all
 * glob. Anything else (a variable, a predicate, a regex) does unless it names a third-party host,
 * since its reach cannot be read from the text.
 */
export function fakesApi(matcher) {
  if (/api/i.test(matcher)) return true;
  const literal = /^(['"`])((?:\\.|(?!\1).)*)\1$/s.exec(matcher);
  if (literal) return /^\/?\*+(\/\*+)?$/.test(literal[2]);
  return !THIRD_PARTY_HOST.test(matcher);
}

/** The e2e files (relative to `root`) that fake an address under /api/. */
export function findFakers(root) {
  const dir = path.join(root, "e2e");
  const found = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(full);
      } else if (/\.(m?[jt]sx?)$/.test(entry.name)) {
        const code = fs.readFileSync(full, "utf8");
        // `routeFromHAR` replays whatever the HAR recorded, our /api/ answers included.
        if (/\.routeFromHAR\s*\(/.test(code) || routeMatchers(code).some(fakesApi)) found.push(path.relative(root, full).split(path.sep).join("/"));
      }
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return found.sort();
}

/** Parses the exception list: `{ "about": "...", "files": ["e2e/x.spec.ts", ...] }`. */
export function parseList(text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data.files) || data.files.some((f) => typeof f !== "string")) {
    throw new Error(`${LIST_PATH}: "files" must be an array of paths`);
  }
  return data.files;
}

/** Compares the fakers found with the exception list (and the base commit's list, when given). */
export function check({ fakers, listed, baseListed = null }) {
  const errors = [];
  const listedSet = new Set(listed);
  for (const f of fakers) {
    if (!listedSet.has(f)) {
      errors.push(
        `${f} fakes an address under /api/. Test against the real server instead (observe with page.waitForResponse); ` +
          "put an error state that is hard to cause into a component test.",
      );
    }
  }
  const fakerSet = new Set(fakers);
  for (const f of listed) {
    if (!fakerSet.has(f)) errors.push(`${LIST_PATH} lists ${f}, which no longer fakes /api/: remove the entry.`);
  }
  if (baseListed) {
    const baseSet = new Set(baseListed);
    for (const f of listed) {
      if (!baseSet.has(f)) errors.push(`${LIST_PATH} gained ${f}; the list may only get shorter.`);
    }
  }
  return errors;
}

export function main(argv = process.argv.slice(2), root = repoRoot) {
  const baseIdx = argv.indexOf("--base");
  const baseRef = baseIdx >= 0 ? argv[baseIdx + 1] : null;
  if (baseIdx >= 0 && !baseRef) throw new Error("--base needs a git ref");
  const listed = parseList(fs.readFileSync(path.join(root, LIST_PATH), "utf8"));
  let baseListed = null;
  if (baseRef) {
    try {
      baseListed = parseList(execFileSync("git", ["show", `${baseRef}:${LIST_PATH}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    } catch (err) {
      // Only a base without the list yet (the PR that adds it) skips the shrink check; any other failure stops.
      if (!/does not exist in|exists on disk, but not in/.test(String(err.stderr ?? ""))) throw err;
      baseListed = null;
    }
  }
  return check({ fakers: findFakers(root), listed, baseListed });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = main();
  if (errors.length) {
    console.error("End-to-end tests fake our own server (#733):");
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log("No end-to-end test fakes an address under /api/ beyond the listed exceptions.");
}
