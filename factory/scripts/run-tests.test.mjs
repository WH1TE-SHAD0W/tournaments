import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import {
  ROUTE_TREE,
  classify,
  crashedFiles,
  ensureVitestLink,
  explainFailure,
  hasOtherFailure,
  linkMissingDeps,
  parseTotals,
  readReport,
  readTestRecord,
  restoreRouteTreeNoise,
  runTests,
  summaryLine,
  withDatabase,
  worktreeDatabaseName,
} from "./run-tests.mjs";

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

/** makeRepo() plus a committed web package and route tree. */
function makeWebRepo() {
  const root = makeRepo();
  mkdirSync(join(root, "apps", "web", "src"), { recursive: true });
  writeFileSync(join(root, "apps", "web", "package.json"), '{"name":"@tournaments/web"}\n', "utf8");
  writeFileSync(join(root, ROUTE_TREE), "export const a = 1;\nexport const b = 2;\n", "utf8");
  git(root, "add", "apps/web");
  git(root, "commit", "-m", "chore: web");
  return root;
}

const crlf = (root) =>
  writeFileSync(join(root, ROUTE_TREE), "export const a = 1;\r\nexport const b = 2;\r\n", "utf8");

describe("run-tests worktree noise (#946)", () => {
  it("restores a route tree with line-ending changes only, before and after the run, twice in a row", () => {
    const root = makeWebRepo();
    try {
      const lines = [];
      // Vitest's router plugin rewrites the file with CRLF on every run.
      const runVitest = () => {
        crlf(root);
        return { exitCode: 0, output: CLEAN };
      };
      crlf(root);
      for (let i = 0; i < 2; i++) {
        const record = runTests({ cwd: root, pkg: "web", runVitest, log: (l) => lines.push(l) });
        assert.equal(record.result, "passed");
        assert.equal(git(root, "status", "--porcelain", "--untracked-files=no"), "");
      }
      assert.ok(lines.some((l) => l.startsWith(`restored ${ROUTE_TREE}`)));
      assert.equal(readFileSync(join(root, ROUTE_TREE), "utf8"), "export const a = 1;\nexport const b = 2;\n");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps a real route change and still refuses to run", () => {
    const root = makeWebRepo();
    try {
      writeFileSync(join(root, ROUTE_TREE), "export const a = 1;\r\nexport const c = 3;\r\n", "utf8");
      assert.equal(restoreRouteTreeNoise(root), false);
      const { runVitest, calls } = fakeVitest({ exitCode: 0, output: CLEAN });
      assert.throws(() => runTests({ cwd: root, pkg: "web", runVitest }), /uncommitted tracked changes/);
      assert.deepEqual(calls, []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("links a missing package Vitest to the root's, in a worktree to the main checkout's, and says so", () => {
    const root = makeRepo();
    const wt = join(mkdtempSync(join(tmpdir(), "run-tests-wt-")), "wt");
    try {
      mkdirSync(join(root, "node_modules", "vitest"), { recursive: true });
      writeFileSync(join(root, "node_modules", "vitest", "vitest.mjs"), "// fake\n", "utf8");
      git(root, "worktree", "add", "-b", "chore/946-x", wt, "main");

      const lines = [];
      const { runVitest } = fakeVitest({ exitCode: 0, output: CLEAN });
      const record = runTests({ cwd: wt, pkg: "server", runVitest, env: {}, log: (l) => lines.push(l) });
      assert.equal(record.result, "passed");
      const link = join(wt, "apps", "server", "node_modules", "vitest");
      assert.ok(existsSync(join(link, "vitest.mjs")));
      assert.equal(realpathSync(link), realpathSync(join(root, "node_modules", "vitest")));
      // The worktree's root node_modules is linked to the main checkout's, then the package's Vitest.
      assert.ok(lines.includes(`linked ${join(wt, "node_modules")} -> ${join(root, "node_modules")}`));
      assert.ok(lines.some((l) => l.startsWith(`linked ${link} -> `)));

      // The link names the real folder, not a path through the worktree, so it outlives the worktree.
      assert.equal(readlinkSync(link), realpathSync(join(root, "node_modules", "vitest")));
      // Already linked: nothing more to do.
      assert.equal(ensureVitestLink(join(wt, "apps", "server"), [wt, root]), null);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(dirname(wt), { recursive: true, force: true });
    }
  });

  it("links a worktree's missing package node_modules to the main checkout's", () => {
    const root = makeRepo();
    const wt = join(mkdtempSync(join(tmpdir(), "run-tests-wt-")), "wt");
    try {
      mkdirSync(join(root, "apps", "server", "node_modules", "hono"), { recursive: true });
      git(root, "worktree", "add", "-b", "chore/946-y", wt, "main");
      const lines = [];
      const linked = linkMissingDeps(wt, { log: (l) => lines.push(l) });
      assert.deepEqual(linked, [join(wt, "apps", "server", "node_modules")]);
      assert.ok(existsSync(join(wt, "apps", "server", "node_modules", "hono")));
      assert.equal(lines.length, 1);
      // The main checkout itself links nothing.
      assert.deepEqual(linkMissingDeps(root), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(dirname(wt), { recursive: true, force: true });
    }
  });

  it("says what to do when the package Vitest is there but broken", () => {
    const root = makeRepo();
    try {
      mkdirSync(join(root, "node_modules", "vitest"), { recursive: true });
      writeFileSync(join(root, "node_modules", "vitest", "vitest.mjs"), "// fake\n", "utf8");
      mkdirSync(join(root, "apps", "server", "node_modules", "vitest"), { recursive: true });
      const lines = [];
      assert.equal(ensureVitestLink(join(root, "apps", "server"), [root], { log: (l) => lines.push(l) }), null);
      assert.match(lines[0], /exists but has no vitest\.mjs; remove it or run pnpm install/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("links nothing when no root Vitest exists", () => {
    const root = makeRepo();
    try {
      assert.equal(ensureVitestLink(join(root, "apps", "server"), [root]), null);
      assert.equal(existsSync(join(root, "apps", "server", "node_modules")), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("run-tests database per worktree and failure reasons (#948)", () => {
  const LOCAL = "postgres://tournaments:tournaments@localhost:5432/tournaments";

  it("gives a linked worktree its own database, created when missing, and passes it to Vitest", () => {
    const root = makeRepo();
    const wt = join(mkdtempSync(join(tmpdir(), "run-tests-db-")), "Slot-B.2");
    try {
      git(root, "worktree", "add", "-b", "chore/948-x", wt, "main");
      assert.equal(worktreeDatabaseName(root), null);
      assert.equal(worktreeDatabaseName(wt), "tournaments_slot_b_2");

      const ensured = [];
      const seen = [];
      const lines = [];
      const runVitest = (pkgDir, files, env) => {
        seen.push(env.DATABASE_URL);
        return { exitCode: 0, output: CLEAN };
      };
      const ensureDatabase = (serverDir, adminUrl, name) => {
        ensured.push([adminUrl, name]);
        return "created";
      };
      const record = runTests({
        cwd: wt,
        pkg: "server",
        runVitest,
        ensureDatabase,
        env: { DATABASE_URL: LOCAL },
        log: (l) => lines.push(l),
      });
      assert.deepEqual(ensured, [[LOCAL, "tournaments_slot_b_2"]]);
      assert.deepEqual(seen, ["postgres://tournaments:tournaments@localhost:5432/tournaments_slot_b_2"]);
      assert.equal(record.database, "tournaments_slot_b_2");
      assert.ok(lines.includes("test database: tournaments_slot_b_2 (created; one per worktree)"));
      assert.ok(!lines.some((l) => l.includes("tournaments:tournaments@")), "the URL is never logged");

      // Two worktrees never share a database.
      const other = join(dirname(wt), "slot-c");
      git(root, "worktree", "add", "-b", "chore/948-y", other, "main");
      assert.notEqual(worktreeDatabaseName(other), worktreeDatabaseName(wt));
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(dirname(wt), { recursive: true, force: true });
    }
  });

  it("keeps the main checkout's database and invents none without DATABASE_URL", () => {
    const root = makeRepo();
    try {
      const seen = [];
      const runVitest = (pkgDir, files, env) => {
        seen.push(env.DATABASE_URL);
        return { exitCode: 0, output: CLEAN };
      };
      const ensureDatabase = () => assert.fail("no database is created in the main checkout");
      runTests({ cwd: root, pkg: "server", runVitest, ensureDatabase, env: { DATABASE_URL: LOCAL } });
      runTests({ cwd: root, pkg: "server", runVitest, ensureDatabase, env: {} });
      assert.deepEqual(seen, [LOCAL, undefined]);
      assert.equal(withDatabase(LOCAL, "tournaments_x"), `${LOCAL}_x`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Vitest 5 prints no line for a passed file when its output is a pipe: only RUN and the summary.
  const CUT = [" RUN  v5.1.2 /repo/apps/server", "", " Test Files  2 passed (3)", "      Tests  4 passed (4)"].join("\n");
  const LISTED = () => ["src/a.test.ts", "src/b.test.ts", "src/c.test.ts"];

  it("names the file that never reported, from the JSON report, when a run fails with no failed test", () => {
    const reported = new Set(["src/a.test.ts", "src/b.test.ts"]);
    assert.equal(explainFailure(CUT, { reported, listFiles: LISTED }), "no test failed, but src/c.test.ts never reported");
    assert.equal(explainFailure(ASSERTION, { reported, listFiles: LISTED }), null);
    assert.equal(
      explainFailure(`${CUT}\nError: [vitest-worker]: Worker exited unexpectedly`, { reported, listFiles: LISTED }),
      "no test failed, but src/c.test.ts never reported; crash class: a worker crash",
    );
    assert.equal(
      explainFailure(CRASH_OUTPUT, { reported, listFiles: LISTED }),
      `no test failed, but ${PLAYERS} failed to run; crash class: a worker crash`,
    );
    assert.equal(
      explainFailure(CUT, { reported: null, listFiles: LISTED }),
      "no test failed, but Vitest wrote no per-file report, so the run was cut before its end",
    );
    assert.equal(
      explainFailure(CUT, { reported: new Set(LISTED()), listFiles: LISTED }),
      "no test failed, but the guard could not tell which file; read the Vitest output",
    );
  });

  it("reads the JSON report's files relative to the package", () => {
    const root = mkdtempSync(join(tmpdir(), "run-tests-report-"));
    try {
      const pkgDir = join(root, "apps", "server");
      const file = join(root, "report.json");
      writeFileSync(file, JSON.stringify({ testResults: [{ name: join(pkgDir, "src", "a.test.ts") }] }), "utf8");
      assert.deepEqual([...readReport(file, pkgDir)], ["src/a.test.ts"]);
      assert.equal(readReport(join(root, "missing.json"), pkgDir), null);
      // Through a link to the package, the report's real paths still come out package-relative.
      mkdirSync(join(pkgDir, "src"), { recursive: true });
      const viaLink = join(root, "via-link");
      symlinkSync(pkgDir, viaLink, process.platform === "win32" ? "junction" : "dir");
      writeFileSync(file, JSON.stringify({ testResults: [{ name: join(realpathSync(pkgDir), "src", "a.test.ts") }] }), "utf8");
      assert.deepEqual([...readReport(file, viaLink)], ["src/a.test.ts"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("records the reason of a cut run, and the CLI's last output line states it", () => {
    const root = makeRepo();
    try {
      // A fake Vitest: `list` names three files, `run` reports two of them and exits 1, as a cut run does.
      const bin = join(root, "apps", "server", "node_modules", "vitest");
      mkdirSync(bin, { recursive: true });
      writeFileSync(
        join(bin, "vitest.mjs"),
        [
          'import { writeFileSync } from "node:fs";',
          'import { join } from "node:path";',
          "const args = process.argv.slice(2);",
          'if (args[0] === "list") { console.log("src/a.test.ts\\nsrc/b.test.ts\\nsrc/c.test.ts"); process.exit(0); }',
          'const out = args.find((a) => a.startsWith("--outputFile.json="));',
          'if (out) writeFileSync(out.slice(18), JSON.stringify({ testResults: ["a", "b"].map((n) => ({ name: join(process.cwd(), "src", n + ".test.ts") })) }));',
          `console.log(${JSON.stringify(CUT)});`,
          "process.exit(1);",
        ].join("\n"),
        "utf8",
      );
      const env = { ...process.env };
      delete env.DATABASE_URL;
      const cli = spawnSync(process.execPath, [join(import.meta.dirname, "run-tests.mjs"), "server"], {
        cwd: root,
        encoding: "utf8",
        env,
      });
      assert.equal(cli.status, 1);
      const lines = cli.stdout.trim().split("\n");
      assert.equal(lines.at(-1), "REASON: no test failed, but src/c.test.ts never reported (exit code 1)");
      assert.equal(readTestRecord(root).reason, "no test failed, but src/c.test.ts never reported (exit code 1)");
      assert.match(summaryLine(readTestRecord(root)), /src\/c\.test\.ts never reported/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
