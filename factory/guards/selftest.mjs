#!/usr/bin/env node
// Self-test for the factory guards (ADR 0013). For each case it checks three tools:
//   claude       the guard scripts, in Claude Code's and the neutral input shape (exit 2 blocks)
//   antigravity  the guard scripts wired in the generated .agents/hooks.json and the agent's
//                .agents/agent-hooks/<agent>.json, in Antigravity's input shape (JSON decision)
//   opencode     the generated OpenCode permission rules for the agent
// All must give the expected answer. Run: node factory/guards/selftest.mjs
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");

function guard(script, args, input) {
  const r = spawnSync(process.execPath, [join(HERE, script), ...args], { input: JSON.stringify(input), encoding: "utf8" });
  if (r.status === 2) return "deny";
  if (r.status !== 0) return `error ${r.status}: ${r.stderr}`;
  if (!r.stdout.trim()) return "allow";
  try {
    return JSON.parse(r.stdout).decision === "deny" ? "deny" : "allow";
  } catch {
    return `bad output: ${r.stdout}`;
  }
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

// Antigravity: the hooks whose matcher fits the tool, from the generated files, in its input shape.
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
function antigravity(agent, kind, value) {
  const files = [".agents/hooks.json"];
  try {
    readFileSync(join(ROOT, `.agents/agent-hooks/${agent}.json`));
    files.push(`.agents/agent-hooks/${agent}.json`);
  } catch {}
  const tool = kind === "shell" ? "run_command" : "write_file";
  const args = kind === "shell" ? { CommandLine: value } : { Path: value.path, Content: value.content ?? "" };
  const input = { toolCall: { id: "t1", name: tool, args }, hookEventName: "PreToolUse", cwd: ROOT, workspacePaths: [ROOT] };
  let res = "allow";
  for (const f of files) {
    for (const group of Object.values(readJson(f))) {
      for (const entry of group.PreToolUse ?? []) {
        if (!new RegExp(`^(${entry.matcher})$`).test(tool)) continue;
        for (const h of entry.hooks) {
          const [, script, ...rest] = h.command.split(" ");
          const r = guard(script.replace(/^factory\/guards\//, ""), rest, input);
          if (r !== "allow") res = r;
        }
      }
    }
  }
  return res;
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
  builder: { shell: [["bash-guard.mjs", "gh-readonly"]], edit: [["design-guard.mjs"]] },
  reviewer: { shell: [["bash-guard.mjs", "pr-review"]], edit: [["tmp-write-guard.mjs"]] },
};
const GLOBAL = { shell: [["block-dangerous-commands.mjs"], ["secrets-guard.mjs"]], edit: [["secrets-guard.mjs"]] };

// A fifth element "guard-only" marks a limit OpenCode's rules cannot express (they never see file
// content); there the guard scripts (Claude Code, Antigravity) and the CI secret scan enforce it.
// Test data is built from pieces so this file does not trip the guards it tests.
const RMRF = ["rm", "-rf"].join(" ");
const TOKEN = "ghp" + "_" + "a".repeat(30);
const D = "deny";
const A = "allow";
const CASES = [
  // every agent: the hard denies
  ["builder", "shell", `${RMRF} apps`, D],
  ["builder", "shell", "git push --force origin feat/1-x", D],
  ["builder", "shell", "git reset --hard HEAD~1", D],
  ["builder", "shell", "docker compose down -v", D],
  ["builder", "shell", "pnpm drizzle-kit push", D],
  ["builder", "shell", "cat .env", D],
  ["builder", "shell", "git add .env.production", D],
  ["builder", "shell", "cat .env.example", A],
  ["builder", "shell", "pnpm test", A],
  ["builder", "shell", "git status", A],
  // builder: GitHub read-only, design/ read-only, no secrets written
  ["builder", "shell", "gh issue view 12 --comments", A],
  ["builder", "shell", "gh issue comment 12 --body hi", D],
  ["builder", "shell", "gh pr create --title x", D],
  ["builder", "shell", "gh api repos/o/r/issues/1", A],
  ["builder", "shell", "gh api -X POST repos/o/r/issues", D],
  ["builder", "edit", { path: "design/v0/app/page.tsx" }, D],
  ["builder", "edit", { path: "apps/web/src/features/x/page.tsx" }, A],
  ["builder", "edit", { path: "apps/server/src/x.ts", content: `const g = '${TOKEN}'` }, D, "guard-only"],
  // reviewer: read-only repo, temp-only writes, PR comments only (never approve/merge/push)
  ["reviewer", "shell", "git diff main...HEAD", A],
  ["reviewer", "shell", "gh pr view 3", A],
  ["reviewer", "shell", "pnpm test", D],
  ["reviewer", "shell", "git commit -m x", D],
  ["reviewer", "shell", "cat a.txt > b.txt", D],
  ["reviewer", "shell", "gh pr comment 3 --body-file c.md", A],
  ["reviewer", "shell", "gh pr review 3 --approve", D],
  ["reviewer", "shell", "gh pr merge 3", D],
  ["reviewer", "edit", { path: join(tmpdir(), "comment.md") }, A],
  ["reviewer", "edit", { path: "README.md" }, D],
];

let failed = 0;
for (const [agent, kind, value, want, only] of CASES) {
  const list = [...GLOBAL[kind], ...(AGENT_GUARDS[agent][kind] ?? [])];
  const got = { claude: runGuards(list, kind, value), antigravity: antigravity(agent, kind, value) };
  if (only !== "guard-only") got.opencode = opencode(agent, kind, value);
  for (const [where, res] of Object.entries(got)) {
    if (res !== want) {
      failed++;
      console.error(`FAIL ${where}: ${agent} ${kind} ${JSON.stringify(value)} -> ${res}, want ${want}`);
    }
  }
}
const checks = CASES.reduce((n, c) => n + (c[4] === "guard-only" ? 2 : 3), 0);
console.log(`${CASES.length} cases, ${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
