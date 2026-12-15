import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveWorktreeRoots, linkWorktreeDeps } from "./link-worktree-deps.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");

describe("link-worktree-deps", () => {
  it("resolveWorktreeRoots works on the main repo or current worktree", () => {
    const roots = resolveWorktreeRoots(ROOT);
    assert.ok(roots.worktreeRoot);
    assert.ok(roots.mainRoot);
    assert.equal(typeof roots.isWorktree, "boolean");
  });

  it("resolveWorktreeRoots and linkWorktreeDeps test with a temp git repo and worktree", () => {
    const tmpBase = mkdtempSync(join(tmpdir(), "worktree-test-"));
    const mainRepoDir = join(tmpBase, "main-repo");
    const worktreeDir = join(tmpBase, "wt-repo");

    try {
      mkdirSync(mainRepoDir, { recursive: true });

      // Initialize git repo
      const run = (cmd, args, cwd) => spawnSync(cmd, args, { cwd, encoding: "utf8" });

      let res = run("git", ["init", "-b", "main"], mainRepoDir);
      if (res.status !== 0) {
        // Fallback if git init -b isn't supported in older git versions
        run("git", ["init"], mainRepoDir);
        run("git", ["checkout", "-b", "main"], mainRepoDir);
      }
      run("git", ["config", "user.name", "Test User"], mainRepoDir);
      run("git", ["config", "user.email", "test@example.com"], mainRepoDir);

      writeFileSync(join(mainRepoDir, "README.md"), "# Test", "utf8");
      run("git", ["add", "README.md"], mainRepoDir);
      run("git", ["commit", "-m", "init"], mainRepoDir);

      // Create a node_modules in mainRepoDir
      const mainMod = join(mainRepoDir, "node_modules");
      mkdirSync(mainMod, { recursive: true });
      writeFileSync(join(mainMod, "placeholder.txt"), "hello", "utf8");

      // Add a worktree (use detached HEAD or new branch to avoid 'main is already used' error in git init repo)
      const wtRes = run("git", ["worktree", "add", "--detach", worktreeDir, "main"], mainRepoDir);
      assert.equal(wtRes.status, 0, `git worktree add failed: ${wtRes.stderr}`);

      // Test resolveWorktreeRoots inside worktreeDir
      const roots = resolveWorktreeRoots(worktreeDir);
      assert.equal(resolve(roots.worktreeRoot), resolve(worktreeDir));
      assert.equal(resolve(roots.mainRoot), resolve(mainRepoDir));
      assert.equal(roots.isWorktree, true);

      // Test linkWorktreeDeps
      const linkResult = linkWorktreeDeps({
        worktreeRoot: roots.worktreeRoot,
        mainRoot: roots.mainRoot,
        packages: ["."],
        platform: process.platform,
      });

      assert.equal(linkResult.linked.length, 1);
      assert.equal(linkResult.linked[0].pkg, ".");
      const targetMod = join(worktreeDir, "node_modules");
      assert.ok(existsSync(targetMod));
      assert.ok(existsSync(join(targetMod, "placeholder.txt")));

      // Test skipping when target already exists
      const secondLinkResult = linkWorktreeDeps({
        worktreeRoot: roots.worktreeRoot,
        mainRoot: roots.mainRoot,
        packages: ["."],
        platform: process.platform,
      });
      assert.equal(secondLinkResult.linked.length, 0);
      assert.equal(secondLinkResult.skipped.length, 1);
      assert.match(secondLinkResult.skipped[0].reason, /already exists/);

      // Test skipping when source node_modules does not exist
      rmSync(mainMod, { recursive: true, force: true });
      rmSync(targetMod, { recursive: true, force: true });
      const missingSourceResult = linkWorktreeDeps({
        worktreeRoot: roots.worktreeRoot,
        mainRoot: roots.mainRoot,
        packages: ["."],
        platform: process.platform,
      });
      assert.equal(missingSourceResult.linked.length, 0);
      assert.equal(missingSourceResult.skipped.length, 1);
      assert.match(missingSourceResult.skipped[0].reason, /does not exist/);

    } finally {
      rmSync(tmpBase, { recursive: true, force: true });
    }
  });
});
