#!/usr/bin/env node
// Eliminate Windows pnpm install --offline / MAX_PATH / parallel lock contention waste in isolated worktrees by linking node_modules via junctions/symlinks.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, "../..");

function defaultRunCommand(cmd, args, cwd) {
  return spawnSync(cmd, args, { cwd, encoding: "utf8" });
}

/**
 * Resolve git worktree roots (main repo root and whether cwd is a worktree).
 * @param {string} [cwd]
 * @param {{ runCommand?: typeof defaultRunCommand }} [options]
 * @returns {{ worktreeRoot: string, mainRoot: string, isWorktree: boolean }}
 */
export function resolveWorktreeRoots(cwd = DEFAULT_ROOT, { runCommand = defaultRunCommand } = {}) {
  const toplevelRes = runCommand("git", ["rev-parse", "--show-toplevel"], cwd);
  if (toplevelRes.error || toplevelRes.status !== 0) {
    const detail = (toplevelRes.stderr || toplevelRes.error?.message || `exit ${toplevelRes.status}`).trim();
    throw new Error(`Failed to determine git toplevel: ${detail}`);
  }
  const worktreeRoot = resolve(toplevelRes.stdout.trim());

  const commonDirRes = runCommand("git", ["rev-parse", "--git-common-dir"], cwd);
  if (commonDirRes.error || commonDirRes.status !== 0) {
    const detail = (commonDirRes.stderr || commonDirRes.error?.message || `exit ${commonDirRes.status}`).trim();
    throw new Error(`Failed to determine git common dir: ${detail}`);
  }
  const gitCommonDir = resolve(worktreeRoot, commonDirRes.stdout.trim());

  // In a standard git repo, gitCommonDir is worktreeRoot/.git.
  // In a secondary worktree, gitCommonDir points to the main repo's .git directory (e.g. C:/path/to/main/.git).
  const expectedDefaultGitDir = join(worktreeRoot, ".git");
  const isWorktree = gitCommonDir !== expectedDefaultGitDir;

  let mainRoot = worktreeRoot;
  if (isWorktree) {
    mainRoot = resolve(dirname(gitCommonDir));
  }

  return { worktreeRoot, mainRoot, isWorktree };
}

/**
 * Link or junction node_modules from mainRoot to worktreeRoot for specified packages.
 * @param {Object} options
 * @param {string} options.worktreeRoot
 * @param {string} options.mainRoot
 * @param {string} [options.platform]
 * @param {string[]} [options.packages]
 * @param {typeof defaultRunCommand} [options.runCommand]
 * @returns {{ linked: Array<{ pkg: string, source: string, target: string, type: string }>, skipped: Array<{ pkg: string, reason: string }> }}
 */
export function linkWorktreeDeps({
  worktreeRoot,
  mainRoot,
  platform = process.platform,
  packages = [".", "apps/server", "apps/web", "packages/rules"],
  runCommand = defaultRunCommand,
} = {}) {
  const linked = [];
  const skipped = [];

  for (const pkg of packages) {
    const source = join(mainRoot, pkg, "node_modules");
    const target = join(worktreeRoot, pkg, "node_modules");

    if (!existsSync(source)) {
      skipped.push({ pkg, reason: `source node_modules does not exist at ${source}` });
      continue;
    }

    if (existsSync(target)) {
      skipped.push({ pkg, reason: `target node_modules already exists at ${target}` });
      continue;
    }

    try {
      if (platform === "win32") {
        const res = runCommand("cmd", ["/c", "mklink", "/J", target, source]);
        if (res.error || res.status !== 0) {
          const detail = (res.stderr || res.stdout || res.error?.message || `exit ${res.status}`).trim();
          throw new Error(`mklink /J failed: ${detail}`);
        }
        linked.push({ pkg, source, target, type: "junction" });
      } else {
        symlinkSync(source, target, "dir");
        linked.push({ pkg, source, target, type: "symlink" });
      }
    } catch (err) {
      skipped.push({ pkg, reason: `failed to create link: ${err.message}` });
    }
  }

  return { linked, skipped };
}

function main() {
  try {
    const roots = resolveWorktreeRoots();
    console.log(`[link-worktree-deps] Worktree root: ${roots.worktreeRoot}`);
    console.log(`[link-worktree-deps] Main root:     ${roots.mainRoot}`);
    console.log(`[link-worktree-deps] Is worktree:   ${roots.isWorktree}`);

    if (!roots.isWorktree && roots.worktreeRoot === roots.mainRoot) {
      console.log(`[link-worktree-deps] Running in main repo; nothing to link.`);
      return;
    }

    const result = linkWorktreeDeps({
      worktreeRoot: roots.worktreeRoot,
      mainRoot: roots.mainRoot,
    });

    console.log(`[link-worktree-deps] Successfully linked ${result.linked.length} node_modules directories:`);
    for (const item of result.linked) {
      console.log(`  - ${item.pkg} (${item.type} -> ${item.source})`);
    }

    if (result.skipped.length > 0) {
      console.log(`[link-worktree-deps] Skipped ${result.skipped.length} node_modules directories:`);
      for (const item of result.skipped) {
        console.log(`  - ${item.pkg}: ${item.reason}`);
      }
    }

    if (process.platform === "win32") {
      console.log("");
      console.log(`[link-worktree-deps] REMINDER for Windows:`);
      console.log(`When executing tests, typecheck, or lint in deep worktree paths, invoke binaries directly:`);
      console.log(`  .\\node_modules\\.bin\\vitest.cmd`);
      console.log(`  .\\node_modules\\.bin\\tsc.cmd`);
      console.log(`  .\\node_modules\\.bin\\eslint.cmd`);
      console.log(`This avoids pnpm .pnpm-task-run-state-v1 MAX_PATH length errors.`);
    }
  } catch (err) {
    console.error(`[link-worktree-deps] ERROR: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main();
}
