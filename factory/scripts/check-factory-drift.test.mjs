import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { checkFactoryDrift, checkFileContent, loadRepoContext } from "./check-factory-drift.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const SCRIPT_PATH = join(HERE, "check-factory-drift.mjs");

function makeTempRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), "factory-drift-"));
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(dir, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return dir;
}

const BASE_REPO_FILES = {
  "AGENTS.md": "# AGENTS\n\n## 0. Read\n\n## 1. Decide\n\n## 4. Verify\n",
  "CLAUDE.md": "@AGENTS.md\n",
  "docs/adr/0004-self-host.md": "# 0004\n",
  "docs/01-rules.md": "# Rules\n",
  "docs/specs/factory.md": "# Spec\n",
  "factory/README.md": "# Factory\n",
};

test("FAC-014 AC1: passes with zero findings on the current repository", () => {
  const findings = checkFactoryDrift({ root: REPO_ROOT });
  assert.deepEqual(findings, []);
});

const CONFIG = JSON.stringify({ staleNames: ["old-shop", "kávička", "D1", "table booking"] });

test("FAC-014 AC1: flags the stale names of factory/project.json, whole words, any case, across a line break", () => {
  const dir = makeTempRepo({ ...BASE_REPO_FILES, "factory/project.json": CONFIG });
  try {
    const findings = checkFileContent(
      "factory/agents/developer.md",
      "Works on Old-Shop and KÁVIČKA.\nDeploy with D1, not D10 or old-shopper.\nA table\nbooking app.\n",
      dir,
      loadRepoContext(dir),
    );
    assert.deepEqual(
      findings.map((f) => [f.line, f.reason]),
      [
        [1, 'stale name "Old-Shop"'],
        [1, 'stale name "KÁVIČKA"'],
        [2, 'stale name "D1"'],
        [3, 'stale name "table booking"'],
      ],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC1: no stale names are flagged when the list is missing or empty", () => {
  const dir = makeTempRepo(BASE_REPO_FILES);
  try {
    const text = "Works on old-shop with D1.\n";
    assert.deepEqual(checkFileContent("factory/agents/developer.md", text, dir, loadRepoContext(dir)), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC1: flags missing cited ADRs and accepts existing ADRs", () => {
  const dir = makeTempRepo(BASE_REPO_FILES);
  try {
    const ctx = loadRepoContext(dir);
    const findings = checkFileContent(
      "AGENTS.md",
      "Follow ADR 0004 and ADRs 0004, 0099. Template ADR NNNN is ignored.\n",
      dir,
      ctx,
    );
    assert.equal(findings.length, 1);
    assert.match(findings[0].reason, /missing ADR 0099/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC1: flags missing AGENTS.md sections while accepting valid and context.md sections", () => {
  const dir = makeTempRepo(BASE_REPO_FILES);
  try {
    const ctx = loadRepoContext(dir);
    const fromSkill = checkFileContent(
      ".agents/skills/build-feature/SKILL.md",
      "Follow `AGENTS.md` §1 and `AGENTS.md` §9.\n",
      dir,
      ctx,
    );
    assert.equal(fromSkill.length, 1);
    assert.match(fromSkill[0].reason, /§9/);

    const insideAgents = checkFileContent(
      "AGENTS.md",
      "1. `context.md`: §3 has dates; §8 is undecided.\n2. Verify (see §4) and check §12.\n",
      dir,
      ctx,
    );
    assert.equal(insideAgents.length, 1);
    assert.equal(insideAgents[0].line, 2);
    assert.match(insideAgents[0].reason, /§12/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC1: flags missing repository paths while allowing placeholders and pre-scaffold paths", () => {
  const dir = makeTempRepo(BASE_REPO_FILES);
  try {
    const ctx = loadRepoContext(dir);
    const findings = checkFileContent(
      "factory/agents/reviewer.md",
      [
        "Existing: `docs/specs/factory.md`, `docs/01`, `factory/README.md`.",
        "Placeholders: `docs/specs/<module>.md`, `factory/rules/*.md`, `docs/...`.",
        "Pre-scaffold: `apps/server/src/index.ts`, `docs/guide/quick-start.md`, `.github/pull_request_template.md`.",
        "Missing: `docs/specs/nonexistent.md` and [bad link](missing.md).",
      ].join("\n"),
      dir,
      ctx,
    );
    assert.equal(findings.length, 2);
    assert.deepEqual(
      findings.map((f) => f.line),
      [4, 4],
    );
    assert.match(findings[0].reason, /missing repository path/);
    assert.match(findings[1].reason, /missing repository path/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC2: CLI exits 0 on clean repo and exits 1 printing file:line: reason on drift", () => {
  const cleanRes = spawnSync(process.execPath, [SCRIPT_PATH], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(cleanRes.status, 0, cleanRes.stderr);
  assert.match(cleanRes.stdout, /factory drift check passed/);

  const dir = makeTempRepo({
    ...BASE_REPO_FILES,
    "factory/project.json": CONFIG,
    ".agents/skills/broken/SKILL.md": "Line 1 ok\nUse old-shop with D1 (ADR 0098)\n",
  });
  try {
    const dirtyRes = spawnSync(process.execPath, [SCRIPT_PATH, "--root", dir], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.equal(dirtyRes.status, 1);
    assert.match(dirtyRes.stderr, /\.agents\/skills\/broken\/SKILL\.md:2: stale name "old-shop"/);
    assert.match(dirtyRes.stderr, /\.agents\/skills\/broken\/SKILL\.md:2: stale name "D1"/);
    assert.match(dirtyRes.stderr, /\.agents\/skills\/broken\/SKILL\.md:2: missing ADR 0098/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC1: excludes *.test.mjs synthetic test fixtures from drift scanning", () => {
  const dir = makeTempRepo({
    ...BASE_REPO_FILES,
    "factory/scripts/sample.test.mjs": 'const fake = "factory/agents/unlisted-agent.md";\n',
  });
  try {
    const findings = checkFactoryDrift({ root: dir });
    assert.deepEqual(findings, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
