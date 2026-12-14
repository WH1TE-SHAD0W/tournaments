// End-of-turn check (`verify-on-stop: true`): translation of the workshop's agentStop `dotnet test` hook.
// Runs only when apps/ or packages/ have uncommitted changes and the workspace is scaffolded (a root
// package.json). On failure it exits 2 so the agent is told to keep working; `stop_hook_active`
// prevents an endless loop.
//
// It verifies the checkout the session works in: the git top level of the hook input's `cwd`
// (a worktree under .claude/worktrees/ is its own checkout), not $CLAUDE_PROJECT_DIR, which is
// the main checkout.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readInput } from "./lib.mjs";

const input = await readInput();
if (input.stopActive) process.exit(0);

const start = input.cwd || process.cwd();
let root;
try {
  root = execSync("git rev-parse --show-toplevel", { cwd: start, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
} catch {
  process.exit(0); // not a git checkout or git missing: nothing to verify
}
const sh = (c) => execSync(c, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 170_000 });

let changed = "";
try {
  changed = sh("git status --porcelain -- apps packages");
} catch {
  process.exit(0);
}
const files = changed.split("\n").map((l) => l.slice(3).trim()).filter(Boolean);
if (!files.length) process.exit(0);

let pkg;
try {
  pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
} catch {
  process.exit(0); // not scaffolded yet: nothing to run
}
const checks = [];
if (pkg.scripts?.typecheck) checks.push(["typecheck", "pnpm -s typecheck"]);
// Vitest runs once (`--run`), otherwise it stays in watch mode and never exits. Server tests need
// the local Postgres (`pnpm db:up`); a connection failure is reported as such, not as a code bug.
if (pkg.scripts?.test) checks.push(["tests", "pnpm -s test -- --run"]);

for (const [name, cmd] of checks) {
  try {
    sh(cmd);
  } catch (e) {
    const raw = `${e.stdout ?? ""}\n${e.stderr ?? ""}`;
    let out = raw.trim().split("\n").slice(-40).join("\n");
    if (/ECONNREFUSED|connect ECONNREFUSED|database .* does not exist/i.test(raw)) {
      out += "\n\nNote: the tests could not reach Postgres. Run `pnpm db:up` and retry, or say plainly in your report that the server tests are unverified and why.";
    }
    process.stderr.write(
      `Verification failed in ${root} — ${name} (\`${cmd}\`). Fix it before finishing, or report the failure verbatim:\n${out}\n`,
    );
    process.exit(2);
  }
}
process.exit(0);
