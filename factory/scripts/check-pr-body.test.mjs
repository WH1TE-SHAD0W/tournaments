import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractClosingIssues,
  extractRequirementIds,
  extractSection,
  processPrEvent,
  validatePrBody,
} from "./check-pr-body.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = join(HERE, "check-pr-body.mjs");

describe("check-pr-body (FAC-013)", () => {
  it("FAC-013 AC2: passes for a valid PR body with Lessons (including 'none'), Closes #N, and cited requirement tests", () => {
    const issuesByNumber = new Map([
      [92, { body: "## Implements\nFAC-013 item 2 (docs/specs/factory.md). Mentions ADR-0002." }],
    ]);

    const body = [
      "## Problem",
      "Check PR bodies in CI.",
      "",
      "## Approach",
      "Added check-pr-body.mjs.",
      "",
      "## Tests",
      "- FAC-013 AC2: `node --test factory/scripts/check-pr-body.test.mjs` — 7 passing",
      "",
      "## Lessons",
      "none",
      "",
      "Closes #92",
    ].join("\n");

    const result = validatePrBody({ body, headRef: "chore/92-ci-pr-body-check", issuesByNumber });
    assert.equal(result.ok, true);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.closingIssues, [92]);
    assert.deepEqual(result.requiredIds, ["FAC-013"]);
    assert.deepEqual(result.missingTestIds, []);
  });

  it("FAC-013 AC2: accepts case-insensitive Fixes and Resolves closing lines", () => {
    const issuesByNumber = {
      12: { body: "Implements RUL-004 and I18N-001." },
    };

    const body = [
      "## Tests",
      "RUL-004 AC1: Berger table test",
      "I18N-001 AC1: Slovak strings test",
      "",
      "## Lessons",
      "- Keep helpers pure.",
      "",
      "fixes #12",
    ].join("\n");

    const result = validatePrBody({ body, headRef: "feat/12-rules", issuesByNumber });
    assert.equal(result.ok, true);
    assert.deepEqual(result.closingIssues, [12]);
    assert.deepEqual(result.requiredIds, ["RUL-004", "I18N-001"]);
  });

  it("FAC-013 AC2: fails when ## Lessons is missing, empty, whitespace-only, or comment-only (even with trailing Closes #N)", () => {
    const issuesByNumber = new Map([[92, { body: "Implements FAC-013." }]]);

    const missingLessons = [
      "## Tests",
      "FAC-013 AC2: passes",
      "",
      "Closes #92",
    ].join("\n");
    const rMissing = validatePrBody({ body: missingLessons, headRef: "chore/92-test", issuesByNumber });
    assert.equal(rMissing.ok, false);
    assert.match(rMissing.errors.join("\n"), /Missing `## Lessons` section/);

    const emptyLessons = [
      "## Tests",
      "FAC-013 AC2: passes",
      "",
      "## Lessons",
      "   ",
      "Closes #92",
    ].join("\n");
    const rEmpty = validatePrBody({ body: emptyLessons, headRef: "chore/92-test", issuesByNumber });
    assert.equal(rEmpty.ok, false);
    assert.match(rEmpty.errors.join("\n"), /`## Lessons` section is empty/);

    const commentOnlyLessons = [
      "## Tests",
      "FAC-013 AC2: passes",
      "",
      "## Lessons",
      "<!-- What the factory should learn (or \"none\") -->",
      "",
      "Closes #92",
    ].join("\n");
    const rComment = validatePrBody({ body: commentOnlyLessons, headRef: "chore/92-test", issuesByNumber });
    assert.equal(rComment.ok, false);
    assert.match(rComment.errors.join("\n"), /`## Lessons` section is empty/);
  });

  it("FAC-013 AC2: fails when Closes #N is missing, a placeholder, or only inside a comment/code fence", () => {
    const issuesByNumber = new Map([[92, { body: "Implements FAC-013." }]]);

    const noCloses = [
      "## Tests",
      "FAC-013 AC2: passes",
      "",
      "## Lessons",
      "none",
      "",
      "Refs #92",
      "Closes #",
      "Closes #<N>",
      "<!-- Closes #92 -->",
      "```md",
      "Closes #92",
      "```",
    ].join("\n");

    const result = validatePrBody({ body: noCloses, headRef: "chore/92-test", issuesByNumber });
    assert.equal(result.ok, false);
    assert.deepEqual(result.closingIssues, []);
    assert.match(result.errors.join("\n"), /Missing `Closes #<N>`/);
  });

  it("FAC-013 AC2: a docs/<N>-… branch may end with Refs #<N> for its own issue, which stays open and needs no test lines", () => {
    const issuesByNumber = new Map([[1107, { body: "Epic. Implements DIV-001 and RUL-006." }]]);
    const body = [
      "## Tests",
      "Docs only.",
      "",
      "## Lessons",
      "none",
      "",
      "Refs #1107",
    ].join("\n");

    const result = validatePrBody({ body, headRef: "docs/1107-roadmap", issuesByNumber });
    assert.equal(result.ok, true);
    assert.deepEqual(result.errors, []);
    assert.equal(result.docsRefsIssue, 1107);
    assert.deepEqual(result.closingIssues, []);
    assert.deepEqual(result.requiredIds, []);
  });

  it("FAC-013 AC2: Refs #N does not stand in for Closes on another branch type, for another issue, or inside a comment", () => {
    const lessons = ["## Lessons", "none", ""];
    const cases = [
      { headRef: "feat/1107-timeline", body: [...lessons, "Refs #1107"] },
      { headRef: "docs/1107-roadmap", body: [...lessons, "Refs #1104"] },
      { headRef: "docs/1107-roadmap", body: [...lessons, "<!-- Refs #1107 -->"] },
      { headRef: "docs/roadmap", body: [...lessons, "Refs #1107"] },
    ];
    for (const { headRef, body } of cases) {
      const result = validatePrBody({ body: body.join("\n"), headRef, issuesByNumber: new Map() });
      assert.equal(result.ok, false, headRef + " / " + body.at(-1));
      assert.equal(result.docsRefsIssue, null);
      assert.match(result.errors.join("\n"), /Missing `Closes #<N>`/);
    }
  });

  it("FAC-013 AC2: fails when ## Tests is missing or omits a requirement ID cited by the linked issue", () => {
    const issuesByNumber = new Map([
      [92, { body: "Implements FAC-013 and FAC-008." }],
    ]);

    const missingTestsSection = [
      "## Lessons",
      "none",
      "",
      "Closes #92",
    ].join("\n");
    const rNoSection = validatePrBody({ body: missingTestsSection, headRef: "chore/92-test", issuesByNumber });
    assert.equal(rNoSection.ok, false);
    assert.deepEqual(rNoSection.missingTestIds, ["FAC-013", "FAC-008"]);
    assert.match(rNoSection.errors.join("\n"), /Missing `## Tests` section/);

    const partialTests = [
      "## Tests",
      "FAC-013 AC2: checked",
      "<!-- FAC-008 should not count inside an HTML comment -->",
      "",
      "## Lessons",
      "none",
      "",
      "Closes #92",
    ].join("\n");
    const rPartial = validatePrBody({ body: partialTests, headRef: "chore/92-test", issuesByNumber });
    assert.equal(rPartial.ok, false);
    assert.deepEqual(rPartial.missingTestIds, ["FAC-008"]);
    assert.match(rPartial.errors.join("\n"), /missing a test line for cited requirement ID\(s\): FAC-008/);
  });

  it("FAC-013 AC2: validates cited requirement IDs across multiple linked issues", () => {
    const issuesByNumber = new Map([
      [92, { body: "Implements FAC-013 item 2." }],
      [93, { body: "Implements RUL-004 and FAC-013 item 4." }],
    ]);

    const bodyMissingOne = [
      "## Tests",
      "FAC-013 AC2: PR body check passes",
      "",
      "## Lessons",
      "none",
      "",
      "Closes #92",
      "Resolves #93",
    ].join("\n");
    const failResult = validatePrBody({ body: bodyMissingOne, headRef: "feat/multi", issuesByNumber });
    assert.equal(failResult.ok, false);
    assert.deepEqual(failResult.closingIssues, [92, 93]);
    assert.deepEqual(failResult.requiredIds, ["FAC-013", "RUL-004"]);
    assert.deepEqual(failResult.missingTestIds, ["RUL-004"]);

    const bodyAllCovered = [
      "## Tests",
      "- FAC-013 AC2: PR body check passes",
      "- RUL-004 AC1: Berger tables pass",
      "",
      "## Lessons",
      "none",
      "",
      "Closes #92",
      "Resolves #93",
    ].join("\n");
    const passResult = validatePrBody({ body: bodyAllCovered, headRef: "feat/multi", issuesByNumber });
    assert.equal(passResult.ok, true);
    assert.deepEqual(passResult.missingTestIds, []);
  });

  it("FAC-013 AC2: applies FAC-012 item 6 exception for chore/roadmap-refresh without Closes #N, while still requiring ## Lessons", () => {
    const validRefresh = [
      "## Problem",
      "Automated roadmap status refresh.",
      "",
      "## Lessons",
      "none",
    ].join("\n");
    const passResult = validatePrBody({ body: validRefresh, headRef: "chore/roadmap-refresh" });
    assert.equal(passResult.ok, true);
    assert.equal(passResult.isRoadmapRefresh, true);
    assert.deepEqual(passResult.closingIssues, []);
    assert.deepEqual(passResult.requiredIds, []);

    const refreshWithoutLessons = [
      "## Problem",
      "Automated roadmap status refresh.",
    ].join("\n");
    const failResult = validatePrBody({ body: refreshWithoutLessons, headRef: "chore/roadmap-refresh" });
    assert.equal(failResult.ok, false);
    assert.match(failResult.errors.join("\n"), /Missing `## Lessons` section/);
  });

  it("FAC-013 AC2: fetches linked issues via GitHub REST API in processPrEvent and exits non-zero in CLI on failure", async (t) => {
    const requestedUrls = [];
    const mockFetch = async (url) => {
      requestedUrls.push(url);
      return {
        ok: true,
        status: 200,
        async json() {
          return { number: 92, body: "Implements FAC-013 item 2." };
        },
      };
    };

    const result = await processPrEvent({
      repository: "WH1TE-SHAD0W/tournaments",
      token: "test-token",
      fetchImpl: mockFetch,
      payload: {
        pull_request: {
          head: { ref: "chore/92-ci-pr-body-check" },
          body: "## Tests\nFAC-013 AC2: works\n\n## Lessons\nnone\n\nCloses #92\n",
        },
      },
    });
    assert.equal(result.ok, true);
    assert.deepEqual(requestedUrls, ["https://api.github.com/repos/WH1TE-SHAD0W/tournaments/issues/92"]);

    // Verify helper parsing utilities directly
    assert.equal(extractSection("```md\n## Lessons\nfake\n```\n## Lessons\nreal\n", "Lessons")?.trim(), "real");
    assert.deepEqual(extractClosingIssues("Closes #10\nFixes #10\nResolves #20"), [10, 20]);
    assert.deepEqual(extractRequirementIds("FAC-013, I18N-002, FAC-013, ADR-0002"), ["FAC-013", "I18N-002"]);

    // CLI subprocess test using GITHUB_EVENT_PATH on chore/roadmap-refresh (no network needed)
    const dir = mkdtempSync(join(tmpdir(), "check-pr-body-test-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));

    const passEventPath = join(dir, "pass.json");
    writeFileSync(
      passEventPath,
      JSON.stringify({
        repository: { full_name: "WH1TE-SHAD0W/tournaments" },
        pull_request: {
          head: { ref: "chore/roadmap-refresh" },
          body: "## Lessons\nnone\n",
        },
      }),
    );
    const passRun = spawnSync(process.execPath, [SCRIPT_PATH], {
      env: { ...process.env, GITHUB_EVENT_PATH: passEventPath },
      encoding: "utf8",
    });
    assert.equal(passRun.status, 0, passRun.stderr);
    assert.match(passRun.stdout, /PR body check passed/);

    const failEventPath = join(dir, "fail.json");
    writeFileSync(
      failEventPath,
      JSON.stringify({
        repository: { full_name: "WH1TE-SHAD0W/tournaments" },
        pull_request: {
          head: { ref: "feat/99-invalid" },
          body: "## Lessons\nnone\n",
        },
      }),
    );
    const failRun = spawnSync(process.execPath, [SCRIPT_PATH], {
      env: { ...process.env, GITHUB_EVENT_PATH: failEventPath },
      encoding: "utf8",
    });
    assert.equal(failRun.status, 1);
    assert.match(failRun.stderr, /PR body check failed/);
  });
});
