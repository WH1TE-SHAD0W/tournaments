#!/usr/bin/env node
// FAC-002: every delivered requirement is proven by a test that names it.
//
// Reads `docs/specs/*.md` and the titles of the repository's tests at run time (never a snapshot),
// then:
//   - fails when a requirement marked `implemented` has no test whose title names its ID, unless the
//     allowlist (`factory/scripts/requirement-tests-allowlist.json`) lists it with a reason;
//   - fails when a test title names a requirement ID that no spec defines;
//   - lists, without failing, requirement IDs named by a test while their spec does not mark them
//     `implemented` (a test may name a requirement it does not deliver; owner's note on #141).
//
// A test title is the first argument of `it`, `test`, `describe` or `bench` (with modifiers such as
// `.skip`, `.only`, `.each(...)`) in `**/*.test.{ts,tsx,mjs}` and any script under `e2e/` or `load/`.
//
// Usage: node factory/scripts/check-requirement-tests.mjs [--root <dir>]
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSpecs } from "./gather-ticket.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, "../..");
export const ALLOWLIST_PATH = "factory/scripts/requirement-tests-allowlist.json";

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  "playwright-report",
  "test-results",
  ".claude",
  ".opencode",
  ".agents",
  "design",
  "context",
]);
const TEST_FILE_RE = /\.test\.(?:ts|tsx|mts|cts|js|mjs|cjs|jsx)$/;
const SCRIPT_FILE_RE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs|jsx)$/;
const TEST_DIRS = new Set(["e2e", "load"]);
const TEST_FN_RE = /(it|test|describe|bench)((?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*\(/y;
const ID_SHAPE = "[A-Z][A-Z0-9]{2,3}-\\d{3}";

/**
 * Lists test files under rootDir: `*.test.*` anywhere, and every script under a top-level `e2e/` or
 * `load/` folder. Paths are relative, with forward slashes, sorted.
 * @param {string} rootDir
 * @returns {string[]}
 */
export function findTestFiles(rootDir) {
  const found = [];
  const walk = (dir, underTestDir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const isTopTestDir = dir === rootDir && TEST_DIRS.has(entry.name);
        walk(join(dir, entry.name), underTestDir || isTopTestDir);
      } else if (entry.isFile()) {
        if (TEST_FILE_RE.test(entry.name) || (underTestDir && SCRIPT_FILE_RE.test(entry.name))) {
          found.push(relative(rootDir, join(dir, entry.name)).split(sep).join("/"));
        }
      }
    }
  };
  walk(rootDir, false);
  return found.sort();
}

// Index just after a string literal, comment or nothing at i; used to skip over code safely.
function skipToken(src, i) {
  const ch = src[i];
  if (ch === "/" && src[i + 1] === "/") {
    const end = src.indexOf("\n", i);
    return end === -1 ? src.length : end;
  }
  if (ch === "/" && src[i + 1] === "*") {
    const end = src.indexOf("*/", i + 2);
    return end === -1 ? src.length : end + 2;
  }
  if (ch === '"' || ch === "'" || ch === "`") {
    return readString(src, i).end;
  }
  return i + 1;
}

/**
 * Reads the string literal starting at index i (quote at i). Template expressions are kept as raw text.
 * @returns {{ value: string, end: number }}
 */
function readString(src, i) {
  const quote = src[i];
  let j = i + 1;
  let value = "";
  while (j < src.length) {
    const ch = src[j];
    if (ch === "\\") {
      value += src.slice(j, j + 2);
      j += 2;
      continue;
    }
    if (ch === quote) return { value, end: j + 1 };
    if (quote !== "`" && ch === "\n") return { value, end: j };
    if (quote === "`" && ch === "$" && src[j + 1] === "{") {
      let depth = 1;
      let k = j + 2;
      while (k < src.length && depth > 0) {
        if (src[k] === "{") depth += 1;
        else if (src[k] === "}") depth -= 1;
        if (depth === 0) break;
        k = skipToken(src, k);
      }
      value += src.slice(j, k + 1);
      j = k + 1;
      continue;
    }
    value += ch;
    j += 1;
  }
  return { value, end: j };
}

function skipSpaceAndComments(src, i) {
  let j = i;
  for (;;) {
    while (j < src.length && /\s/.test(src[j])) j += 1;
    if (src[j] === "/" && (src[j + 1] === "/" || src[j + 1] === "*")) {
      j = skipToken(src, j);
      continue;
    }
    return j;
  }
}

// Index just after the parenthesis that closes the one at index i.
function skipBalanced(src, i) {
  let depth = 0;
  let j = i;
  while (j < src.length) {
    const ch = src[j];
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return j + 1;
    }
    j = ch === "(" || ch === ")" ? j + 1 : skipToken(src, j);
  }
  return j;
}

