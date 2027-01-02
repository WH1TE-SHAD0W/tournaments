// Advice, not a limit: when a session starts a `designer`, says what this environment lacks for design work
// (sites that aren't allowed, Safari's engine) and how to ask the person for it. An agent can't ask by itself; the session
// that starts it can. It never blocks, says nothing when all is there, and speaks once per session.
//
// Wired for Claude Code only, as graph-hint is; elsewhere the first line of `designer`'s work does the job.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { advise, readInput } from "./lib.mjs";

try {
  const { starts, session } = await readInput();
  if (starts === "designer") {
    const dir = join(tmpdir(), "factory-design-tools");
    mkdirSync(dir, { recursive: true });
    if (session) writeFileSync(join(dir, createHash("sha256").update(session).digest("hex")), "", { flag: "wx" }); // fails the second time
    const { ask, look } = await import("../scripts/design-tools.mjs");
    const text = ask(look());
    if (text) advise(text);
  }
} catch {
  // Advice is never worth a failed tool call.
}
process.exitCode = 0;
