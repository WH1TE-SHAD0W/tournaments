import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { classify, crashedFiles, hasOtherFailure, parseTotals, readTestRecord, runTests } from "./run-tests.mjs";

const CRASH = 3221226505;
const PLAYERS = "src/modules/players/players.test.ts";

// Sample outputs in the shape Vitest prints them.
const CLEAN = [
  " ✓ src/modules/tap/tap.test.ts (4 tests) 120ms",
  "",
  " Test Files  1 passed (1)",
  "      Tests  4 passed (4)",
].join("\n");

const CRASH_OUTPUT = [
  " ✓ src/modules/tap/tap.test.ts (4 tests) 120ms",
  ` FAIL  ${PLAYERS} [ ${PLAYERS} ]`,
  "Error: [vitest-worker]: Worker exited unexpectedly",
  "",
  " Test Files  1 failed | 1 passed (2)",
].join("\n");

const PASS_ALONE = [
  ` ✓ ${PLAYERS} (6 tests) 300ms`,
  "",
  " Test Files  1 passed (1)",
  "      Tests  6 passed (6)",
].join("\n");

const ASSERTION = [
  " FAIL  src/modules/tap/tap.test.ts > tap > counts the point",
  "AssertionError: expected 3 to equal 2",
  "",
  " Test Files  1 failed (1)",
  "      Tests  1 failed | 3 passed (4)",
].join("\n");

const CRASH_AND_ASSERTION = [
  " FAIL  src/modules/tap/tap.test.ts > tap > counts the point",
  "AssertionError: expected 3 to equal 2",
  ` FAIL  ${PLAYERS} [ ${PLAYERS} ]`,
  "Error: [vitest-worker]: Worker exited unexpectedly",
].join("\n");

function git(cwd, ...args) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

/** A throwaway repository with one package and one commit. */
function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), "run-tests-test-"));
  git(root, "init", "-b", "main");
  git(root, "config", "user.email", "test@example.test");
  git(root, "config", "user.name", "Test User");
  mkdirSync(join(root, "apps", "server"), { recursive: true });
  writeFileSync(join(root, "apps", "server", "package.json"), '{"name":"@tournaments/server"}\n', "utf8");
  git(root, "add", "apps/server/package.json");
  git(root, "commit", "-m", "chore: init");
  return root;
}

/**
 * A fake Vitest: the first argument list is the full run (no files), later calls repeat named files.
 * `full` is the answer to the full run; `alone` maps each file to its answer when run by itself.
 */
function fakeVitest(full, alone = {}) {
  const calls = [];
  const runVitest = (pkgDir, files) => {
    calls.push(files);
    if (files.length === 0) return full;
    const answer = alone[files[0]];
    if (!answer) throw new Error(`unexpected repeat of ${files[0]}`);
    return answer;
  };
  return { runVitest, calls };
}

describe("run-tests (#772)", () => {
  it("classifies sample outputs: only a clean run and a crash that passes alone are not failures", () => {
    assert.deepEqual(classify({ exitCode: 0, output: CLEAN }).result, "passed");
    assert.equal(classify({ exitCode: CRASH, output: CRASH_OUTPUT }).result, "crash");
    assert.deepEqual(classify({ exitCode: CRASH, output: CRASH_OUTPUT }).files, [PLAYERS]);
    assert.equal(classify({ exitCode: 1, output: ASSERTION }).result, "failed");
    assert.equal(classify({ exitCode: CRASH, output: CRASH_AND_ASSERTION }).result, "failed");
    assert.equal(classify({ exitCode: CRASH, output: "Error: worker died" }).result, "failed");
    assert.equal(classify({ exitCode: 2, output: CLEAN }).result, "failed");
  });

  it("finds the named files and the other failures in the sample outputs", () => {
    assert.deepEqual(crashedFiles(CRASH_OUTPUT), [PLAYERS]);
    assert.equal(hasOtherFailure(CRASH_OUTPUT), false);
    assert.equal(hasOtherFailure(ASSERTION), true);
    assert.equal(hasOtherFailure(CRASH_AND_ASSERTION), true);
    assert.deepEqual(parseTotals(CLEAN), { testFiles: "1 passed (1)", tests: "4 passed (4)" });
  });

  it("records a clean run for its HEAD commit without repeating anything", () => {
    const root = makeRepo();
    try {
      const head = git(root, "rev-parse", "HEAD");
      const { runVitest, calls } = fakeVitest({ exitCode: 0, output: CLEAN });
      const record = runTests({ cwd: root, pkg: "server", runVitest });
      assert.equal(record.result, "passed");
      assert.deepEqual(record.repeatedFiles, []);
      assert.equal(record.commit, head);
      assert.equal(record.totals.tests, "4 passed (4)");
      assert.deepEqual(calls, [[]]);
      assert.equal(readTestRecord(root).commit, head);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("repeats only the file named by a crash, and passes when it passes alone", () => {
    const root = makeRepo();
    try {
      const { runVitest, calls } = fakeVitest(
        { exitCode: CRASH, output: CRASH_OUTPUT },
        { [PLAYERS]: { exitCode: 0, output: PASS_ALONE } },
      );
      const record = runTests({ cwd: root, pkg: "server", runVitest });
      assert.equal(record.result, "passed");
      assert.deepEqual(record.repeatedFiles, [PLAYERS]);
      assert.deepEqual(calls, [[], [PLAYERS]]);
      assert.deepEqual(readTestRecord(root).repeatedFiles, [PLAYERS]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("records not-proven when the named file crashes again alone", () => {
    const root = makeRepo();
    try {
      const { runVitest } = fakeVitest(
        { exitCode: CRASH, output: CRASH_OUTPUT },
        { [PLAYERS]: { exitCode: CRASH, output: CRASH_OUTPUT } },
      );
      const record = runTests({ cwd: root, pkg: "server", runVitest });
      assert.equal(record.result, "not-proven");
      assert.deepEqual(record.repeatedFiles, []);
      assert.equal(readTestRecord(root).result, "not-proven");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("records a failed assertion as failed and repeats nothing", () => {
    const root = makeRepo();
    try {
      const { runVitest, calls } = fakeVitest({ exitCode: 1, output: ASSERTION });
      const record = runTests({ cwd: root, pkg: "server", runVitest });
      assert.equal(record.result, "failed");
      assert.deepEqual(calls, [[]]);
      assert.equal(record.reason, "exit code 1");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("records a crash together with a failed assertion as failed and repeats nothing", () => {
    const root = makeRepo();
    try {
      const { runVitest, calls } = fakeVitest({ exitCode: CRASH, output: CRASH_AND_ASSERTION });
      const record = runTests({ cwd: root, pkg: "server", runVitest });
      assert.equal(record.result, "failed");
      assert.deepEqual(calls, [[]]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses to run with uncommitted tracked changes and writes no record", () => {
    const root = makeRepo();
    try {
      writeFileSync(join(root, "apps", "server", "package.json"), '{"name":"changed"}\n', "utf8");
      const { runVitest, calls } = fakeVitest({ exitCode: 0, output: CLEAN });
      assert.throws(() => runTests({ cwd: root, pkg: "server", runVitest }), /uncommitted tracked changes/);
      assert.deepEqual(calls, []);
      assert.equal(readTestRecord(root), null);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