/**
 * Extracts the titles of the tests and suites declared in a source file.
 * @param {string} source
 * @returns {{ title: string, line: number }[]}
 */
export function extractTestTitles(source) {
  const titles = [];
  let line = 1;
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const startsComment = ch === "/" && (source[i + 1] === "/" || source[i + 1] === "*");
    if (startsComment || ch === '"' || ch === "'" || ch === "`") {
      const end = skipToken(source, i);
      line += countNewlines(source, i, end);
      i = end;
      continue;
    }
    if (ch === "\n") line += 1;
    const before = source[i - 1];
    if ("itdb".includes(ch) && !(before && /[\w$.]/.test(before))) {
      TEST_FN_RE.lastIndex = i;
      const match = TEST_FN_RE.exec(source);
      if (match) {
        const title = readTitle(source, match);
        if (title !== null) titles.push({ title, line });
      }
    }
    i += 1;
  }
  return titles;
}

function countNewlines(src, from, to) {
  let n = 0;
  for (let k = from; k < to; k += 1) if (src[k] === "\n") n += 1;
  return n;
}

// The title literal of a matched test call, or null when its first argument is not a string literal.
function readTitle(source, match) {
  let pos = match.index + match[0].length - 1; // at "("
  const modifiers = match[2].replace(/\s/g, "").split(".").filter(Boolean);
  if (modifiers.includes("each") || modifiers.includes("for")) {
    pos = skipSpaceAndComments(source, skipBalanced(source, pos));
    if (source[pos] !== "(") return null;
  }
  const start = skipSpaceAndComments(source, pos + 1);
  const quote = source[start];
  if (quote !== '"' && quote !== "'" && quote !== "`") return null;
  return readString(source, start).value;
}

/**
 * Requirement IDs named in a title. Only IDs whose prefix is one the specs use count, so names such as
 * "SHA-256" or "ISO-8601" are not mistaken for requirements.
 * @param {string} title
 * @param {Set<string>} prefixes
 */
export function idsInTitle(title, prefixes) {
  const ids = new Set();
  for (const m of title.matchAll(new RegExp(`(?<![A-Za-z0-9])(${ID_SHAPE})(?![0-9])`, "g"))) {
    if (prefixes.has(m[1].split("-")[0])) ids.add(m[1]);
  }
  return [...ids];
}

/**
 * Reads the allowlist: `{ "entries": [{ "id": "XXX-000", "reason": "..." }] }`.
 * @param {string} rootDir
 * @returns {{ entries: Map<string, string>, errors: string[] }}
 */
export function loadAllowlist(rootDir) {
  const path = join(rootDir, ALLOWLIST_PATH);
  const entries = new Map();
  const errors = [];
  if (!existsSync(path)) return { entries, errors };
  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { entries, errors: [`${ALLOWLIST_PATH}: not valid JSON (${error.message})`] };
  }
  if (!data || !Array.isArray(data.entries)) {
    return { entries, errors: [`${ALLOWLIST_PATH}: expected an object with an "entries" array`] };
  }
  for (const [index, entry] of data.entries.entries()) {
    const id = entry && typeof entry.id === "string" ? entry.id : null;
    const reason = entry && typeof entry.reason === "string" ? entry.reason.trim() : "";
    if (!id || !new RegExp(`^${ID_SHAPE}$`).test(id)) {
      errors.push(`${ALLOWLIST_PATH}: entry ${index} has no valid "id"`);
      continue;
    }
    if (!reason) {
      errors.push(`${ALLOWLIST_PATH}: ${id} has no "reason"`);
      continue;
    }
    if (entries.has(id)) {
      errors.push(`${ALLOWLIST_PATH}: ${id} is listed twice`);
      continue;
    }
    entries.set(id, reason);
  }
  return { entries, errors };
}

/**
 * Runs the FAC-002 check against a repository root.
 * @param {string} [rootDir]
 */
