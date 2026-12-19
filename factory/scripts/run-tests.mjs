#!/usr/bin/env node
// Runs one package's Vitest suite and records the result for the exact commit it ran on (#772).
// Usage: node factory/scripts/run-tests.mjs <package>   (package = the directory name: server, web, rules)
//
// Only the known Windows worker crash is repeated: exit code 3221226505 with no failed test
// and no timeout. The test files Vitest named are then run once more, one at a time. Any other
// failure is "failed" and nothing is repeated. The record lives in the worktree's git folder, and
// check-branch.mjs refuses an app branch whose record is not a pass for its HEAD commit.
//
// Worktree noise is handled without a manual step (#946): a `routeTree.gen.ts` that Vitest rewrote
// with line-ending or end-of-line whitespace changes only is restored before the clean check and
// after the run; in a linked worktree, every missing `node_modules` folder is linked
// to the main checkout's; and a package with no `node_modules/vitest` gets a link to the root's.
//
// Each linked worktree tests against its own database (#948): `tournaments_<worktree folder>` on
// the server DATABASE_URL names, created when missing and passed to Vitest, so parallel worktrees
// never share one. A failed record with no failed test always states why: the file that failed to
// run or never reported, or the crash class.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { linkWorktreeDeps } from "./link-worktree-deps.mjs";

export const CRASH_EXIT_CODES = [3221226505, -1073740791]; // 0xC0000409, as unsigned and signed
export const RECORD_NAME = "run-tests.json";
const TEST_FILE = /[\w./\\-]+\.test\.[cm]?[jt]sx?/g;
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g"); // ESC [ ... m colour codes
export const ROUTE_TREE = "apps/web/src/routeTree.gen.ts";
const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, "../..");

export function isCrashExit(code) {
  return CRASH_EXIT_CODES.includes(code);
}

/** Vitest prints "Tests  2 failed | 10 passed (12)" when a test fails; the crash line of a file is not counted. */
export function hasOtherFailure(output) {
  return (
    /^\s*Tests\s+.*\b[1-9]\d* failed\b/m.test(output) ||
    /AssertionError|Test timed out|Hook timed out/.test(output)
  );
}

/** Test files Vitest named on a FAIL line that is not a single test (no " > " in the line). */
export function crashedFiles(output) {
  const files = new Set();
  for (const line of output.split(/\r?\n/)) {
    if (!/\bFAIL\b/.test(line) || line.includes(" > ")) continue;
    for (const match of line.matchAll(TEST_FILE)) files.add(match[0].replace(/\\/g, "/"));
  }
  return [...files];
}

/** Verbatim "Test Files" and "Tests" summary lines, or null when the run printed none. */
export function parseTotals(output) {
  const clean = output.replace(ANSI, "");
  const tests = /^\s*Tests\s+(.+)$/m.exec(clean);
  const files = /^\s*Test Files\s+(.+)$/m.exec(clean);
  if (!tests && !files) return null;
  return { testFiles: files ? files[1].trim() : null, tests: tests ? tests[1].trim() : null };
}

/**
 * Sorts one Vitest run into "passed", "failed" or "crash" (a crash that may be repeated).
 * @returns {{ result: "passed" | "failed" | "crash", files: string[], reason: string }}
 */
export function classify({ exitCode, output }) {
  if (exitCode === 0) return { result: "passed", files: [], reason: "" };
  if (!isCrashExit(exitCode)) {
    return { result: "failed", files: [], reason: `exit code ${exitCode}` };
  }
  if (hasOtherFailure(output)) {
    return { result: "failed", files: [], reason: "the worker crashed and a test also failed or timed out" };
  }
  const files = crashedFiles(output);
  if (files.length === 0) {
    return { result: "failed", files: [], reason: "the worker crashed but Vitest named no test file" };
  }
  return { result: "crash", files, reason: "" };
}

