import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { checkBranch, derivePrRef, parseArgs, refreshBase } from "./check-branch.mjs";
import { writeTestRecord } from "./run-tests.mjs";

const SCRIPT_PATH = resolve(import.meta.dirname, "check-branch.mjs");

function git(cwd, ...args) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

describe("check-branch (FAC-013 / #620)", () => {
  it("derives refs/heads/pr/<N>-<slug> from branch names and explicit pr-refs", () => {
    assert.equal(derivePrRef("feat/123-add-scoring"), "refs/heads/pr/123-add-scoring");
    assert.equal(derivePrRef("chore/620-wave1-3"), "refs/heads/pr/620-wave1-3");
    assert.equal(derivePrRef("620-direct"), "refs/heads/pr/620-direct");
    assert.equal(derivePrRef("feat/123-foo", "123-custom"), "refs/heads/pr/123-custom");
    assert.equal(derivePrRef("feat/123-foo", "pr/123-custom"), "refs/heads/pr/123-custom");
    assert.equal(derivePrRef("feat/123-foo", "refs/heads/pr/123-custom"), "refs/heads/pr/123-custom");
  });

  it("parses CLI arguments and rejects invalid usage", () => {
    assert.deepEqual(parseArgs(["/tmp/wt", "feat/42-demo"]), {
      worktree: "/tmp/wt",
      branch: "feat/42-demo",
      prRef: "refs/heads/pr/42-demo",
      base: "origin/main",
    });
    assert.deepEqual(parseArgs(["/tmp/wt", "feat/42-demo", "pr/42-review", "--base", "origin/main"]), {
      worktree: "/tmp/wt",
      branch: "feat/42-demo",
      prRef: "refs/heads/pr/42-review",
      base: "origin/main",
    });
    assert.throws(() => parseArgs(["/tmp/wt"]), /Usage:/);
    assert.throws(() => parseArgs(["/tmp/wt", "b", "r", "--unknown"]), /Unknown option/);
  });

  it("fetches a clean worktree branch with commits into refs/heads/pr/<N>-<slug> and rejects dirty or empty branches", () => {
    const root = mkdtempSync(join(tmpdir(), "check-branch-test-"));
    const mainRepo = join(root, "main-repo");
    const wtRepo = join(root, "wt-repo");

    try {
      git(root, "init", "-b", "main", mainRepo);
      git(mainRepo, "config", "user.email", "test@example.test");
      git(mainRepo, "config", "user.name", "Test User");
      writeFileSync(join(mainRepo, "README.md"), "init\n", "utf8");
      git(mainRepo, "add", "README.md");
      git(mainRepo, "commit", "-m", "chore: init");

      git(mainRepo, "worktree", "add", "-b", "feat/620-empty", wtRepo, "main");

      // 1. Missing worktree fails
      assert.throws(
        () => checkBranch({ worktree: join(root, "missing"), branch: "feat/620-empty", base: "main", cwd: mainRepo }),
        /does not exist/,
      );

      // 2. Empty branch (0 commits ahead of main) fails
      assert.throws(
        () => checkBranch({ worktree: wtRepo, branch: "feat/620-empty", base: "main", cwd: mainRepo }),
        /0 commits ahead of main/,
      );

      // 3. Dirty tracked file fails before fetching
      writeFileSync(join(wtRepo, "README.md"), "uncommitted edit\n", "utf8");
      assert.throws(
        () => checkBranch({ worktree: wtRepo, branch: "feat/620-empty", base: "main", cwd: mainRepo }),
        /uncommitted tracked changes/,
      );

      // 4. Clean worktree with 1 commit succeeds and creates refs/heads/pr/620-empty
      git(wtRepo, "add", "README.md");
      git(wtRepo, "commit", "-m", "feat: add change");

      const cliRes = spawnSync(process.execPath, [SCRIPT_PATH, wtRepo, "feat/620-empty", "--base", "main"], {
        cwd: mainRepo,
        encoding: "utf8",
      });
      assert.equal(cliRes.status, 0, cliRes.stderr);
      assert.match(cliRes.stdout, /OK: fetched feat\/620-empty -> refs\/heads\/pr\/620-empty \(1 commit\(s\) ahead of main\)/);
      const rev = git(mainRepo, "rev-parse", "--verify", "refs/heads/pr/620-empty");
      assert.ok(rev.length >= 7);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses an app branch without a passing run-tests record for exactly its tip (#772)", () => {
    const root = mkdtempSync(join(tmpdir(), "check-branch-record-"));
    const mainRepo = join(root, "main-repo");
    const wtRepo = join(root, "wt-repo");

    try {
      git(root, "init", "-b", "main", mainRepo);
      git(mainRepo, "config", "user.email", "test@example.test");
      git(mainRepo, "config", "user.name", "Test User");
      writeFileSync(join(mainRepo, "README.md"), "init\n", "utf8");
      git(mainRepo, "add", "README.md");
      git(mainRepo, "commit", "-m", "chore: init");
      const mainSha = git(mainRepo, "rev-parse", "HEAD");

      git(mainRepo, "worktree", "add", "-b", "feat/772-app", wtRepo, "main");
      mkdirSync(join(wtRepo, "apps", "server"), { recursive: true });
      writeFileSync(join(wtRepo, "apps", "server", "tap.ts"), "export const tap = 1;\n", "utf8");
      git(wtRepo, "add", "apps/server/tap.ts");
      git(wtRepo, "commit", "-m", "feat(server): add tap");
      const tipSha = git(wtRepo, "rev-parse", "HEAD");

      const check = () => checkBranch({ worktree: wtRepo, branch: "feat/772-app", base: "main", cwd: mainRepo });

      // 1. No record at all
      assert.throws(check, /no test record/);

      // 2. A passing record for an older commit does not count
      writeTestRecord(wtRepo, { commit: mainSha, package: "server", result: "passed", repeatedFiles: [] });
      assert.throws(check, /Test record is for .* but feat\/772-app is at/);

      // 3. A record for the tip that is not a pass is refused
      writeTestRecord(wtRepo, { commit: tipSha, package: "server", result: "not-proven", repeatedFiles: [] });
      assert.throws(check, /says not-proven, not passed/);

      // 4. A passing record for exactly the tip is accepted
      writeTestRecord(wtRepo, { commit: tipSha, package: "server", result: "passed", repeatedFiles: [] });
      const result = check();
      assert.equal(result.testRecord.commit, tipSha);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("compares with a freshly fetched origin/main, not a stale local main (#947)", () => {
    const root = mkdtempSync(join(tmpdir(), "check-branch-origin-"));
    const seed = join(root, "seed");
    const remote = join(root, "origin.git");
    const mainRepo = join(root, "main-repo");
    const wtRepo = join(root, "wt-repo");

    try {
      git(root, "init", "-b", "main", seed);
      git(seed, "config", "user.email", "test@example.test");
      git(seed, "config", "user.name", "Test User");
      writeFileSync(join(seed, "README.md"), "init\n", "utf8");
      git(seed, "add", "README.md");
      git(seed, "commit", "-m", "chore: init");
      git(root, "clone", "--bare", seed, remote);
      git(root, "clone", remote, mainRepo);
      git(mainRepo, "config", "user.email", "test@example.test");
      git(mainRepo, "config", "user.name", "Test User");

      // origin/main gains a merged app change that the main checkout's local main never pulls.
      git(seed, "remote", "add", "origin", remote);
      mkdirSync(join(seed, "apps", "server"), { recursive: true });
      writeFileSync(join(seed, "apps", "server", "tap.ts"), "export const tap = 1;\n", "utf8");
      git(seed, "add", "apps/server/tap.ts");
      git(seed, "commit", "-m", "feat(server): merged elsewhere");
      git(seed, "push", "origin", "main");

      // A slot branch made from the newer origin/main that changes docs only.
      git(seed, "worktree", "add", "-b", "chore/947-docs", wtRepo, "main");
      writeFileSync(join(wtRepo, "NOTES.md"), "docs\n", "utf8");
      git(wtRepo, "add", "NOTES.md");
      git(wtRepo, "commit", "-m", "docs: notes");

      // The stale local main would count the merged commit and demand a test record for apps/.
      assert.throws(
        () => checkBranch({ worktree: wtRepo, branch: "chore/947-docs", base: "main", cwd: mainRepo }),
        /no test record/,
      );

      // The default base fetches origin first and reports only the branch's own commit.
      const result = checkBranch({ worktree: wtRepo, branch: "chore/947-docs", cwd: mainRepo });
      assert.equal(result.base, "origin/main");
      assert.equal(result.commitCount, 1);
      assert.equal(result.testRecord, null);
      assert.notEqual(git(mainRepo, "rev-parse", "main"), git(mainRepo, "rev-parse", "origin/main"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fetches only remote-tracking bases and explains a failed fetch (#947)", () => {
    const calls = [];
    const run = (fail) => (cmd, args) => {
      calls.push(args.join(" "));
      if (args[0] === "remote") return { status: 0, stdout: "origin\n" };
      return fail ? { status: 128, stderr: "fatal: unable to access" } : { status: 0, stdout: "" };
    };
    assert.equal(refreshBase({ base: "origin/main", cwd: ".", runCommand: run(false) }), true);
    assert.ok(calls.includes("fetch origin main"));
    calls.length = 0;
    assert.equal(refreshBase({ base: "main", cwd: ".", runCommand: run(false) }), false);
    assert.equal(refreshBase({ base: "feat/12-x", cwd: ".", runCommand: run(false) }), false);
    assert.equal(refreshBase({ base: "origin/main~1", cwd: ".", runCommand: run(false) }), false);
    assert.deepEqual(calls, ["remote"]);
    assert.throws(() => refreshBase({ base: "origin/main", cwd: ".", runCommand: run(true) }), /--base <ref>/);
  });
});