export function checkRequirementTests(rootDir = DEFAULT_ROOT) {
  const specs = loadSpecs(join(rootDir, "docs", "specs"));
  const prefixes = new Set([...specs.keys()].map((id) => id.split("-")[0]));
  const statusOf = (entry) => (entry.status ?? "").split(/\s/)[0].toLowerCase();

  /** @type {Map<string, string[]>} id -> "file:line" where a test names it */
  const namedBy = new Map();
  const testFiles = findTestFiles(rootDir);
  for (const file of testFiles) {
    const source = readFileSync(join(rootDir, file), "utf8");
    for (const { title, line } of extractTestTitles(source)) {
      for (const id of idsInTitle(title, prefixes)) {
        if (!namedBy.has(id)) namedBy.set(id, []);
        namedBy.get(id).push(`${file}:${line}`);
      }
    }
  }

  const allowlist = loadAllowlist(rootDir);
  const implemented = [...specs.values()].filter((entry) => statusOf(entry) === "implemented");

  const missing = []; // delivered, no test, not allowlisted -> fails
  const allowed = []; // delivered, no test, allowlisted
  for (const entry of implemented) {
    if (namedBy.has(entry.id)) continue;
    const reason = allowlist.entries.get(entry.id);
    if (reason) allowed.push({ id: entry.id, file: entry.file, reason });
    else missing.push({ id: entry.id, file: entry.file });
  }

  const unknown = []; // named by a test, no spec defines it -> fails
  const undelivered = []; // named by a test, spec does not mark it implemented -> listed only
  for (const [id, where] of [...namedBy].sort(([a], [b]) => a.localeCompare(b))) {
    const entry = specs.get(id);
    if (!entry) unknown.push({ id, where });
    else if (statusOf(entry) !== "implemented") {
      undelivered.push({ id, file: entry.file, status: statusOf(entry) || "no status", where });
    }
  }

  // Allowlist entries that no longer apply: reported so the list shrinks, never a failure, because
  // a feature PR that adds the missing test cannot edit factory files.
  const staleAllowlist = [];
  for (const id of allowlist.entries.keys()) {
    const entry = specs.get(id);
    if (!entry) staleAllowlist.push({ id, why: "no spec defines it" });
    else if (statusOf(entry) !== "implemented") staleAllowlist.push({ id, why: `status is ${statusOf(entry) || "missing"}` });
    else if (namedBy.has(id)) staleAllowlist.push({ id, why: "a test names it now" });
  }

  return {
    ok: missing.length === 0 && unknown.length === 0 && allowlist.errors.length === 0,
    counts: {
      requirements: specs.size,
      implemented: implemented.length,
      testFiles: testFiles.length,
      namedIds: namedBy.size,
    },
    missing,
    allowed,
    unknown,
    undelivered,
    staleAllowlist,
    allowlistErrors: allowlist.errors,
  };
}

/** @param {ReturnType<typeof checkRequirementTests>} result */
export function formatReport(result) {
  const out = [];
  const { counts } = result;
  out.push(
    `FAC-002: ${counts.implemented} of ${counts.requirements} requirements are implemented; ` +
      `${counts.testFiles} test files name ${counts.namedIds} requirement IDs.`,
  );
  if (result.allowlistErrors.length > 0) {
    out.push("", "Allowlist errors:");
    for (const error of result.allowlistErrors) out.push(`  - ${error}`);
  }
  if (result.missing.length > 0) {
    out.push("", `Implemented requirements with no test naming them (${result.missing.length}):`);
    for (const { id, file } of result.missing) out.push(`  - ${id} (docs/specs/${file})`);
    out.push(
      `  Add a test whose title names the ID (it("${result.missing[0].id} AC1: ...")), or, for a`,
      `  requirement proven another way, an entry with a reason in ${ALLOWLIST_PATH}.`,
    );
  }
  if (result.unknown.length > 0) {
    out.push("", `Tests naming a requirement that no spec defines (${result.unknown.length}):`);
    for (const { id, where } of result.unknown) out.push(`  - ${id}: ${where.join(", ")}`);
  }
  if (result.allowed.length > 0) {
    out.push("", `Allowlisted, no test (${result.allowed.length}):`);
    for (const { id, file, reason } of result.allowed) out.push(`  - ${id} (docs/specs/${file}): ${reason}`);
  }
  if (result.undelivered.length > 0) {
    out.push("", `Named by a test but not implemented in its spec (${result.undelivered.length}, not a failure):`);
    for (const { id, file, status, where } of result.undelivered) {
      out.push(`  - ${id} (docs/specs/${file}, ${status}): ${where[0]}${where.length > 1 ? ` and ${where.length - 1} more` : ""}`);
    }
  }
  if (result.staleAllowlist.length > 0) {
    out.push("", `Allowlist entries that no longer apply (${result.staleAllowlist.length}, not a failure; remove them):`);
    for (const { id, why } of result.staleAllowlist) out.push(`  - ${id}: ${why}`);
  }
  out.push("", result.ok ? "OK" : "FAILED");
  return out.join("\n");
}

function parseArgs(argv) {
  let root = DEFAULT_ROOT;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root" && argv[i + 1]) {
      root = resolve(argv[i + 1]);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }
  return { root };
}

function main() {
  try {
    const { root } = parseArgs(process.argv.slice(2));
    const result = checkRequirementTests(root);
    console.log(formatReport(result));
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    console.error(`check-requirement-tests: ${error.message}`);
    process.exit(2);
  }
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
})();

if (isMain) {
  main();
}
