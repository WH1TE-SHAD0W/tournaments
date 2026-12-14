// Edit guard (`edit-guard: design` in factory/agents/), for developer and tester (ADR 0012).
// `design/` holds the owner's v0 exports: the only source of screen design. Agents port it into
// apps/web/src/ and never change it. The main session is not gated, so the owner can still ask
// Claude to drop a new v0 export in.
import path from "node:path";
import { readInput, deny } from "./lib.mjs";

const input = await readInput();
const file = input.path;
if (typeof file !== "string" || !file) process.exit(0);

const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.env.FACTORY_ROOT || input.cwd || process.cwd());
const rel = path.relative(root, path.resolve(root, file)).replace(/\\/g, "/");
// Also catch a worktree checkout (…/.claude/worktrees/<name>/design/…).
if (/^design\//i.test(rel) || /(^|\/)\.claude\/worktrees\/[^/]+\/design\//i.test(rel)) {
  deny(
    "design/ is the owner's v0 design and is read-only for you (ADR 0012). Port it into " +
      "apps/web/src/features/<feature>/ instead. If the design is missing or wrong, stop and tell " +
      "the supervisor what the owner needs to make in v0.",
  );
}
process.exit(0);
