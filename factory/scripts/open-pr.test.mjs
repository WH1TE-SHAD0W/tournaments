import assert from "node:assert/strict";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { loadPrBody, openPr, parseArgs } from "./open-pr.mjs";

const VALID_BODY = `## Problem
Something broke.

## Approach
Fixed it.

## Tests
- \`it("FAC-013 AC2: passes")\`

## Risk
Low.

## Exclusions
None.

## Questions
None.

## Lessons
Pipe PR bodies via stdin to avoid PowerShell escaping bugs.

Closes #620
`;

describe("open-pr (FAC-013 / #620)", () => {
  it("parses CLI arguments and rejects missing title or conflicting body flags", () => {
    assert.deepEqual(parseArgs(["--title", "chore(agents): fix", "--body-file", "-", "--draft"]), {
      title: "chore(agents): fix",
      bodyFile: "-",
      bodyText: null,
      head: null,
      base: null,
      repo: null,
      draft: true,
      dryRun: false,
    });
    assert.throws(() => parseArgs(["--body-file", "-"]), /Usage:/);
    assert.throws(() => parseArgs(["--title", "t", "--body", "a", "--body-file", "b"]), /not both/);
    assert.throws(() => parseArgs(["--title", "t", "--bad"]), /Unknown option/);
  });

  it("loads PR body from --body, --body-file, or stdin", () => {
    assert.equal(loadPrBody({ bodyText: "direct" }), "direct");
    assert.equal(
      loadPrBody({ bodyFile: "pr.md", cwd: "/repo", readFile: (p) => `file:${p}` }),
      `file:${resolve("/repo", "pr.md")}`,
    );
    assert.equal(loadPrBody({ bodyFile: "-", readStdin: () => "from-stdin" }), "from-stdin");
    assert.equal(loadPrBody({ readStdin: () => "implicit-stdin" }), "implicit-stdin");
  });

  it("aborts before calling gh pr create when local check-pr-body validation fails", () => {
    const calls = [];
    const runCommand = (cmd, args) => {
      calls.push([cmd, ...args]);
      if (cmd === "git" && args[0] === "branch") return { status: 0, stdout: "chore/620-fix\n", stderr: "" };
      if (cmd === "git" && args[0] === "remote") return { status: 0, stdout: "https://github.com/o/r.git\n", stderr: "" };
      if (cmd === "gh" && args[0] === "issue") {
        return { status: 0, stdout: JSON.stringify({ number: 620, body: "No reqs" }), stderr: "" };
      }
      return { status: 0, stdout: "", stderr: "" };
    };

    assert.throws(
      () =>
        openPr({
          title: "chore(agents): missing lessons",
          body: "## Problem\nx\n\nCloses #620\n",
          runCommand,
        }),
      /Missing `## Lessons` section/,
    );

    assert.equal(
      calls.some(([cmd, sub]) => cmd === "gh" && sub === "pr"),
      false,
      "gh pr create must not be called when validation fails",
    );
  });

  it("validates cited requirement IDs and pipes body via stdin to gh pr create --body-file -", () => {
    const calls = [];
    const runCommand = (cmd, args, _cwd, input) => {
      calls.push({ cmd, args, input });
      if (cmd === "git" && args[0] === "branch") return { status: 0, stdout: "chore/620-fix\n", stderr: "" };
      if (cmd === "git" && args[0] === "remote") return { status: 0, stdout: "https://github.com/o/r.git\n", stderr: "" };
      if (cmd === "gh" && args[0] === "issue") {
        return { status: 0, stdout: JSON.stringify({ number: 620, body: "Implements FAC-013." }), stderr: "" };
      }
      if (cmd === "gh" && args[0] === "pr") {
        return { status: 0, stdout: "https://github.com/o/r/pull/999\n", stderr: "" };
      }
      throw new Error(`Unexpected command: ${cmd} ${args.join(" ")}`);
    };

    const result = openPr({
      title: "chore(agents): apply Wave 1-3 batch lessons",
      body: VALID_BODY,
      head: "chore/620-fix",
      base: "main",
      runCommand,
    });

    assert.equal(result.ok, true);
    assert.equal(result.stdout, "https://github.com/o/r/pull/999");

    const prCall = calls.find((c) => c.cmd === "gh" && c.args[0] === "pr");
    assert.ok(prCall, "expected gh pr create call");
    assert.deepEqual(prCall.args, [
      "pr",
      "create",
      "--title",
      "chore(agents): apply Wave 1-3 batch lessons",
      "--body-file",
      "-",
      "--head",
      "chore/620-fix",
      "--base",
      "main",
    ]);
    assert.equal(prCall.input, VALID_BODY);
  });
});
