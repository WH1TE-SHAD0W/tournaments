// Advice, not a limit (FAC-017): before an agent's first search, points it to the code graph in
// graphify-out/. It never blocks: every path ends in exit 0. It says nothing when the graph or the
// graphify command is missing, and only once per session and per subagent, so it costs few tokens.
//
// Wired for Claude Code only. Antigravity documents no way for a hook to add advice to an allowed
// call, and OpenCode has no command hooks; there the line in AGENTS.md does the job.
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join, relative, resolve } from "node:path";
import { readInput, advise, segments } from "./lib.mjs";

const SEARCH = /^(?:\S*\/)?(?:grep|egrep|fgrep|rg|find|cat|sed|git\s+grep|Select-String|Get-ChildItem|Get-Content)(?=\s|$)/i;
// `… | grep x` filters another command's output; `cat > f`, `cat <<EOF` and `sed -i` write.
const FILTER = /(?<!\|)\|&?\s*(?:grep|egrep|fgrep|rg|find|cat|sed|Select-String)\b/gi;
const WRITES = /^cat\s*(?:>|<<)|^sed\s+(?:-\S+\s+)*(?:-i|--in-place)/;

function searches(input, root) {
  if (input.command !== undefined) {
    return segments(input.command.replace(FILTER, "| :")).some(
      (s) => SEARCH.test(s) && !WRITES.test(s) && !s.includes("graphify-out"),
    );
  }
  // Grep, Glob and Read; without a path, a pattern searches the whole project.
  if (input.path === undefined && input.pattern === undefined) return false;
  const rel = relative(root, resolve(input.cwd || root, input.path ?? "."));
  return !/^(?:\.\.|graphify-out)(?:[\\/]|$)/.test(rel) && !isAbsolute(rel);
}

function installed() {
  const names = process.platform === "win32" ? ["graphify.exe", "graphify.cmd"] : ["graphify"];
  return (process.env.PATH ?? "").split(delimiter).filter(Boolean).some((dir) =>
    names.some((name) => {
      try {
        accessSync(join(dir, name), constants.X_OK);
        return true;
      } catch {
        return false;
      }
    }),
  );
}

/** True the first time only. Subagents share the session's id but not what it has read. */
function firstTime({ session, agent }) {
  if (!session) return true;
  const dir = join(tmpdir(), "factory-graph-hint");
  mkdirSync(dir, { recursive: true });
  const key = createHash("sha256").update(`${session}\n${agent ?? ""}`).digest("hex");
  try {
    writeFileSync(join(dir, key), "", { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

try {
  const input = await readInput();
  const root = resolve(process.env.CLAUDE_PROJECT_DIR || process.env.FACTORY_ROOT || input.cwd || process.cwd());
  if (existsSync(join(root, "graphify-out", "graph.json")) && searches(input, root) && installed() && firstTime(input)) {
    advise(
      "This repository has a code graph of main in graphify-out/. For a broad question (where something is, who " +
        'uses it, how parts connect) ask it before you search: `graphify query "<question>"`, `graphify def NAME`, ' +
        "`graphify callers NAME`, or read graphify-out/GRAPH_REPORT.md. The graphify skill has the rest. For an exact " +
        "text, or something your branch changed, search as usual.",
    );
  }
} catch {
  // Advice is never worth a failed tool call.
}
process.exitCode = 0;
