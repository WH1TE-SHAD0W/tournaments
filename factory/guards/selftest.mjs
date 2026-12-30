#!/usr/bin/env node
// Self-test for the factory guards (ADR 0013). For each case it checks three tools:
//   claude       the guard scripts, in Claude Code's and the neutral input shape (exit 2 blocks)
//   antigravity  the guard scripts wired in the generated .agents/hooks.json and the agent's
//                .agents/agent-hooks/<agent>.json, in Antigravity's input shape (JSON decision)
//   opencode     the generated OpenCode permission rules for the agent
// All must give the expected answer. Run: node factory/guards/selftest.mjs
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  // the main session: the global guards only (no OpenCode agent file, so its cases are guard-only)
  main: { shell: [], edit: [] },
  developer: { shell: [["bash-guard.mjs", "gh-readonly"]], edit: [["design-guard.mjs"]] },
  reviewer: { shell: [["bash-guard.mjs", "readonly"]], edit: [] },
  documenter: { shell: [["bash-guard.mjs", "docs-writer"]], edit: [] },
  "pr-manager": { shell: [["bash-guard.mjs", "pr-writer"]], edit: [["tmp-write-guard.mjs"]] },
  "pr-reviewer": { shell: [["bash-guard.mjs", "pr-review"]], edit: [["tmp-write-guard.mjs"]] },
};
const GLOBAL = {
  shell: [["block-dangerous-commands.mjs"], ["commit-trailer.mjs"], ["secrets-guard.mjs"]],
  edit: [["secrets-guard.mjs"]],
};