export function packageDir(root, pkg) {
  for (const parent of ["apps", "packages"]) {
    const dir = join(root, parent, pkg);
    if (existsSync(join(dir, "package.json"))) return dir;
  }
  throw new Error(`Unknown package "${pkg}": expected apps/<name> or packages/<name>`);
}

function defaultGit(cwd, args) {
  return spawnSync("git", args, { cwd, encoding: "utf8" });
}

function gitOut(cwd, args) {
  const res = defaultGit(cwd, args);
  if (res.error || res.status !== 0) {
    const detail = (res.stderr || res.stdout || res.error?.message || `exit ${res.status}`).trim();
    throw new Error(`git ${args.join(" ")} failed: ${detail}`);
  }
  return res.stdout.trim();
}

/**
 * Restores the generated route tree when its only change is line endings or end-of-line
 * whitespace, which Vitest's router plugin leaves behind in a worktree (#946). A real route change
 * is left in place, so the clean check still refuses it.
 * @returns {boolean} whether the file was restored
 */
export function restoreRouteTreeNoise(cwd, { log = () => {} } = {}) {
  if (!existsSync(join(cwd, ROUTE_TREE))) return false;
  const changed = defaultGit(cwd, ["diff", "--quiet", "--", ROUTE_TREE]);
  if (changed.status !== 1) return false;
  const real = defaultGit(cwd, ["diff", "--quiet", "--ignore-cr-at-eol", "--ignore-space-at-eol", "--", ROUTE_TREE]);
  if (real.status !== 0) return false;
  gitOut(cwd, ["checkout", "--", ROUTE_TREE]);
  log(`restored ${ROUTE_TREE} (line-ending changes only)`);
  return true;
}

const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

/**
 * This checkout, then the main checkout when this is a linked worktree. A linked worktree is told
 * apart by its own git folder differing from the common one, not by comparing paths, so a main
 * checkout reached through a link or with another drive-letter case is never taken for one.
 */
