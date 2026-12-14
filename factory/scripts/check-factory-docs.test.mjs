import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { checkFactoryDocs, formatReport } from "./check-factory-docs.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function writeFixtureFile(rootDir, relPath, content = "") {
  const fullPath = join(rootDir, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
}

function createFixtureRepo(t, extraFiles = {}) {
  const dir = mkdtempSync(join(tmpdir(), "factory-docs-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const files = {
    "factory/agents/developer.md": "# developer\n",
    ".agents/skills/git-commit/SKILL.md": "# git-commit\n",
    ".agents/skills/adr/SKILL.md": "# adr\n",
    "factory/guards/bash-guard.mjs": "// guard\n",
    "factory/guards/lib.mjs": "// helper\n",
    "factory/guards/selftest.mjs": "// selftest\n",
    "factory/rules/server.md": "# server\n",
    "factory/rules/web.md": "# web\n",
    "docs/specs/factory.md": [
      "# Spec: factory",
      "",
      "| Agent | Step |",
      "|---|---|",
      "| `developer` | 3 |",
      "",
      "| Skill | What |",
      "|---|---|",
      "| `/git-commit` | commit |",
      "| `adr` | ADR |",
      "",
      "| Guard | What |",
      "|---|---|",
      "| `bash-guard` | shell |",
      "| `rules/server.md`, `web.md` | path rules |",
      "",
    ].join("\n"),
    ...extraFiles,
  };

  for (const [relPath, content] of Object.entries(files)) {
    writeFixtureFile(dir, relPath, content);
  }
  return dir;
}

describe("FAC-008: check-factory-docs", () => {
  it("FAC-008 AC1: passes when every agent, skill, guard, and rule is described in factory.md", (t) => {
    const dir = createFixtureRepo(t);
    const result = checkFactoryDocs(dir);

    assert.equal(result.ok, true);
    assert.deepEqual(result.missing, []);
    assert.deepEqual(result.counts, { agent: 1, skill: 2, guard: 1, rule: 2 });
    assert.match(formatReport(result), /All factory items described/);
  });

  it("FAC-008 AC1: fails and reports a missing agent", (t) => {
    const dir = createFixtureRepo(t, {
      "factory/agents/unlisted-agent.md": "# unlisted\n",
    });
    const result = checkFactoryDocs(dir);

    assert.equal(result.ok, false);
    assert.deepEqual(result.missing, [
      { kind: "agent", id: "unlisted-agent", path: "factory/agents/unlisted-agent.md" },
    ]);
    assert.match(formatReport(result), /agent: unlisted-agent \(factory\/agents\/unlisted-agent\.md\)/);
  });

  it("FAC-008 AC1: fails and reports a missing skill", (t) => {
    const dir = createFixtureRepo(t, {
      ".agents/skills/unlisted-skill/SKILL.md": "# unlisted\n",
    });
    const result = checkFactoryDocs(dir);

    assert.equal(result.ok, false);
    assert.deepEqual(result.missing, [
      { kind: "skill", id: "unlisted-skill", path: ".agents/skills/unlisted-skill/SKILL.md" },
    ]);
    assert.match(formatReport(result), /skill: unlisted-skill \(\.agents\/skills\/unlisted-skill\/SKILL\.md\)/);
  });

  it("FAC-008 AC1: fails and reports a missing guard", (t) => {
    const dir = createFixtureRepo(t, {
      "factory/guards/unlisted-guard.mjs": "// unlisted\n",
    });
    const result = checkFactoryDocs(dir);

    assert.equal(result.ok, false);
    assert.deepEqual(result.missing, [
      { kind: "guard", id: "unlisted-guard", path: "factory/guards/unlisted-guard.mjs" },
    ]);
    assert.match(formatReport(result), /guard: unlisted-guard \(factory\/guards\/unlisted-guard\.mjs\)/);
  });

  it("FAC-008 AC1: fails and reports a missing rule", (t) => {
    const dir = createFixtureRepo(t, {
      "factory/rules/unlisted-rule.md": "# unlisted\n",
    });
    const result = checkFactoryDocs(dir);

    assert.equal(result.ok, false);
    assert.deepEqual(result.missing, [
      { kind: "rule", id: "unlisted-rule", path: "factory/rules/unlisted-rule.md" },
    ]);
    assert.match(formatReport(result), /rule: unlisted-rule \(factory\/rules\/unlisted-rule\.md\)/);
  });

  it("FAC-008 AC1: real repository passes with every factory item described in docs/specs/factory.md", () => {
    const result = checkFactoryDocs(REPO_ROOT);

    assert.equal(result.ok, true, formatReport(result));
    assert.deepEqual(result.missing, []);
    assert.ok(result.counts.agent > 0);
    assert.ok(result.counts.skill > 0);
    assert.ok(result.counts.guard > 0);
    assert.ok(result.counts.rule > 0);
  });
});
