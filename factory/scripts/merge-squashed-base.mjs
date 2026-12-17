#!/usr/bin/env node
// Brings a stacked branch up to date after its base pull request was squash-merged (#760).
// Run in the stacked branch's worktree, once per merged base, in the order they were merged:
//   node factory/scripts/merge-squashed-base.mjs <S> <M>
//   S = the merged pull request's last commit (its head), M = the squash commit on main.
// Steps: stop unless the worktree is clean and S is in the branch; prove that M's tree equals
// merging M^ with S (so the squash added nothing else); `git merge M^` (a real conflict stops
// here for a person); `git merge -s ours M` (records the squash as merged, changes no file).
// It never rebases, resets, force-pushes or pushes. Run `git merge origin/main` after it.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

function git(cwd, args) {
  return spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function gitOut(cwd, args) {
  const res = git(cwd, args);
  if (res.error || res.status !== 0) {
    const detail = (res.stderr || res.stdout || res.error?.message || `exit ${res.status}`).trim();
    throw new Error(`git ${args.join(" ")} failed: ${detail}`);
  }
  return res.stdout.trim();
}

/**
 * @param {{ cwd: string, head: string, squash: string }} options
 * @returns {{ head: string, squash: string, parent: string, tip: string }}
 */
export function mergeSquashedBase({ cwd, head, squash }) {
  const dirty = gitOut(cwd, ["status", "--porcelain", "--untracked-files=no"]);
  if (dirty) {
    throw new Error(`Worktree ${cwd} has uncommitted tracked changes; commit them first:\n${dirty}`);
  }

  const s = gitOut(cwd, ["rev-parse", "--verify", `${head}^{commit}`]);
  const m = gitOut(cwd, ["rev-parse", "--verify", `${squash}^{commit}`]);
  if (git(cwd, ["merge-base", "--is-ancestor", s, "HEAD"]).status !== 0) {
    throw new Error(`${s} (S) is not part of the current branch; run this on the stacked branch`);
  }

  const parentRes = git(cwd, ["rev-parse", "--verify", `${m}^`]);
  if (parentRes.status !== 0) {
    throw new Error(`${m} (M) has no parent, so it is not a squash onto main`);
  }
  const parent = parentRes.stdout.trim();

  // The squash must add exactly S to M^: merging them must give the same tree as M.
  const proof = git(cwd, ["merge-tree", "--write-tree", parent, s]);
  if (proof.status !== 0) {
    throw new Error(`M^ (${parent}) and S conflict when merged, so M cannot be proven to be S alone; stop`);
  }
  const mergedTree = proof.stdout.split(/\r?\n/)[0].trim();
  const squashTree = gitOut(cwd, ["rev-parse", `${m}^{tree}`]);
  if (mergedTree !== squashTree) {
    throw new Error(`M (${m}) has content beyond S merged into M^; refusing to record it as merged`);
  }

  // Bring in the rest of main. A conflict here is real: it is left in the worktree for a person.
  const mergeParent = git(cwd, ["merge", "--no-edit", parent]);
  if (mergeParent.status !== 0) {
    throw new Error(
      `Merging M^ (${parent}) conflicts. Resolve it by hand (keep this branch's change and main's), commit, then run: git merge -s ours --no-edit ${m}`,
    );
  }

  gitOut(cwd, ["merge", "-s", "ours", "--no-edit", m]);
  return { head: s, squash: m, parent, tip: gitOut(cwd, ["rev-parse", "HEAD"]) };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2) {
    throw new Error("Usage: node factory/scripts/merge-squashed-base.mjs <S> <M>");
  }
  const [head, squash] = args;
  const result = mergeSquashedBase({ cwd: process.cwd(), head, squash });
  process.stdout.write(
    `OK: recorded squash ${result.squash.slice(0, 7)} as merged (S ${result.head.slice(0, 7)}, M^ ${result.parent.slice(0, 7)}); HEAD ${result.tip.slice(0, 7)}. Next: git merge origin/main\n`,
  );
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
