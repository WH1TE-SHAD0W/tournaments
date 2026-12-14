#!/usr/bin/env node
// Self-test for the factory guards (ADR 0013). For each case it runs the guard scripts, in both the
// Claude Code and the neutral input shape, and evaluates the generated OpenCode permission rules
// for the same agent; both must give the expected answer. Run: node .agents/guards/selftest.mjs
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");

function guard(script, args, input) {
  const r = spawnSync(process.execPath, [join(HERE, script), ...args], { input: JSON.stringify(input), encoding: "utf8" });
  return r.status === 2 ? "deny" : r.status === 0 ? "allow" : `error ${r.status}: ${r.stderr}`;
}
function runGuards(list, kind, value) {
  const shapes =
    kind === "shell"
      ? [{ tool_input: { command: value } }, { command: value }]
      : [
          { tool_input: { file_path: value.path, content: value.content ?? "" } },
          { path: value.path, content: value.content ?? "" },
        ];
  const results = new Set();
  for (const shape of shapes) {
    let res = "allow";
    for (const [script, ...args] of list) {
      const r = guard(script, args, shape);
      if (r !== "allow") res = r;
    }
    results.add(res);
  }
  return results.size === 1 ? [...results][0] : "shapes disagree";
}

// OpenCode: the last matching rule wins; a shell pattern ending in " *" also matches the bare command.
const globRe = (g) =>
  new RegExp("^" + g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "s");
function rules(agent) {
  const text = readFileSync(join(ROOT, ".opencode/agents", `${agent}.md`), "utf8");
  return [...text.matchAll(/\{ action: (\w+), resource: ("(?:[^"\\]|\\.)*"), effect: (\w+) \}/g)].map((m) => ({
    action: m[1],
    resource: JSON.parse(m[2]),
    effect: m[3],
  }));
}
function opencode(agent, kind, value) {
  const action = kind === "shell" ? "shell" : "edit";
  const res = (kind === "shell" ? value : value.path).replace(/\\/g, "/");
  let effect = "allow";
  for (const r of rules(agent)) {
    if (r.action !== action && r.action !== "*") continue;
    const bare = r.resource.endsWith(" *") && globRe(r.resource.slice(0, -2)).test(res);
    if (globRe(r.resource).test(res) || bare) effect = r.effect;
  }
  return effect === "deny" ? "deny" : "allow";
}

const AGENT_GUARDS = {
  developer: { shell: [["bash-guard.mjs", "gh-readonly"]], edit: [["design-guard.mjs"]] },
  reviewer: { shell: [["bash-guard.mjs", "readonly"]], edit: [] },
  documenter: { shell: [["bash-guard.mjs", "docs-writer"]], edit: [] },
  "pr-manager": { shell: [["bash-guard.mjs", "pr-writer"]], edit: [["tmp-write-guard.mjs"]] },
  "pr-reviewer": { shell: [["bash-guard.mjs", "pr-review"]], edit: [["tmp-write-guard.mjs"]] },
};
const GLOBAL = { shell: [["block-dangerous-commands.mjs"], ["secrets-guard.mjs"]], edit: [["secrets-guard.mjs"]] };

// A fifth element "guard-only" marks a limit OpenCode's rules cannot express (they never see file
// content); there the guard scripts and the CI secret scan are the enforcement.
// Test data is built from pieces so this file does not trip the guards it tests.
const RMRF = ["rm", "-rf"].join(" ");
const TOKEN = "ghp" + "_" + "a".repeat(30);
const D = "deny";
const A = "allow";
const CASES = [
  // every agent: the hard denies
  ["developer", "shell", `${RMRF} apps`, D],
  ["developer", "shell", "git push --force origin feat/1-x", D],
  ["developer", "shell", "git reset --hard HEAD~1", D],
  ["developer", "shell", "docker compose down -v", D],
  ["developer", "shell", "pnpm drizzle-kit push", D],
  ["developer", "shell", "cat .env", D],
  ["developer", "shell", "git add .env.production", D],
  ["developer", "shell", "cat .env.example", A],
  ["developer", "shell", "pnpm test", A],
  ["developer", "shell", "git status", A],
  // developer: GitHub read-only, design/ read-only, no secrets written
  ["developer", "shell", "gh issue view 12 --comments", A],
  ["developer", "shell", "gh issue comment 12 --body hi", D],
  ["developer", "shell", "gh pr create --title x", D],
  ["developer", "shell", "gh api repos/o/r/issues/1", A],
  ["developer", "shell", "gh api -X POST repos/o/r/issues", D],
  ["developer", "edit", { path: "design/v0/app/page.tsx" }, D],
  ["developer", "edit", { path: "apps/web/src/features/x/page.tsx" }, A],
  ["developer", "edit", { path: "apps/server/src/x.ts", content: `const g = '${TOKEN}'` }, D, "guard-only"],
  // reviewer: read-only shell
  ["reviewer", "shell", "git diff main...HEAD", A],
  ["reviewer", "shell", "gh pr view 3", A],
  ["reviewer", "shell", "pnpm test", D],
  ["reviewer", "shell", "git commit -m x", D],
  ["reviewer", "shell", "cat a.txt > b.txt", D],
  // documenter
  ["documenter", "shell", "git add docs/adr/0013-x.md", A],
  ["documenter", "shell", 'git commit -m "docs: x"', A],
  ["documenter", "shell", "git add apps/server/src/x.ts", D],
  // pr-manager
  ["pr-manager", "shell", "git push -u origin feat/12-x", A],
  ["pr-manager", "shell", "git push origin main", D],
  ["pr-manager", "shell", "gh pr create --base main --title x --body-file b.md", A],
  ["pr-manager", "shell", "gh pr merge 3", D],
  ["pr-manager", "edit", { path: join(tmpdir(), "body.md") }, A],
  ["pr-manager", "edit", { path: "README.md" }, D],
  // pr-reviewer
  ["pr-reviewer", "shell", "gh pr comment 3 --body-file c.md", A],
  ["pr-reviewer", "shell", "gh pr review 3 --approve", D],
  ["pr-reviewer", "shell", "gh pr merge 3", D],
];

let failed = 0;
for (const [agent, kind, value, want, only] of CASES) {
  const list = [...GLOBAL[kind], ...(AGENT_GUARDS[agent][kind] ?? [])];
  const got = { guard: runGuards(list, kind, value) };
  if (only !== "guard-only") got.opencode = opencode(agent, kind, value);
  for (const [where, res] of Object.entries(got)) {
    if (res !== want) {
      failed++;
      console.error(`FAIL ${where}: ${agent} ${kind} ${JSON.stringify(value)} -> ${res}, want ${want}`);
    }
  }
}
const checks = CASES.reduce((n, c) => n + (c[4] === "guard-only" ? 1 : 2), 0);
console.log(`${CASES.length} cases, ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
