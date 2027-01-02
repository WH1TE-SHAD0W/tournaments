import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { mergeSquashedBase } from "./merge-squashed-base.mjs";

function git(cwd, ...args) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

function write(repo, name, text) {
  writeFileSync(join(repo, name), text, "utf8");
}

/**
 * A throwaway repository. `feat` (the base pull request) changes line 2; `stack` is built on it
 * and changes line 3. Main gets an unrelated line-5 change before feat is squash-merged, so the
 * squash applies cleanly. Options: extraOnMain adds a file to the squash; stackConflict makes the
 * stacked branch change line 5 too, a real conflict with main's change.
 */
function setup({ extraOnMain = false, stackConflict = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "merge-squashed-base-test-"));
  const repo = join(root, "repo");
  git(root, "init", "-b", "main", repo);
  git(repo, "config", "user.email", "test@example.test");
  git(repo, "config", "user.name", "Test User");
  git(repo, "config", "core.autocrlf", "false");

  write(repo, "a.txt", "a\nb\nc\nd\ne\n");
  git(repo, "add", "a.txt");
  git(repo, "commit", "-m", "chore: init");

  git(repo, "checkout", "-b", "feat");
  write(repo, "a.txt", "a\nB\nc\nd\ne\n");
  git(repo, "commit", "-am", "feat: change line 2");
  const S = git(repo, "rev-parse", "HEAD");

  git(repo, "checkout", "-b", "stack");
  write(repo, "a.txt", stackConflict ? "a\nB\nZ\nd\nQ\n" : "a\nB\nZ\nd\ne\n");
  git(repo, "commit", "-am", "feat: stacked change");

  git(repo, "checkout", "main");
  write(repo, "a.txt", "a\nb\nc\nd\nE\n");
  git(repo, "commit", "-am", "chore: change line 5 on main");

  git(repo, "merge", "--squash", "feat");
  if (extraOnMain) write(repo, "extra.txt", "not part of the pull request\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-m", "feat: change line 2 (squash)");
  const M = git(repo, "rev-parse", "HEAD");

  git(repo, "checkout", "stack");
  return { root, repo, S, M };
}

describe("merge-squashed-base", () => {
  it("brings a stacked branch up to a squash-merged base where the usual merge conflicts", () => {
    const { root, repo, S, M } = setup();
    try {
      // The usual merge conflicts, although nothing contradicts. Tried on a throwaway branch.
      git(repo, "checkout", "-b", "naive");
      const naive = spawnSync("git", ["merge", "--no-edit", "main"], { cwd: repo, encoding: "utf8" });
      assert.notEqual(naive.status, 0, "the plain merge should conflict in this scenario");
      git(repo, "merge", "--abort");
      git(repo, "checkout", "stack");
      git(repo, "branch", "-D", "naive");

      const before = git(repo, "rev-parse", "HEAD");
      const result = mergeSquashedBase({ cwd: repo, head: S, squash: M });

      assert.equal(result.squash, M);
      assert.equal(result.head, S);
      assert.equal(readFileSync(join(repo, "a.txt"), "utf8"), "a\nB\nZ\nd\nE\n", "both sides survive");
      assert.equal(git(repo, "status", "--porcelain", "--untracked-files=no"), "");
      assert.equal(spawnSync("git", ["merge-base", "--is-ancestor", M, "HEAD"], { cwd: repo }).status, 0);
      assert.match(git(repo, "rev-parse", "HEAD^2"), /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, "the squash is recorded as a second parent");
      assert.notEqual(git(repo, "rev-parse", "HEAD"), before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses a squash commit with content beyond S and changes nothing", () => {
    const { root, repo, S, M } = setup({ extraOnMain: true });
    try {
      const before = git(repo, "rev-parse", "HEAD");
      assert.throws(() => mergeSquashedBase({ cwd: repo, head: S, squash: M }), /beyond S merged into M\^/);
      assert.equal(git(repo, "rev-parse", "HEAD"), before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses a worktree with uncommitted tracked changes", () => {
    const { root, repo, S, M } = setup();
    try {
      write(repo, "a.txt", "edited by hand\n");
      assert.throws(() => mergeSquashedBase({ cwd: repo, head: S, squash: M }), /uncommitted tracked changes/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses when S is not part of the branch", () => {
    const { root, repo, S, M } = setup();
    try {
      const base = git(repo, "rev-parse", "main~1");
      git(repo, "checkout", "-b", "unrelated", base);
      assert.throws(() => mergeSquashedBase({ cwd: repo, head: S, squash: M }), /not part of the current branch/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("leaves a real conflict for a person to resolve", () => {
    const { root, repo, S, M } = setup({ stackConflict: true });
    try {
      assert.throws(() => mergeSquashedBase({ cwd: repo, head: S, squash: M }), /conflicts/);
      assert.equal(git(repo, "diff", "--name-only", "--diff-filter=U"), "a.txt");
      git(repo, "merge", "--abort");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
