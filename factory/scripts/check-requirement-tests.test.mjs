import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWLIST_PATH,
  checkRequirementTests,
  extractTestTitles,
  findTestFiles,
  formatReport,
  idsInTitle,
} from "./check-requirement-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = join(HERE, "check-requirement-tests.mjs");

// Test sources are built from pieces so this file's own titles do not name the fixture IDs.
const call = (fn, title) => `${fn}(${JSON.stringify(title)}, () => {});\n`;

function requirement(id, status) {
  return [`### ${id} A requirement`, `- **Status:** ${status}`, "- **Delivered by:** #1", "- **Acceptance:**", "  1. Something.", ""].join("\n");
}

function writeFile(root, path, content) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function writeSpec(root, file, prefix, reqs) {
  const body = [`# Spec: ${file}`, "", `- **Prefix:** ${prefix}`, "", "## Requirements", "", ...reqs.map(([id, status]) => requirement(id, status))];
  writeFile(root, `docs/specs/${file}`, body.join("\n"));
}

describe("check-requirement-tests: test titles (FAC-002)", () => {
  it("FAC-002 AC1: reads the titles of it, test and describe, with modifiers and across lines", () => {
    const source = [
      "describe('suite one', () => {",
      '  it("first title", () => {});',
      "  test.skip(`second ${'x'} title`, () => {});",
      "  it.only(",
      "    // a comment before the title",
      "    'third title',",
      "    () => {},",
      "  );",
      "  test.describe.serial(\"fourth title\", () => {});",
      "});",
    ].join("\n");
    assert.deepEqual(
      extractTestTitles(source).map((t) => t.title),
      ["suite one", "first title", "second ${'x'} title", "third title", "fourth title"],
    );
  });

  it("FAC-002 AC1: reads the title after an each table, including one spread over lines", () => {
    const source = [
      "it.each([[1, f(2)], [3, 4]])('each title %s', (a) => {});",
      "it.each(['a', 'b'] as const)(",
      "  'multi-line each title',",
      "  () => {},",
      ");",
    ].join("\n");
    assert.deepEqual(extractTestTitles(source).map((t) => t.title), ["each title %s", "multi-line each title"]);
  });

  it("FAC-002 AC1: ignores calls that are not tests and titles that are not literals", () => {
    const source = [
      "const parts = name.split('-');",
      "audit.it('not a test');",
      "submit('not a test either');",
      "it(titleFromVariable, () => {});",
      "// it('commented out')",
      "const items = [];",
    ].join("\n");
    assert.deepEqual(extractTestTitles(source), []);
  });

  it("FAC-002 AC1: ignores test calls inside comments and strings", () => {
    const source = [
      "/* it('in a block comment', () => {}); */",
      "const text = \"it('in a string')\";",
      "const url = 'https://example.test/x'; it('after a string with slashes', () => {});",
    ].join("\n");
    assert.deepEqual(extractTestTitles(source).map((t) => t.title), ["after a string with slashes"]);
  });

  it("FAC-002 AC1: reports the line a title starts on", () => {
    const titles = extractTestTitles("\n\nit('on line three', () => {});\n");
    assert.deepEqual(titles, [{ title: "on line three", line: 3 }]);
  });

  it("FAC-002 AC2: counts only IDs whose prefix a spec uses", () => {
    const prefixes = new Set(["RUL", "I18N"]);
    const title = ["RUL", "004 AC2 and I18N", "002 with SHA-256, ISO-8601 and XRUL-001X"].join("-");
    assert.deepEqual(idsInTitle(title, prefixes).sort(), ["I18N-002", "RUL-004"]);
  });

  it("FAC-002 AC1: finds *.test files anywhere and every script under e2e/ and load/, never node_modules", () => {
    const root = mkdtempSync(join(tmpdir(), "req-tests-files-"));
    try {
      writeFile(root, "apps/web/src/a.test.tsx", "");
      writeFile(root, "packages/rules/src/b.test.ts", "");
      writeFile(root, "factory/scripts/c.test.mjs", "");
      writeFile(root, "e2e/flow.spec.ts", "");
      writeFile(root, "load/viewers.js", "");
      writeFile(root, "apps/web/src/helper.ts", "");
      writeFile(root, "node_modules/pkg/d.test.ts", "");
      writeFile(root, "apps/web/node_modules/pkg/e.test.ts", "");
      assert.deepEqual(findTestFiles(root), [
        "apps/web/src/a.test.tsx",
        "e2e/flow.spec.ts",
        "factory/scripts/c.test.mjs",
        "load/viewers.js",
        "packages/rules/src/b.test.ts",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("check-requirement-tests: the repository check (FAC-002)", () => {
  let root;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "req-tests-repo-"));
    writeSpec(root, "rules.md", "RUL", [
      ["RUL-001", "implemented"],
      ["RUL-002", "implemented"],
      ["RUL-003", "accepted"],
      ["RUL-004", "retired"],
    ]);
    writeSpec(root, "registration.md", "REG", [["REG-001", "implemented"]]);
    writeFile(root, "docs/specs/README.md", "### RUL-999 the format example is not a requirement\n");
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("FAC-002 AC1: passes when every implemented requirement is named by a test", () => {
    writeFile(root, "packages/rules/src/a.test.ts", call("it", "RUL-001 AC1: works") + call("it", "RUL-002 AC1: works"));
    writeFile(root, "e2e/registration.spec.ts", call("test", "REG-001 AC1: a phone registers"));
    const result = checkRequirementTests(root);
    assert.equal(result.ok, true);
    assert.deepEqual(result.missing, []);
    assert.deepEqual(result.counts, { requirements: 5, implemented: 3, testFiles: 2, namedIds: 3 });
  });

  it("FAC-002 AC2: fails and lists every implemented requirement with no test, with its spec file", () => {
    writeFile(root, "packages/rules/src/a.test.ts", call("it", "RUL-001 AC1: works"));
    const result = checkRequirementTests(root);
    assert.equal(result.ok, false);
    assert.deepEqual(result.missing, [
      { id: "REG-001", file: "registration.md" },
      { id: "RUL-002", file: "rules.md" },
    ]);
    const report = formatReport(result);
    assert.match(report, /REG-001 \(docs\/specs\/registration\.md\)/);
    assert.match(report, /RUL-002 \(docs\/specs\/rules\.md\)/);
    assert.match(report, /FAILED$/);
  });

  it("FAC-002 AC2: an ID only in a test body, not in a title, does not count", () => {
    writeFile(
      root,
      "packages/rules/src/a.test.ts",
      call("it", "RUL-001 AC1: works") + call("it", "REG-001 AC1: works") + "it('no id here', () => { expect('RUL-002').toBe('RUL-002'); });\n",
    );
    const result = checkRequirementTests(root);
    assert.deepEqual(result.missing, [{ id: "RUL-002", file: "rules.md" }]);
  });

  it("FAC-002 AC2: fails when a test names a requirement that no spec defines", () => {
    writeFile(
      root,
      "packages/rules/src/a.test.ts",
      call("describe", "RUL-001, RUL-002 and REG-001") + call("it", "RUL-077 AC1: a requirement nobody wrote"),
    );
    const result = checkRequirementTests(root);
    assert.equal(result.ok, false);
    assert.deepEqual(result.unknown, [{ id: "RUL-077", where: ["packages/rules/src/a.test.ts:2"] }]);
    assert.match(formatReport(result), /RUL-077: packages\/rules\/src\/a\.test\.ts:2/);
  });

  it("FAC-002 AC2: lists a test naming an accepted or retired requirement without failing (owner, #141)", () => {
    writeFile(
      root,
      "packages/rules/src/a.test.ts",
      call("describe", "RUL-001, RUL-002 and REG-001") + call("it", "RUL-003 AC1: early") + call("it", "RUL-004 AC1: old"),
    );
    const result = checkRequirementTests(root);
    assert.equal(result.ok, true);
    assert.deepEqual(
      result.undelivered.map(({ id, status }) => [id, status]),
      [
        ["RUL-003", "accepted"],
        ["RUL-004", "retired"],
      ],
    );
    assert.match(formatReport(result), /not implemented in its spec \(2, not a failure\)/);
  });

  it("FAC-002 AC2: an allowlisted requirement with a reason passes and is reported with its reason", () => {
    writeFile(root, "packages/rules/src/a.test.ts", call("it", "RUL-001 AC1: works") + call("it", "REG-001 AC1: works"));
    writeFile(root, ALLOWLIST_PATH, JSON.stringify({ entries: [{ id: "RUL-002", reason: "checked at the rehearsal" }] }));
    const result = checkRequirementTests(root);
    assert.equal(result.ok, true);
    assert.deepEqual(result.allowed, [{ id: "RUL-002", file: "rules.md", reason: "checked at the rehearsal" }]);
    assert.match(formatReport(result), /RUL-002 \(docs\/specs\/rules\.md\): checked at the rehearsal/);
  });

  it("FAC-002 AC2: an allowlist entry without a reason, twice or malformed fails", () => {
    writeFile(root, "packages/rules/src/a.test.ts", call("it", "RUL-001 AC1, RUL-002, REG-001"));
    writeFile(
      root,
      ALLOWLIST_PATH,
      JSON.stringify({ entries: [{ id: "RUL-002" }, { id: "REG-001", reason: "x" }, { id: "REG-001", reason: "y" }, { id: "nope", reason: "z" }] }),
    );
    let result = checkRequirementTests(root);
    assert.equal(result.ok, false);
    assert.equal(result.allowlistErrors.length, 3);
    assert.match(result.allowlistErrors.join("\n"), /RUL-002 has no "reason"/);
    assert.match(result.allowlistErrors.join("\n"), /REG-001 is listed twice/);

    writeFile(root, ALLOWLIST_PATH, "{ not json");
    result = checkRequirementTests(root);
    assert.equal(result.ok, false);
    assert.match(result.allowlistErrors[0], /not valid JSON/);
  });

  it("FAC-002 AC2: allowlist entries that no longer apply are listed, not failed", () => {
    writeFile(root, "packages/rules/src/a.test.ts", call("it", "RUL-001, RUL-002, REG-001"));
    writeFile(
      root,
      ALLOWLIST_PATH,
      JSON.stringify({
        entries: [
          { id: "RUL-001", reason: "a test names it now" },
          { id: "RUL-003", reason: "went back to accepted" },
          { id: "RUL-555", reason: "no such requirement" },
        ],
      }),
    );
    const result = checkRequirementTests(root);
    assert.equal(result.ok, true);
    assert.deepEqual(result.staleAllowlist, [
      { id: "RUL-001", why: "a test names it now" },
      { id: "RUL-003", why: "status is accepted" },
      { id: "RUL-555", why: "no spec defines it" },
    ]);
  });

  it("FAC-002 AC2: reads the specs at run time, so a requirement marked implemented later is checked", () => {
    writeFile(root, "packages/rules/src/a.test.ts", call("it", "RUL-001, RUL-002, REG-001"));
    assert.equal(checkRequirementTests(root).ok, true);
    writeSpec(root, "rules.md", "RUL", [
      ["RUL-001", "implemented"],
      ["RUL-002", "implemented"],
      ["RUL-003", "implemented"],
      ["RUL-004", "retired"],
    ]);
    assert.deepEqual(checkRequirementTests(root).missing, [{ id: "RUL-003", file: "rules.md" }]);
  });

  it("FAC-002 AC2: the command exits 1 with the report when a requirement has no test, 0 when all do", () => {
    writeFile(root, "packages/rules/src/a.test.ts", call("it", "RUL-001, REG-001"));
    let run = spawnSync(process.execPath, [SCRIPT_PATH, "--root", root], { encoding: "utf8" });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /RUL-002 \(docs\/specs\/rules\.md\)/);

    writeFile(root, "packages/rules/src/b.test.ts", call("it", "RUL-002 AC1: works"));
    run = spawnSync(process.execPath, [SCRIPT_PATH, "--root", root], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /OK$/m);
  });

  it("FAC-002 AC2: the command exits 2 on an unknown argument or a missing specs folder", () => {
    let run = spawnSync(process.execPath, [SCRIPT_PATH, "--nope"], { encoding: "utf8" });
    assert.equal(run.status, 2);
    const empty = mkdtempSync(join(tmpdir(), "req-tests-empty-"));
    try {
      run = spawnSync(process.execPath, [SCRIPT_PATH, "--root", empty], { encoding: "utf8" });
      assert.equal(run.status, 2);
      assert.match(run.stderr, /Specs directory not found/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