// A fifth element "guard-only" marks a limit OpenCode's rules cannot express (they never see file
// content); there the guard scripts (Claude Code, Antigravity) and the CI secret scan enforce it.
// Test data is built from pieces so this file does not trip the guards it tests.
const RMRF = ["rm", "-rf"].join(" ");
const TOKEN = "ghp" + "_" + "a".repeat(30);
const D = "deny";
// A commit message with its one trailer, as every agent's commit needs (#949).
const CO = ["Co", "Authored", "By:"].join("-");
const TRAILER = ` -m "${CO} Claude <noreply@anthropic.com>"`;
// OpenCode's documenter rules refuse any ">" (a redirect), so its case leaves out the address.
const TRAILER_PLAIN = ` -m "${CO} Claude"`;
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
  // force push (#1464): only the push's own flags count. OpenCode's globs see the whole line and
  // know neither `-C` nor `+refspec`, so most of these are guard-only.
  ["developer", "shell", "git push -f", D],
  ["developer", "shell", "git push --force-with-lease", D],
  ["developer", "shell", "git push origin +main", D, "guard-only"],
  ["developer", "shell", "git -C dir push -f", D, "guard-only"],
  ["developer", "shell", "git push -uf origin feat/1-x", D, "guard-only"],
  ["developer", "shell", 'git push "-f"', D, "guard-only"],
  ["developer", "shell", "pnpm test && git push -f", D],
  ["developer", "shell", "(git push -f)", D, "guard-only"],
  ["developer", "shell", "echo $(git push -f)", D, "guard-only"],
  ["developer", "shell", 'echo "$(git push --force)"', D],
  ["developer", "shell", "git push origin x 2>&1 -f", D],
  ["developer", "shell", "git push origin x \\\n -f", D, "guard-only"],
  ["developer", "shell", "git push origin x $(echo -f)", D, "guard-only"],
  ["developer", "shell", 'bash -c "git push -f"', D, "guard-only"],
  ["developer", "shell", "eval 'git push --force'", D],
  ["developer", "shell", 'echo "git push -f" | sh', D, "guard-only"],
  ["developer", "shell", "bash <<'EOF'\ngit push -f\nEOF", D, "guard-only"],
  ["developer", "shell", "cat <<EOF | bash\ngit push --force\nEOF", D],
  ["developer", "shell", "cat > x.sh <<'EOF'\ngit push -f\nEOF\nbash x.sh", D, "guard-only"],
  ["developer", "shell", "cat <<EOF\n$(git push -f)\nEOF", D, "guard-only"],
  ["developer", "shell", `git -c alias.p='!git push -f' p`, D, "guard-only"],
  ["developer", "shell", "echo 'unclosed\ngit push -f", D, "guard-only"],
  ["main", "shell", "git push -u origin feat/1-x && gh api repos/o/r/pulls -f title=x", A, "guard-only"],
  ["main", "shell", "git push origin feat/1-x; gh api repos/o/r -F a=b", A, "guard-only"],
  ["main", "shell", "git push origin feat/1-x\ngh api repos/o/r -f a=b", A, "guard-only"],
  ["main", "shell", "git push origin feat/1-x | grep -f patterns.txt", A, "guard-only"],
  ["main", "shell", 'echo "git push --force is blocked" >> notes.txt', A, "guard-only"],
  ["main", "shell", `git commit -m "fix: git push -f guard"${TRAILER}`, A, "guard-only"],
  ["main", "shell", "cat <<'EOF' >> notes.md\nwe never git push --force\nEOF", A, "guard-only"],
  // the reviewer's bypasses of the first version
  ["main", "shell", 'P="git push origin main"; $P --force', D, "guard-only"],
  ["main", "shell", "git config alias.p '!git push' && git p --force", D, "guard-only"],
  ["main", "shell", 'set -- git push origin main; "$@" -f', D, "guard-only"],
  ["main", "shell", `echo "git push origin main" | sed 's/$/ -f/' | sh`, D, "guard-only"],
  ["main", "shell", 'while read f; do git push origin main $f; done <<< "--force"', D, "guard-only"],
  ["main", "shell", '$a = "git push origin main"; iex "$a --force"', D, "guard-only"],
  ["main", "shell", 'git push origin main ("--force")', D, "guard-only"],
  ["main", "shell", "git push origin main (echo -f)", D, "guard-only"],
  ["main", "shell", 'echo "C:\\"; git push --force; echo "D:\\"', D, "guard-only"],
  ["main", "shell", 'git commit -m "docs in C:\\"; git push --force; echo "D:\\"', D, "guard-only"],
  ["main", "shell", 'cat <<E"OF"\nx\nEOF\ngit push -f origin main\nE', D, "guard-only"],
  ["main", "shell", "cat <<EOF\na \\\nEOF\n$(true)\nEOF\ngit push -f", D, "guard-only"],
  ["main", "shell", 'echo "$((git push -f origin main); (true))"', D, "guard-only"],
  ["main", "shell", `echo "\${x:-"'"}"; git push -f origin main; echo "\${x:-"'"}"`, D, "guard-only"],
  ["main", "shell", "printf -v 'a[$(git push -f origin main)]' x", D, "guard-only"],
  ["main", "shell", `cat >> ~/.gitconfig <<'EOF'\nfsmonitor = "git push -f"\nEOF\ngit status`, D, "guard-only"],
  ["main", "shell", `cd .git/hooks && echo "git push -f" > pre-commit && cd ../.. && git commit -m x`, D, "guard-only"],
  ["main", "shell", "echo 'unclosed\ngit -C d push origin +main", D, "guard-only"],
  // the reviewer's second round
  ["main", "shell", "until git push origin main $F; do F=--force; done", D, "guard-only"],
  ["main", "shell", '{ git push origin main $(cat); } <<< "--force"', D, "guard-only"],
  ["main", "shell", 'echo "git push --force" > f; git push origin main $(tail -c 8 f)', D, "guard-only"],
  ["main", "shell", "echo C:\\'my dir'; git push --force; echo 'D:\\'", D, "guard-only"],
  ["main", "shell", "echo \u201c'\u201d; git push --force; echo \u201c'\u201d", D, "guard-only"],
  ["main", "shell", "<#\necho '\n#>; git push --force; <#\n'#>", D, "guard-only"],
  ["main", "shell", "echo ${x:- #} '\necho '; git push -f origin main; echo '\necho ${x:- #} '", D, "guard-only"],
  ["main", "shell", `echo 'fsmonitor = "git push -f"' >> ~/.config/git/config; git status`, D, "guard-only"],
  ["main", "shell", `G=.git/config; echo 'fsmonitor = "git push -f"' >> $G; git status`, D, "guard-only"],
  ["main", "shell", `git log -1 --format='fsmonitor = "git push -f"' --output=$HOME/.gitconfig; git status`, D, "guard-only"],
  ["main", "shell", "V=-v; printf $V 'a[$(git push -f origin main)]' x", D, "guard-only"],
  ["main", "shell", "test -v 'a[$(git push -f origin main)]'", D, "guard-only"],
  ["main", "shell", `echo "$(((1)) "'" )"; git push -f; echo "'"`, D, "guard-only"],
  // developer: GitHub read-only, design/ read-only, no secrets written
  ["developer", "shell", "gh issue view 12 --comments", A],
  ["developer", "shell", "gh issue comment 12 --body hi", D],
  ["developer", "shell", "gh pr create --title x", D],
  ["developer", "shell", "gh api repos/o/r/issues/1", A],
  ["developer", "shell", "gh api -X POST repos/o/r/issues", D],
  // developer: a gh write hidden in a loop, if, brackets, $(...), backticks, after an assignment or
  // after `command`. OpenCode's rules see only the whole line, so these are guard-only (#734).
  ["developer", "shell", "for i in 1 2; do gh pr create --title x; done", D, "guard-only"],
  ["developer", "shell", "if true; then gh issue comment 12 --body hi; fi", D, "guard-only"],
  ["developer", "shell", "(gh issue comment 12 --body hi)", D, "guard-only"],
  ["developer", "shell", "echo $(gh issue close 12)", D, "guard-only"],
  ["developer", "shell", "echo `gh issue close 12`", D, "guard-only"],
  ["developer", "shell", "X=1 gh issue comment 12 --body hi", D, "guard-only"],
  ["developer", "shell", "command gh pr create --title x", D, "guard-only"],
  // OpenCode's rule `* gh *` matches any " gh " in the line, so it cannot allow these (guard-only).
  ["developer", "shell", "for i in 1 2; do gh issue view $i; done", A, "guard-only"],
  ["developer", "shell", `git commit -m "docs: explain gh pr create"${TRAILER}`, A, "guard-only"],
  ["developer", "edit", { path: "design/v0/app/page.tsx" }, D],
  ["developer", "edit", { path: "apps/web/src/features/x/page.tsx" }, A],
  ["developer", "edit", { path: "apps/server/src/x.ts", content: `const g = '${TOKEN}'` }, D, "guard-only"],
  // every agent: one commit trailer (#949). OpenCode's rules never see the message (guard-only).
  ["developer", "shell", 'git commit -m "feat: x"', D, "guard-only"],
  ["developer", "shell", `git commit -m "feat: x" -m "${CO} A <a@x>" -m "${CO} B <b@x>"`, D, "guard-only"],
  ["developer", "shell", `git commit -q -F - <<'EOF'\nfeat: x\n\n${CO} A <a@x>\nEOF`, A],
  ["developer", "shell", `git commit -q -F - <<'EOF'\nfeat: x\nEOF`, D, "guard-only"],
  ["developer", "shell", `git -C wt commit -am "feat: x"${TRAILER}${TRAILER}`, A],
  ["developer", "shell", 'git commit -m "docs: name the `' + CO + '` line"', D, "guard-only"],
  ["developer", "shell", "git commit --amend --no-edit", A],
  ["developer", "shell", `git commit -m "$(cat <<'EOF'\nfeat: x\n\n${CO} A <a@x>\nEOF\n)"`, A],
  ["developer", "shell", `git commit -m "$(cat <<'EOF'\nfeat: x\nEOF\n)"`, D, "guard-only"],
  ["developer", "shell", `git commit --message="feat: x" --message="${CO} A"`, A],
  // only the commit's own message counts: not an echo before it, nor another commit's trailer
  ["developer", "shell", `echo "${CO} A" && git commit -m "feat: x"`, D, "guard-only"],
  ["developer", "shell", `git commit -m a && git commit -m b -m "${CO} A"`, D, "guard-only"],
  ["developer", "shell", `git commit -m a -m "${CO} A"; git commit -m b -m "${CO} B"`, A],
  ["developer", "shell", 'git commit -m "feat: x`n`n' + CO + ' A"', A],
  ["developer", "shell", `python3 - <<'EOF'\ns = '\`git commit -m "x"\`'\nEOF`, A, "guard-only"],
  ["developer", "shell", `cat <<'EOF' | git commit -F -\nfeat: x\nEOF`, D, "guard-only"],
  // reviewer: read-only shell
  ["reviewer", "shell", "git diff main...HEAD", A],
  ["reviewer", "shell", "gh pr view 3", A],
  ["reviewer", "shell", "pnpm test", D],
  ["reviewer", "shell", "git commit -m x", D],
  ["reviewer", "shell", "cat a.txt > b.txt", D],
  // the code graph's lookups, never its build or install (FAC-017)
  ["reviewer", "shell", 'graphify query "who calls advanceBracket"', A],
  ["reviewer", "shell", "graphify callers advanceBracket --depth 2", A],
  ["reviewer", "shell", "graphify update .", D],
  ["reviewer", "shell", "graphify claude install --project", D],
  ["reviewer", "shell", "graphify query x > notes.txt", D],
  // documenter
  ["documenter", "shell", "git add docs/adr/0013-x.md", A],
  ["documenter", "shell", `git commit -m "docs: x"${TRAILER_PLAIN}`, A],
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