function rootCandidates(cwd) {
  const roots = [resolve(cwd)];
  const own = defaultGit(cwd, ["rev-parse", "--absolute-git-dir"]);
  const common = defaultGit(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (own.status === 0 && common.status === 0 && common.stdout.trim()) {
    if (real(own.stdout.trim()) !== real(common.stdout.trim())) roots.push(dirname(real(common.stdout.trim())));
  }
  return roots;
}

/**
 * Links `<pkg>/node_modules/vitest` to the root's Vitest when a fresh worktree has none (#946).
 * @returns {string | null} the linked target, or null when nothing was linked
 */
export function ensureVitestLink(pkgDir, roots, { log = () => {} } = {}) {
  const link = join(pkgDir, "node_modules", "vitest");
  if (existsSync(join(link, "vitest.mjs"))) return null;
  const found = roots.map((r) => join(r, "node_modules", "vitest")).find((t) => existsSync(join(t, "vitest.mjs")));
  if (!found) return null;
  // Link to the real folder: the package's node_modules may itself be a link into the main
  // checkout, and a link through this worktree's path would dangle once the worktree is removed.
  const target = realpathSync(found);
  let present = false;
  try {
    lstatSync(link);
    present = true;
  } catch {
    present = false;
  }
  if (present) {
    // Something is there but broken: leave it for a person, and say what to do.
    log(`${link} exists but has no vitest.mjs; remove it or run pnpm install`);
    return null;
  }
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
  log(`linked ${link} -> ${target}`);
  return target;
}

/**
 * In a linked worktree, links every missing `node_modules` folder (the root's and each package's,
 * since web tests import server code) to the main checkout's (link-worktree-deps.mjs), so a fresh
 * worktree needs no install (#946).
 * @returns {string[]} the folders linked
 */
export function linkMissingDeps(cwd, { log = () => {}, link = linkWorktreeDeps } = {}) {
  const [worktreeRoot, mainRoot] = rootCandidates(cwd);
  if (!mainRoot) return [];
  const { linked } = link({ worktreeRoot, mainRoot });
  for (const item of linked) log(`linked ${item.target} -> ${item.source}`);
  return linked.map((item) => item.target);
}

/**
 * The database a linked worktree tests against: `tournaments_<folder>` from the worktree folder's
 * name (#948). Null in the main checkout, which keeps the database it is given.
 */
export function worktreeDatabaseName(cwd) {
  const [worktreeRoot, mainRoot] = rootCandidates(cwd);
  if (!mainRoot) return null;
  const slug = basename(worktreeRoot)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `tournaments_${slug || "worktree"}`.slice(0, 63);
}

/** The same connection string with another database name. */
export function withDatabase(url, name) {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

// Run in apps/server, which has `pg`; the name is already limited to [a-z0-9_].
const ENSURE_DATABASE = `
import pg from "pg";
const client = new pg.Client({ connectionString: process.env.RUN_TESTS_ADMIN_URL });
await client.connect();
try {
  const name = process.env.RUN_TESTS_DB_NAME;
  const found = await client.query("select 1 from pg_database where datname = $1", [name]);
  if (found.rowCount === 0) await client.query('create database "' + name + '"');
  process.stdout.write(found.rowCount === 0 ? "created" : "exists");
} finally {
  await client.end();
}`;

/** Creates the database when it is missing. Returns "created" or "exists"; never prints the URL. */
export function defaultEnsureDatabase(serverDir, adminUrl, name) {
  if (!/^[a-z0-9_]{1,63}$/.test(name)) throw new Error(`Not a safe database name: ${name}`);
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", ENSURE_DATABASE], {
    cwd: serverDir,
    encoding: "utf8",
    env: { ...process.env, RUN_TESTS_ADMIN_URL: adminUrl, RUN_TESTS_DB_NAME: name },
  });
  if (res.error || res.status !== 0) {
    const line = (res.stderr || res.error?.message || `exit ${res.status}`)
      .split(/\r?\n/)
      .find((l) => /error/i.test(l)) ?? `exit ${res.status}`;
    throw new Error(`Could not create the test database ${name}: ${line.replace(/\w+:\/\/\S+/g, "<url>").trim()}`);
  }
  return res.stdout.trim();
}

const CRASH_CLASSES = [
  [/heap out of memory|ERR_WORKER_OUT_OF_MEMORY/i, "out of memory"],
  [/Worker exited unexpectedly|Worker terminated|ERR_IPC_CHANNEL_CLOSED/i, "a worker crash"],
  [/Unhandled (?:Rejection|Error)/i, "an unhandled error outside a test"],
  [/DATABASE_URL is not set|ECONNREFUSED|database .* does not exist/i, "no database"],
  [/Cannot find (?:package|module)|Failed to load/i, "a module that failed to load"],
  [/Timeout (?:starting|calling)|onTaskUpdate/i, "a Vitest timeout"],
];

export const REPORT_NAME = "run-tests-vitest.json";

/**
 * The test files Vitest's JSON report gives a result for, relative to the package folder, or null
 * when it wrote no report (the run was cut before its end). Vitest prints no line for a passed
 * file when its output is a pipe, so the report, not the output, says which files reported.
 */
export function readReport(reportFile, pkgDir) {
  if (!existsSync(reportFile)) return null;
  try {
    const report = JSON.parse(readFileSync(reportFile, "utf8"));
    return new Set(
      // Vitest writes real paths, so compare with the package's real path too.
      (report.testResults ?? []).map((r) => relative(real(pkgDir), String(r.name ?? "")).split(sep).join("/")),
    );
  } catch {
    return null;
  }
}

/**
 * Why a failed run failed when no test failed (#948): the files that failed to run or never
 * reported, and the crash class. Null when a test failed (its summary says why).
 * @param {string} output Vitest output without colour codes
 * @param {{ reported?: Set<string> | null, listFiles?: () => string[] }} [options] `reported` from
 *   readReport; `listFiles` gives the files Vitest would run and is called only when needed
 */
