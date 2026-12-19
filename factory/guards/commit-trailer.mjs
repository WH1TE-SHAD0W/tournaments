// Commit trailer guard for every agent (#949): a `git commit` whose message the guard can see must
// carry exactly one attribution, one `Co-Authored-By:` value, repeated lines allowed. The rule
// that decides which value is right is in `.agents/skills/implement/SKILL.md` ("Commit trailer").
//
// The message is seen when it is given on the command line (`-m`, `--message`, a heredoc that
// feeds that commit) or in a file (`-F <file>`, `--file=<file>`, read relative to the session's
// folder). Only that commit's own command is read, so a trailer elsewhere on the line does not
// count for it. A commit that opens an editor, reuses a message (`--no-edit`, `-C`, `-c`) or reads
// a pipe it cannot see is let through.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { deny, readInput, segments } from "./lib.mjs";

const input = await readInput();
const cmd = input.command;
if (typeof cmd !== "string" || !cmd.trim()) process.exit(0);

const GIT_COMMIT =
  /^(?:\S*\/)?git(?:\s+(?:-C|-c|--git-dir|--work-tree)\s+(?:"[^"]*"|'[^']*'|\S+)|\s+--[\w-]+(?:=\S+)?)*\s+commit(?=\s|$)/;

// A heredoc body is data (a script, a message), not commands. Each one is replaced by a numbered
// placeholder, so commits are looked for outside the bodies and a body is read only by the
// command that it feeds. `<<<` (a here-string) is not a heredoc.
const bodies = [];
const HEREDOC = /(?<!<)<<(?!<)-?[ \t]*(["']?)([\w.-]+)\1([^\n]*)\n([\s\S]*?)(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g;
const outside = cmd.replace(HEREDOC, (m, q, tag, rest, body) => {
  bodies.push(body);
  return `<<HEREDOC_${bodies.length - 1}_${rest}`;
});

// Split into whole commands on ; && || and newlines outside quotes (a pipeline stays together,
// so `cat <<EOF | git commit -F -` keeps its body).
function commands(text) {
  const out = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const n = text[i + 1] ?? "";
    if (quote) {
      cur += c;
      if (c === "\\" && quote === '"') cur += text[++i] ?? "";
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    if (c === ";" || c === "\n" || (c === "&" && n === "&") || (c === "|" && n === "|")) {
      out.push(cur);
      cur = "";
      if (c === "&" || c === "|") i++;
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out;
}

// The message text the guard can see for one command, or null when it cannot see one.
function messageOf(command) {
  const commit = segments(command).find((s) => GIT_COMMIT.test(s));
  if (!commit) return undefined;
  const fed = [...command.matchAll(/HEREDOC_(\d+)_/g)].map((m) => bodies[Number(m[1])]).join("\n");
  const own = command.replace(/<<HEREDOC_\d+_/g, "") + "\n" + fed;
  const file = /\s(?:-[a-zA-Z]*F[ \t]*|--file[=\s][ \t]*)(["']?)([^\s"']+)\1/.exec(commit);
  if (file && file[2] !== "-") {
    const path = resolve(input.cwd ?? process.cwd(), file[2]);
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  }
  if (/\s(?:-[a-zA-Z]*m|--message)/.test(command) || (file && fed)) return own;
  return null;
}

// A trailer starts a line, a quoted argument, a `--trailer=` value or a PowerShell `n newline;
// prose such as "a `Co-Authored-By:` line" is not one.
const TRAILER = /(?:^|[\n"'=]|`n)[ \t]*co-authored-by:[ \t]*([^\n"'`]*)/gi;

for (const command of commands(outside)) {
  const message = messageOf(command);
  if (message === undefined || message === null) continue;
  const values = new Set([...message.matchAll(TRAILER)].map((m) => m[1].trim().replace(/\s+/g, " ").toLowerCase()));
  values.delete("");
  if (values.size === 0) {
    deny(
      "Blocked by repository policy (#949): this commit has no `Co-Authored-By:` trailer. " +
        "Add exactly one, as the implement skill's 'Commit trailer' rule says, and commit again.",
    );
  }
  if (values.size > 1) {
    deny(
      `Blocked by repository policy (#949): this commit has ${values.size} different \`Co-Authored-By:\` trailers. ` +
        "Keep exactly one, as the implement skill's 'Commit trailer' rule says, and commit again.",
    );
  }
}
process.exit(0);
