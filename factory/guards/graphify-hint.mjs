// Advice before a search-style tool call (FAC-017): the repository carries a code graph in
// graphify-out/, and one query there is cheaper than a broad search. It never blocks: every path
// ends in exit 0. It says nothing when Graphify is not installed, when there is no graph, when the
// call is not a search, or when this session (each subagent counts as its own) had the hint already.
// Claude Code only: it is the one tool here whose hooks can add context without deciding the call.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readInput, segments } from "./lib.mjs";

const SEARCH_TOOLS = new Set(["Grep", "Glob", "Read"]);
const SEARCH_COMMAND = /^(?:\S*\/)?(?:grep|egrep|fgrep|rg|ag|find|fd|cat|sed)(?=\s|$)|^git\s+grep\b|^(?:Select-String|Get-ChildItem|Get-Content)\b/i;
const HINT =
  "This repository has a code graph (FAC-017). For where code lives, what calls what or how modules connect, " +
  'ask it before a broad search: `graphify query "<question>"`, `graphify def <name>`, `graphify callers <name>`, ' +
  "`graphify path <A> <B>`; overview in graphify-out/GRAPH_REPORT.md. It shows main, not your own changes. " +
  "For a file you already know, just read it. More: the graphify skill.";

function isSearch({ tool, command }) {
  if (SEARCH_TOOLS.has(tool)) return true;
  return typeof command === "string" && segments(command).some((s) => SEARCH_COMMAND.test(s));
}

function graphifyInstalled() {
  const names = process.platform === "win32" ? ["graphify.exe", "graphify.cmd"] : ["graphify"];
  const dirs = (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(Boolean);
  return dirs.some((dir) => names.some((name) => existsSync(path.join(dir, name))));
}

// True once per session: the marker file is created only when it does not exist yet. When it
// cannot be written, stay silent rather than repeat the hint on every call.
function firstTime(session) {
  const dir = path.join(tmpdir(), "code-graph-hint");
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, createHash("sha256").update(session).digest("hex")), "", { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

try {
  const input = await readInput();
  const root = process.env.CLAUDE_PROJECT_DIR || process.env.FACTORY_ROOT || input.cwd || process.cwd();
  if (
    input.session &&
    isSearch(input) &&
    existsSync(path.join(root, "graphify-out", "graph.json")) &&
    graphifyInstalled() &&
    firstTime(input.session)
  ) {
    process.stdout.write(
      JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: HINT } }),
    );
  }
} catch {}
process.exitCode = 0;