export function explainFailure(output, { reported = null, listFiles = () => [] } = {}) {
  if (/^\s*Tests\s+.*\b[1-9]\d* failed\b/m.test(output)) return null;
  const parts = [];
  const broken = crashedFiles(output);
  if (broken.length) parts.push(`${broken.join(", ")} failed to run`);
  else if (reported === null) parts.push("Vitest wrote no per-file report, so the run was cut before its end");
  else {
    let listed = [];
    try {
      listed = listFiles();
    } catch {
      listed = [];
    }
    const missing = listed.filter((f) => !reported.has(f));
    if (missing.length) {
      const shown = missing.slice(0, 3).join(", ") + (missing.length > 3 ? ` and ${missing.length - 3} more` : "");
      parts.push(`${shown} never reported`);
    }
  }
  const crash = CRASH_CLASSES.find(([re]) => re.test(output));
  if (crash) parts.push(`crash class: ${crash[1]}`);
  if (!parts.length) parts.push("the guard could not tell which file; read the Vitest output");
  return `no test failed, but ${parts.join("; ")}`;
}

/** The test files Vitest would run, relative to the package folder. */
export function defaultListFiles(pkgDir, env = process.env) {
  const bin = join(pkgDir, "node_modules", "vitest", "vitest.mjs");
  const res = spawnSync(process.execPath, [bin, "list", "--filesOnly"], { cwd: pkgDir, encoding: "utf8", env });
  if (res.status !== 0) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/\\/g, "/"))
    .filter((l) => /\.test\.[cm]?[jt]sx?$/.test(l));
}

