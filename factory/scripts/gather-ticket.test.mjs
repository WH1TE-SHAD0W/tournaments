import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  evaluateRequirements,
  extractRequirementIds,
  formatMarkdown,
  gatherTicket,
  gatherTicketFromIssue,
  loadSpecs,
  parseArgs,
  parseRepoFromRemoteUrl,
} from "./gather-ticket.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const SCRIPT_PATH = join(HERE, "gather-ticket.mjs");

function withTempSpecs(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), "gather-ticket-test-"));
  const specsDir = join(dir, "docs", "specs");
  mkdirSync(specsDir, { recursive: true });
  try {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(specsDir, name), content, "utf8");
    }
    return fn(specsDir, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("gather-ticket (FAC-013)", () => {
  it("FAC-013 AC1: extracts cited requirement IDs deduplicated and in order of appearance", () => {
    const body = [
      "## Implements",
      "RUL-004, I18N-001, FAC-013 items 1, 4 (docs/specs/factory.md).",
      "Also mentions RUL-004 again and PRV-006, plus I18N-001 and ADR-0002 (not a req ID).",
    ].join("\n");

    assert.deepEqual(extractRequirementIds(body), ["RUL-004", "I18N-001", "FAC-013", "PRV-006"]);
    assert.deepEqual(extractRequirementIds(""), []);
  });

  it("FAC-013 AC1: looks up full spec text from docs/specs/ up to the next heading or EOF", () => {
    const specs = loadSpecs(join(ROOT, "docs", "specs"));

    assert.equal(specs.has("XXX-001"), false, "README.md example template must be excluded");

    const fac013 = specs.get("FAC-013");
    assert.ok(fac013, "FAC-013 should be loaded from docs/specs/factory.md");
    assert.equal(fac013.file, "factory.md");
    // The live status changes as the spec moves on (now "implemented"), so only check that it is read.
    assert.equal(typeof fac013.status, "string");
    assert.notEqual(fac013.status, "");
    assert.equal(fac013.hasOpen, false);
    assert.match(fac013.text, /^### FAC-013 A step with a fixed answer/);
    assert.match(fac013.text, /5\. Agents set `status:in-progress`/);
    assert.doesNotMatch(fac013.text, /### FAC-014/);

    const i18n001 = specs.get("I18N-001");
    assert.ok(i18n001, "4-char prefix I18N-001 should be loaded from docs/specs/i18n.md");
    assert.equal(typeof i18n001.status, "string");
  });

  it("FAC-013 AC1: flags cited requirements whose status is not accepted", () => {
    withTempSpecs(
      {
        "sample.md": [
          "# Spec: sample",
          "",
          "## Requirements",
          "",
          "### SMP-001 Already built",
          "- **Status:** implemented",
          "- **Delivered by:** #10",
          "- **Acceptance:**",
          "  1. Works.",
          "",
          "### SMP-002 Dropped",
          "- **Status:** retired",
          "- **Acceptance:**",
          "  1. Old behaviour.",
          "",
          "## Trailing section",
          "Should not be part of SMP-002.",
        ].join("\n"),
      },
      (specsDir) => {
        const specs = loadSpecs(specsDir);
        const results = evaluateRequirements(["SMP-001", "SMP-002"], specs);

        assert.equal(results[0].found, true);
        assert.equal(results[0].status, "implemented");
        assert.deepEqual(results[0].flags, ['status is "implemented" (expected "accepted")']);
        assert.doesNotMatch(results[1].text, /Trailing section/);
        assert.deepEqual(results[1].flags, ['status is "retired" (expected "accepted")']);
      },
    );
  });

  it("FAC-013 AC1: flags cited requirements that still have an Open line", () => {
    withTempSpecs(
      {
        "open.md": [
          "# Spec: open",
          "",
          "## Requirements",
          "",
          "### OPN-001 Needs owner answer",
          "- **Status:** accepted",
          "- **Delivered by:** waits for its issue",
          "- **Acceptance:**",
          "  1. Some behaviour.",
          "- **Open:** `context.md` §8 item 9.",
          "",
          "### OPN-002 Clean requirement mentioning Open in prose",
          "- **Status:** accepted",
          "- **Delivered by:** waits for its issue",
          "- **Acceptance:**",
          "  1. Fails when a cited requirement still has an **Open:** line.",
        ].join("\n"),
      },
      (specsDir) => {
        const specs = loadSpecs(specsDir);
        const results = evaluateRequirements(["OPN-001", "OPN-002"], specs);

        assert.equal(results[0].hasOpen, true);
        assert.equal(results[0].open, "`context.md` §8 item 9.");
        assert.deepEqual(results[0].flags, ["has **Open:** line: `context.md` §8 item 9."]);

        assert.equal(results[1].hasOpen, false);
        assert.deepEqual(results[1].flags, []);
      },
    );
  });

  it("FAC-013 AC1: flags cited requirement IDs missing from docs/specs/", () => {
    withTempSpecs(
      {
        "only.md": [
          "# Spec: only",
          "",
          "## Requirements",
          "",
          "### ONL-001 Exists",
          "- **Status:** accepted",
          "- **Acceptance:**",
          "  1. Present.",
        ].join("\n"),
      },
      (specsDir) => {
        const result = gatherTicketFromIssue({
          repo: "owner/repo",
          specsDir,
          issue: {
            number: 99,
            title: "feat: test",
            state: "OPEN",
            labels: [],
            body: "Implements ONL-001 and FOO-999.",
            comments: [],
          },
        });

        assert.deepEqual(result.citedIds, ["ONL-001", "FOO-999"]);
        assert.equal(result.requirements[0].flags.length, 0);
        assert.equal(result.requirements[1].found, false);
        assert.equal(result.requirements[1].text, null);
        assert.deepEqual(result.requirements[1].flags, ["missing from docs/specs/"]);
        assert.deepEqual(result.flags, [{ id: "FOO-999", flags: ["missing from docs/specs/"] }]);
      },
    );
  });

  it("FAC-013 AC1: throws and exits non-zero when issue fetch fails or arguments are invalid", () => {
    assert.throws(
      () =>
        gatherTicket(999999, {
          cwd: ROOT,
          runCommand: (cmd) => {
            if (cmd === "git") {
              return { status: 0, stdout: "https://github.com/WH1TE-SHAD0W/tournaments.git\n", stderr: "" };
            }
            return { status: 1, stdout: "", stderr: "GraphQL: Could not resolve to an issue" };
          },
        }),
      /Failed to fetch issue #999999 from WH1TE-SHAD0W\/tournaments/,
    );

    const badArgs = spawnSync(process.execPath, [SCRIPT_PATH, "not-a-number"], { encoding: "utf8" });
    assert.notEqual(badArgs.status, 0);
    assert.match(badArgs.stderr, /Invalid issue number/);

    // Subprocess failure when gh cannot fetch the issue (missing gh in empty PATH)
    const missingGh = spawnSync(process.execPath, [SCRIPT_PATH, "76"], {
      cwd: ROOT,
      env: { ...process.env, PATH: "" },
      encoding: "utf8",
    });
    assert.notEqual(missingGh.status, 0);
    assert.match(missingGh.stderr, /Error:/);
  });

  it("FAC-013 AC1: resolves owner/repo from HTTPS and SSH origin URLs and formats body, comments, and flags", () => {
    assert.equal(parseRepoFromRemoteUrl("https://github.com/WH1TE-SHAD0W/tournaments.git"), "WH1TE-SHAD0W/tournaments");
    assert.equal(parseRepoFromRemoteUrl("https://github.com/WH1TE-SHAD0W/tournaments"), "WH1TE-SHAD0W/tournaments");
    assert.equal(parseRepoFromRemoteUrl("git@github.com:WH1TE-SHAD0W/tournaments.git"), "WH1TE-SHAD0W/tournaments");
    assert.equal(parseRepoFromRemoteUrl("ssh://git@github.com/WH1TE-SHAD0W/tournaments.git"), "WH1TE-SHAD0W/tournaments");

    assert.deepEqual(parseArgs(["76"]), { issueNumber: 76, json: false });
    assert.deepEqual(parseArgs(["--json", "#76"]), { issueNumber: 76, json: true });

    const gathered = gatherTicket(76, {
      cwd: ROOT,
      specsDir: join(ROOT, "docs", "specs"),
      runCommand: (cmd) => {
        if (cmd === "git") {
          return { status: 0, stdout: "git@github.com:WH1TE-SHAD0W/tournaments.git\n", stderr: "" };
        }
        return {
          status: 0,
          stdout: JSON.stringify({
            number: 76,
            title: "chore: write the gather-ticket script",
            state: "OPEN",
            labels: [{ name: "type:chore" }],
            body: "Implements FAC-013.",
            comments: [{ author: { login: "WH1TE-SHAD0W" }, createdAt: "2026-12-14T10:00:00Z", body: "Scope confirmed." }],
          }),
          stderr: "",
        };
      },
    });

    const md = formatMarkdown(gathered);
    assert.match(md, /# WH1TE-SHAD0W\/tournaments#76 — chore: write the gather-ticket script/);
    assert.match(md, /Implements FAC-013\./);
    assert.match(md, /Scope confirmed\./);
    assert.match(md, /### FAC-013 A step with a fixed answer/);
  });
});