// verify-on-stop (factory/guards/verify-on-stop.mjs, #732): a stop runs the checks only when the
// checked state changed. A fake pnpm records each run, so the test sees whether the real hook ran
// the typecheck and tests, and it fails or passes them on request.
const FAKE_PNPM = `
import { appendFileSync } from "node:fs";
const name = process.argv.includes("typecheck") ? "typecheck" : "tests";
appendFileSync(process.env.FAKE_LOG, name + "\\n");
const mode = process.env.FAKE_MODE || "";
if (mode === name + "-fail") { console.log("type error in a.ts"); process.exit(1); }
if (mode === "tests-db" && name === "tests") { console.log("connect ECONNREFUSED 127.0.0.1:5432"); process.exit(1); }
process.exit(0);
`;
const work = mkdtempSync(join(tmpdir(), "verify-on-stop-"));
const repo = join(work, "repo");
const fakePnpm = join(work, "fake-pnpm.mjs");
const runLog = join(work, "runs.log");
let stopChecks = 0;
try {
  mkdirSync(join(repo, "apps"), { recursive: true });
  writeFileSync(join(repo, "package.json"), JSON.stringify({ scripts: { typecheck: "tsc", test: "vitest" } }));
  writeFileSync(join(repo, "apps", "a.ts"), "export const a = 1;\n");
  writeFileSync(fakePnpm, FAKE_PNPM);
  if (spawnSync("git", ["init", "-q", repo]).status !== 0) throw new Error("git init failed");
  const runs = () => (existsSync(runLog) ? readFileSync(runLog, "utf8").split("\n").filter(Boolean).length : 0);
  const stop = ({ db = true, mode = "" } = {}) => {
    const env = { ...process.env, VERIFY_ON_STOP_PNPM: `"${process.execPath}" "${fakePnpm}"`, FAKE_LOG: runLog, FAKE_MODE: mode };
    delete env.DATABASE_URL;
    if (db) env.DATABASE_URL = "postgres://selftest.invalid/none";
    const before = runs();
    const r = spawnSync(process.execPath, [join(HERE, "verify-on-stop.mjs")], {
      input: JSON.stringify({ cwd: repo }),
      encoding: "utf8",
      env,
      timeout: 120_000,
    });
    return { status: r.status, stderr: r.stderr ?? "", ran: runs() - before };
  };
  const want = (label, got, status, ran) => {
    stopChecks++;
    if (got.status !== status || got.ran !== ran) {
      failed++;
      console.error(`FAIL stop: ${label} -> exit ${got.status}, ran ${got.ran}; want exit ${status}, ran ${ran}`);
    }
  };
  const edit = (text) => writeFileSync(join(repo, "apps", "a.ts"), text);

  edit("export const a = 2;\n");
  want("a failing typecheck is reported and the agent is sent back", stop({ mode: "typecheck-fail" }), 2, 1);
  want("the same failing state is not checked again", stop({ mode: "typecheck-fail" }), 0, 0);
  edit("export const a = 3;\n");
  want("a changed file is checked again", stop({ mode: "typecheck-fail" }), 2, 1);
  edit("export const a = 4;\n");
  want("a passing state runs both checks once", stop(), 0, 2);
  want("a passing state is not checked again", stop(), 0, 0);
  edit("export const a = 5;\n");
  const db = stop({ db: false, mode: "tests-db" });
  want("a missing DATABASE_URL is not verified and does not send the agent back", db, 0, 2);
  if (!db.stderr.includes("Not verified")) {
    failed++;
    console.error("FAIL stop: the missing database is not named as not verified");
  }
  want("the missing database is not retried for the same state", stop({ db: false, mode: "tests-db" }), 0, 0);
} finally {
  rmSync(work, { recursive: true, force: true });
}

