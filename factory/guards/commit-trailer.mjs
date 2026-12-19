// Commit trailer guard for every agent (#949): a `git commit` whose message the guard can see must
// carry exactly one attribution, one `Co-Authored-By:` value, repeated lines allowed. The rule
// that decides which value is right is in `.agents/skills/implement/SKILL.md` ("Commit trailer").
//
// The message is seen when it is given on the command line (`-m`, `--message`, a heredoc) or in a
// file (`-F <file>`, `--file=<file>`, read relative to the session's folder). A commit that opens
// an editor, reuses a message (`--no-edit`, `-C`, `-c`) or reads stdin from a pipe is let through.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { deny, readInput, segments } from "./lib.mjs";

const input = await readInput();
const cmd = input.command;
if (typeof cmd !== "string" || !cmd.trim()) process.exit(0);

const GIT_COMMIT = /^git(?:\s+(?:-C|-c|--git-dir|--work-tree)\s+\S+|\s+--[\w-]+=\S+)*\s+commit(?=\s|$)/;
// A heredoc body is data (a script, a message), not commands: look for commits outside it only.
const HEREDOC = /<<-?[ \t]*(["']?)([\w.-]+)\1([^\n]*)\n[\s\S]*?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g;
const outside = cmd.replace(HEREDOC, (m, q, tag, rest) => `<<${tag}${rest}`);
const commits = segments(outside).filter((s) => GIT_COMMIT.test(s));
if (!commits.length) process.exit(0);

// The message text the guard can see, or null when it cannot see one.
function messageOf(seg) {
  const file = /(?:\s-F\s*|\s--file[=\s])\s*(["']?)([^\s"']+)\1/.exec(seg);
  if (file && file[2] !== "-") {
    const path = resolve(input.cwd ?? process.cwd(), file[2]);
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  }
  if (/\s(?:-m|--message)(?:[=\s]|["'])|\s-[a-zA-Z]*m(?=\s|["'])/.test(seg) || (file && /<</.test(cmd))) return cmd;
  return null;
}

// A trailer starts a line or a quoted argument; prose such as "a `Co-Authored-By:` line" is not one.
const TRAILER = /(?:^|[\n"'])[ \t]*co-authored-by:[ \t]*([^\n"'`]*)/gi;

for (const seg of commits) {
  const message = messageOf(seg);
  if (message === null) continue;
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
