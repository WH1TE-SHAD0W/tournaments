#!/usr/bin/env node
// Pre-review static guardrails (AGENTS.md §3 & working rules):
// 1. Forbid dangerouslySetInnerHTML / innerHTML in app/package source files.
// 2. Flag hard-coded Slovak UI strings (diacritics) in apps/web/src/ outside locales/sk/.
// 3. Fail if package.json is modified in the branch diff without pnpm-lock.yaml.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");

const CODE_EXT_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const INNER_HTML_RE = /\b(dangerouslySetInnerHTML|innerHTML)\b/;
const SLOVAK_DIACRITIC_RE = /[áäčďéíĺľňóôŕšťúýžÁÄČĎÉÍĹĽŇÓÔŔŠŤÚÝŽ]/;

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      walk(full, out);
    } else if (CODE_EXT_RE.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

export function checkInnerHtml(root = ROOT) {
  const dirs = [
    join(root, "apps", "web", "src"),
    join(root, "apps", "server", "src"),
    join(root, "packages", "rules", "src"),
  ];
  const violations = [];
  for (const dir of dirs) {
    for (const file of walk(dir)) {
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (INNER_HTML_RE.test(line)) {
          violations.push(`${relative(root, file)}:${idx + 1}: forbidden dangerouslySetInnerHTML/innerHTML`);
        }
      });
    }
  }
  return violations;
}

export function checkSlovakStringsOutsideLocales(root = ROOT) {
  const webSrc = join(root, "apps", "web", "src");
  const localesSk = join(webSrc, "locales", "sk");
  const violations = [];
  for (const file of walk(webSrc)) {
    if (file.startsWith(localesSk)) continue;
    if (/\.test\.(ts|tsx|js|jsx)$/.test(file) || file.includes("__tests__")) continue;
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
      if (SLOVAK_DIACRITIC_RE.test(line)) {
        violations.push(`${relative(root, file)}:${idx + 1}: hard-coded Slovak string outside locales/sk/`);
      }
    });
  }
  return violations;
}

export function checkLockfileSync(root = ROOT) {
  const res = spawnSync("git", ["diff", "--name-only", "main...HEAD"], { cwd: root, encoding: "utf8" });
  if (res.status !== 0) return [];
  const changed = res.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const pkgChanged = changed.some((f) => f === "package.json" || f.endsWith("/package.json"));
  const lockChanged = changed.includes("pnpm-lock.yaml");
  if (pkgChanged && !lockChanged) {
    return ["package.json modified without a corresponding pnpm-lock.yaml update"];
  }
  return [];
}

function main() {
  const errors = [
    ...checkInnerHtml(),
    ...checkSlovakStringsOutsideLocales(),
    ...checkLockfileSync(),
  ];
  if (errors.length > 0) {
    for (const err of errors) {
      process.stderr.write(`STATIC GUARD FAIL: ${err}\n`);
    }
    process.exit(1);
  }
  process.stdout.write("check-static-guards: ok\n");
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