// graphify-hint (FAC-017): advice before a search, once per session, and never a block.
let hintChecks = 0;
const hintWork = mkdtempSync(join(tmpdir(), "graphify-hint-"));
try {
  const project = join(hintWork, "project");
  const bin = join(hintWork, "bin");
  mkdirSync(join(project, "graphify-out"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(hintWork, "tmp"));
  writeFileSync(join(project, "graphify-out", "graph.json"), "{}");
  writeFileSync(join(bin, process.platform === "win32" ? "graphify.exe" : "graphify"), "");
  const hint = (label, want, input, { cwd = project, path = bin } = {}) => {
    const tmp = join(hintWork, "tmp");
    const env = { PATH: path, TMPDIR: tmp, TEMP: tmp, TMP: tmp, SystemRoot: process.env.SystemRoot ?? "" };
    const r = spawnSync(process.execPath, [join(HERE, "graphify-hint.mjs")], {
      input: typeof input === "string" ? input : JSON.stringify({ cwd, ...input }),
      encoding: "utf8",
      env,
    });
    let got = "silent";
    if (r.stdout) {
      const out = JSON.parse(r.stdout);
      const { hookEventName, additionalContext, ...rest } = out.hookSpecificOutput ?? {};
      const advice = hookEventName === "PreToolUse" && /graphify query/.test(additionalContext ?? "");
      got = advice && Object.keys(rest).length === 0 && Object.keys(out).length === 1 ? "hint" : `bad output: ${r.stdout}`;
    }
    hintChecks++;
    if (r.status !== 0 || got !== want) {
      failed++;
      console.error(`FAIL hint: ${label} -> exit ${r.status}, ${got}; want exit 0, ${want}`);
    }
  };
  const bash = (session_id, command) => ({ session_id, tool_name: "Bash", tool_input: { command } });
  hint("no graph", "silent", bash("s1", "grep -rn x apps"), { cwd: hintWork });
  hint("Graphify not installed", "silent", bash("s1", "grep -rn x apps"), { path: hintWork });
  hint("not a search", "silent", bash("s1", "pnpm test"));
  hint("a search word that is only an argument", "silent", bash("s1", "git log --grep find"));
  hint("no session id", "silent", { tool_name: "Grep", tool_input: { pattern: "x" } });
  hint("input that is not JSON", "silent", "not json");
  hint("the first search", "hint", bash("s1", "cd apps && grep -rn x ."));
  hint("the second search of the session", "silent", { session_id: "s1", tool_name: "Grep", tool_input: { pattern: "x" } });
  hint("a subagent of the same session", "hint", { session_id: "s1", agent_id: "a1", tool_name: "Read", tool_input: { file_path: "a.ts" } });
  for (const [i, c] of ["find . -name x", "cat a.ts", "sed -n 1,9p a.ts", "rg x", "git grep x"].entries()) hint(c, "hint", bash(`c${i}`, c));
  for (const t of ["Grep", "Glob", "Read"]) hint(t, "hint", { session_id: t, tool_name: t, tool_input: {} });
} finally {
  rmSync(hintWork, { recursive: true, force: true });
}

console.log(`${CASES.length} cases, ${checks} checks, ${stopChecks} stop checks, ${hintChecks} hint checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
