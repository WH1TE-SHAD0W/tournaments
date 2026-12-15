#!/usr/bin/env node
// Pre-review coordinator guard: verifies a builder worktree is clean of tracked edits,
// fetches <worktree> <branch> into refs/heads/pr/<N>-<slug>, and confirms main..<ref>
// has at least one commit before invoking reviewer. Zero external npm dependencies.
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, "../..");

/**
 * Derive `refs/heads/pr/<N>-<slug>` from a branch name or explicit `<pr-ref>`.
 * @param {string} branch
 * @param {string | null} [prRef]
 * @returns {string}
 */
export function derivePrRef(branch, prRef = null) {
  if (prRef !== null && prRef !== undefined && String(prRef).trim() !== "") {
    const raw = String(prRef).trim().replace(/^\/+/, "");
    if (raw.startsWith("refs/heads/")) return raw;
    if (raw.startsWith("pr/")) return `refs/heads/${raw}`;
    return `refs/heads/pr/${raw}`;
  }

  const cleanBranch = String(branch ?? "")
    .trim()
    .replace(/^refs\/heads\//, "");
  if (!cleanBranch) {
    throw new Error("Branch name cannot be empty");
  }

  const slashIdx = cleanBranch.indexOf("/");
  const slug = slashIdx >= 0 ? cleanBranch.slice(slashIdx + 1) : cleanBranch;
  if (!slug) {
    throw new Error(`Cannot derive PR ref slug from branch: ${branch}`);
  }
  return `refs/heads/pr/${slug}`;
}

/**
 * Parse CLI arguments for check-branch.
 * @param {string[]} argv
 * @returns {{ worktree: string, branch: string, prRef: string, base: string }}
 */
export function parseArgs(argv) {
  let base = "main";
  const positional = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--base") {
      if (i + 1 >= argv.length) {
        throw new Error("Missing value for --base");
      }
      base = argv[i + 1];
      i += 1;
      continue;
    }
    if (arg.startsWith("--base=")) {
      base = arg.slice("--base=".length);
      continue;
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    }
    positional.push(arg);
  }

  if (positional.length < 2 || positional.length > 3) {
    throw new Error("Usage: node factory/scripts/check-branch.mjs <worktree> <branch> [<pr-ref>] [--base <ref>]");
  }

  const [worktree, branch, rawPrRef = null] = positional;
  const prRef = derivePrRef(branch, rawPrRef);
  return { worktree, branch, prRef, base };
}

function defaultRunCommand(cmd, args, cwd) {
  return spawnSync(cmd, args, { cwd, encoding: "utf8" });
}

/**
 * Fetch `<worktree> <branch>` into `<prRef>` and verify `<base>..<prRef>` has >0 commits
 * and `<worktree>` has no uncommitted tracked edits.
 * @param {{
 *   worktree: string,
 *   branch: string,
 *   prRef?: string,
 *   base?: string,
 *   cwd?: string,
 *   runCommand?: typeof defaultRunCommand,
 *   pathExists?: (p: string) => boolean
 * }} options
 * @returns {{ worktree: string, branch: string, prRef: string, base: string, commitCount: number }}
 */
export function checkBranch({
  worktree,
  branch,
  prRef: rawPrRef,
  base = "main",
  cwd = DEFAULT_ROOT,
  runCommand = defaultRunCommand,
  pathExists = existsSync,
}) {
  const worktreePath = resolve(cwd, worktree);
  if (!pathExists(worktreePath)) {
    throw new Error(`Worktree path does not exist: ${worktreePath}`);
  }

  const prRef = derivePrRef(branch, rawPrRef);

  const statusRes = runCommand("git", ["-C", worktreePath, "status", "--porcelain", "--untracked-files=no"], cwd);
  if (statusRes.error || statusRes.status !== 0) {
    const detail = (statusRes.stderr || statusRes.stdout || statusRes.error?.message || `exit ${statusRes.status}`).trim();
    throw new Error(`Failed to inspect worktree status at ${worktreePath}: ${detail}`);
  }
  const dirtyLines = (statusRes.stdout || "").trim();
  if (dirtyLines) {
    throw new Error(`Worktree ${worktreePath} has uncommitted tracked changes:\n${dirtyLines}`);
  }

  const fetchRes = runCommand("git", ["fetch", worktreePath, `+${branch}:${prRef}`], cwd);
  if (fetchRes.error || fetchRes.status !== 0) {
    const detail = (fetchRes.stderr || fetchRes.stdout || fetchRes.error?.message || `exit ${fetchRes.status}`).trim();
    throw new Error(`Failed to fetch ${branch} from ${worktreePath} into ${prRef}: ${detail}`);
  }

  const countRes = runCommand("git", ["rev-list", "--count", `${base}..${prRef}`], cwd);
  if (countRes.error || countRes.status !== 0) {
    const detail = (countRes.stderr || countRes.stdout || countRes.error?.message || `exit ${countRes.status}`).trim();
    throw new Error(`Failed to count commits for ${base}..${prRef}: ${detail}`);
  }

  const commitCount = Number.parseInt((countRes.stdout || "").trim(), 10);
  if (!Number.isInteger(commitCount) || commitCount <= 0) {
    throw new Error(`Branch ${branch} (${prRef}) has 0 commits ahead of ${base}; nothing to review.`);
  }

  return {
    worktree: worktreePath,
    branch,
    prRef,
    base,
    commitCount,
  };
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const result = checkBranch({ ...parsed, cwd: process.cwd() });
  process.stdout.write(`OK: fetched ${result.branch} -> ${result.prRef} (${result.commitCount} commit(s) ahead of ${result.base})\n`);
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
})();

if (isMain) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}