/** Runs vitest in the package folder with node directly, so no shell is needed on Windows. */
export function defaultRunVitest(pkgDir, files, env = process.env, reportFile = null) {
  const bin = join(pkgDir, "node_modules", "vitest", "vitest.mjs");
  if (!existsSync(bin)) {
    throw new Error(`Vitest is not installed in ${pkgDir} (run pnpm install first)`);
  }
  const report = reportFile ? ["--reporter=default", "--reporter=json", `--outputFile.json=${reportFile}`] : [];
  const res = spawnSync(process.execPath, [bin, "run", ...report, ...files], {
    cwd: pkgDir,
    env,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  return { exitCode: res.status ?? (res.signal ? -1 : 1), output };
}

export function testRecordPath(dir) {
  return gitOut(dir, ["rev-parse", "--path-format=absolute", "--git-path", RECORD_NAME]);
}

export function readTestRecord(dir) {
  const file = testRecordPath(dir);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8"));
}

export function writeTestRecord(dir, record) {
  const file = testRecordPath(dir);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  return file;
}

/**
 * Runs the package's suite once; repeats only the files named after a known crash.
 * @param {{ cwd?: string, pkg: string, runVitest?: typeof defaultRunVitest, log?: (line: string) => void,
 *   env?: NodeJS.ProcessEnv, ensureDatabase?: typeof defaultEnsureDatabase, listFiles?: typeof defaultListFiles }} options
 */
export function runTests({
  cwd = DEFAULT_ROOT,
  pkg,
  runVitest = defaultRunVitest,
  log = () => {},
  env: baseEnv = process.env,
  ensureDatabase = defaultEnsureDatabase,
  listFiles = defaultListFiles,
}) {
  if (!pkg || String(pkg).trim() === "") throw new Error("Usage: node factory/scripts/run-tests.mjs <package>");
  const pkgDir = packageDir(cwd, pkg);
  restoreRouteTreeNoise(cwd, { log });
  linkMissingDeps(cwd, { log });
  ensureVitestLink(pkgDir, rootCandidates(cwd), { log });

  const dirty = gitOut(cwd, ["status", "--porcelain", "--untracked-files=no"]);
  if (dirty) {
    throw new Error(`Worktree ${cwd} has uncommitted tracked changes; commit them before running tests:\n${dirty}`);
  }
  const commit = gitOut(cwd, ["rev-parse", "HEAD"]);

  // One database per worktree (#948), on the server that DATABASE_URL names. Without the variable
  // nothing is invented: the tests then stop with their own message (#730).
  const env = { ...baseEnv };
  const database = env.DATABASE_URL?.trim() ? worktreeDatabaseName(cwd) : null;
  if (database) {
    const state = ensureDatabase(join(cwd, "apps", "server"), env.DATABASE_URL.trim(), database);
    env.DATABASE_URL = withDatabase(env.DATABASE_URL.trim(), database);
    log(`test database: ${database} (${state}; one per worktree)`);
  }

  const reportFile = gitOut(cwd, ["rev-parse", "--path-format=absolute", "--git-path", REPORT_NAME]);
  rmSync(reportFile, { force: true });
  const first = runVitest(pkgDir, [], env, reportFile);
  restoreRouteTreeNoise(cwd, { log });
  const firstClass = classify({ exitCode: first.exitCode, output: first.output.replace(ANSI, "") });
  const runs = [{ files: "all", exitCode: first.exitCode, result: firstClass.result }];
  let result = firstClass.result === "passed" ? "passed" : "failed";
  let reason = firstClass.reason;
  const repeatedFiles = [];

  if (firstClass.result === "crash") {
    result = "passed";
    for (const file of firstClass.files) {
      const again = runVitest(pkgDir, [file], env);
      restoreRouteTreeNoise(cwd, { log });
      const againClass = classify({ exitCode: again.exitCode, output: again.output.replace(ANSI, "") });
      runs.push({ files: file, exitCode: again.exitCode, result: againClass.result });
      if (againClass.result === "passed") {
        repeatedFiles.push(file);
      } else if (againClass.result === "crash") {
        result = "not-proven";
        reason = `${file} crashed again when run alone`;
        break;
      } else {
        result = "failed";
        reason = againClass.reason;
        break;
      }
    }
    if (result === "passed" && repeatedFiles.length === 0) {
      result = "failed";
      reason = "no file was repeated";
    }
  }

  // A failed record never stands without a reason that names the file or the crash (#948).
  if (result === "failed" && runs.length === 1) {
    const why = explainFailure(first.output.replace(ANSI, ""), {
      reported: readReport(reportFile, pkgDir),
      listFiles: () => listFiles(pkgDir, env),
    });
    if (why) reason = `${why} (${reason})`;
  }

  const record = {
    commit,
    package: pkg,
    database,
    result,
    reason,
    totals: parseTotals(first.output),
    repeatedFiles,
    runs,
    recordedAt: new Date().toISOString(),
  };
  writeTestRecord(cwd, record);
  return record;
}

export function summaryLine(record) {
  const repeated = record.repeatedFiles.length > 0 ? `, ${record.repeatedFiles.length} file(s) repeated after a crash` : "";
  const reason = record.reason ? ` (${record.reason})` : "";
  return `${record.result}${repeated} for ${record.commit} in ${record.package}${reason}`;
}

function main() {
  const record = runTests({
    cwd: process.cwd(),
    pkg: process.argv[2],
    log: (line) => process.stdout.write(`${line}\n`),
  });
  process.stdout.write(`RESULT: ${summaryLine(record)}\n`);
  if (record.totals?.testFiles) process.stdout.write(`${record.totals.testFiles}\n`);
  if (record.totals?.tests) process.stdout.write(`${record.totals.tests}\n`);
  for (const file of record.repeatedFiles) process.stdout.write(`repeated alone: ${file}\n`);
  if (record.result !== "passed" && record.reason) process.stdout.write(`REASON: ${record.reason}\n`);
  if (record.result !== "passed") process.exit(1);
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
  try {
    main();
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}
