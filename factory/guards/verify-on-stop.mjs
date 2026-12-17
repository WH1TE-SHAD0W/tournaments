// End-of-turn check (`verify-on-stop: true`): translation of the workshop's agentStop `dotnet test` hook.
// Runs only when apps/ or packages/ have uncommitted changes and the workspace is scaffolded (a root
// package.json). On failure it exits 2 so the agent is told to keep working; `stop_hook_active`
// prevents an endless loop.
//
// It verifies the checkout the session works in: the git top level of the hook input's `cwd`
// (a worktree under .claude/worktrees/ is its own checkout), not $CLAUDE_PROJECT_DIR, which is
// the main checkout.
//
// Each run is remembered: a fingerprint of the checked state (HEAD, the uncommitted and untracked
// content in apps/ and packages/, and whether DATABASE_URL is set, never its value) and the outcome,
// kept in the worktree's git folder. The same fingerprint as last time is not checked again. A
// failure caused by a missing or unreachable database is reported as "not verified" and does not
// send the agent back to work. The two checks share one time budget below the hook's 180 seconds.
// `VERIFY_ON_STOP_PNPM` replaces the `pnpm` command (selftest only).
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readInput, keepWorking } from "./lib.mjs";

const BUDGET_MS = 150_000;
const PNPM = process.env.VERIFY_ON_STOP_PNPM || "pnpm";

const input = await readInput();
if (input.stopActive) process.exit(0);

const start = input.cwd || process.cwd();
let root;
try {
  root = execSync("git rev-parse --show-toplevel", { cwd: start, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
} catch {
  process.exit(0); // not a git checkout or git missing: nothing to verify
}
const sh = (c, timeout) => execSync(c, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout });
const shOr = (c, fallback) => {
  try {
    return sh(c, 10_000).trim();
  } catch {
    return fallback;
  }
};

let changed = "";
try {
  changed = sh("git status --porcelain=v1 -uall -- apps packages", 60_000);
} catch {
  process.exit(0);
}
const lines = changed.split("\n").filter(Boolean);
if (!lines.length) process.exit(0);

// Fingerprint: everything the checks depend on. Untracked files are hashed by content.
const hash = createHash("sha256");
hash.update(`head:${shOr("git rev-parse HEAD", "no-head")}\n`);
hash.update(`db:${process.env.DATABASE_URL ? "set" : "unset"}\n`);
hash.update(`diff:${shOr("git diff HEAD -- apps packages", "")}\n`);
for (const line of lines) {
  hash.update(`status:${line}\n`);
  if (line.startsWith("??")) {
    const file = join(root, line.slice(3).trim());
    if (existsSync(file)) hash.update(readFileSync(file));
  }
}
const fingerprint = hash.digest("hex");

const statePath = join(root, shOr("git rev-parse --git-path verify-on-stop.json", ".git/verify-on-stop.json"));
const remember = (outcome, detail) => {
  try {
    writeFileSync(statePath, JSON.stringify({ fingerprint, outcome, detail, at: new Date().toISOString() }, null, 2));
  } catch {
    // the git folder is not writable: the next stop checks again, which is the safe direction
  }
};

let last = null;
try {
  last = JSON.parse(readFileSync(statePath, "utf8"));
} catch {
  last = null;
}
if (last?.fingerprint === fingerprint) process.exit(0); // nothing changed since the last check

let pkg;
try {
  pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
} catch {
  process.exit(0); // not scaffolded yet: nothing to run
}
const checks = [];
if (pkg.scripts?.typecheck) checks.push(["typecheck", `${PNPM} -s typecheck`]);
// Vitest runs once (`--run`), otherwise it stays in watch mode and never exits. Server tests need
// the local Postgres (`pnpm db:up`); a connection failure is reported as such, not as a code bug.
if (pkg.scripts?.test) checks.push(["tests", `${PNPM} -s test -- --run`]);

const deadline = Date.now() + BUDGET_MS;
for (const [name, cmd] of checks) {
  const left = deadline - Date.now();
  if (left < 1_000) {
    remember("not-verified", "out of time");
    process.stderr.write(`Not verified: out of time before ${name} (\`${cmd}\`). Say so in your report.\n`);
    process.exit(0);
  }
  try {
    sh(cmd, left);
  } catch (e) {
    if (e.signal === "SIGTERM" || e.code === "ETIMEDOUT") {
      remember("not-verified", "out of time");
      process.stderr.write(`Not verified: out of time in ${name} (\`${cmd}\`). Say so in your report.\n`);
      process.exit(0);
    }
    const raw = `${e.stdout ?? ""}\n${e.stderr ?? ""}`;
    const noDatabase = !process.env.DATABASE_URL && name === "tests";
    if (noDatabase || /ECONNREFUSED|connect ECONNREFUSED|database .* does not exist/i.test(raw)) {
      remember("not-verified", "database unavailable");
      process.stderr.write(
        `Not verified: the tests could not reach Postgres (DATABASE_URL ${process.env.DATABASE_URL ? "is set" : "is not set"}). ` +
          "Run `pnpm db:up` with DATABASE_URL set, or say plainly in your report that the server tests are unverified and why.\n",
      );
      process.exit(0);
    }
    let out = raw.trim().split("\n").slice(-40).join("\n");
    remember("failed", name);
    keepWorking(
      `Verification failed in ${root} — ${name} (\`${cmd}\`). Fix it before finishing, or report the failure verbatim:\n${out}`,
    );
  }
}
remember("passed", "");
process.exit(0);
