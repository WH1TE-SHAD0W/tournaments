// Per-agent shell guard, wired from the `shell:` field of the agent in factory/agents/ (ADR 0013).
//
//   node bash-guard.mjs gh-readonly   any command allowed, but `gh` may only READ (builder, designer)
//   node bash-guard.mjs readonly      only read-only git/gh/inspection commands, the build, and the factory's own
//                                      checks and pictures (reviewer)
//   node bash-guard.mjs no-merge      everything on GitHub but what is the owner's: merging, approving, closing a PR, deleting, and
//                                      pushing to main (orchestrator)
//
// The session the owner talks to has no such hook: there the owner can say "merge" (FAC-012).
import { readInput, deny, segments } from "./lib.mjs";

const mode = process.argv[2] ?? "gh-readonly";
const input = await readInput();
const cmd = input.command;
if (typeof cmd !== "string" || !cmd.trim()) process.exit(0);

const GH_READ = [
  /^gh\s+issue\s+(view|list|status)\b/,
  /^gh\s+pr\s+(view|list|diff|status|checks)\b/,
  /^gh\s+(label|milestone)\s+list\b/,
  /^gh\s+repo\s+view\b/,
  /^gh\s+search\s+(issues|prs)\b/,
  /^gh\s+auth\s+status\b/,
];
const GH_API_WRITE = /\s(-X|--method)\s*(POST|PUT|PATCH|DELETE)|\s(-f|-F|--field|--raw-field|--input)\b/i;

function ghAllowed(seg) {
  if (/^gh\s+api\b/.test(seg)) return !GH_API_WRITE.test(seg);
  return GH_READ.some((re) => re.test(seg));
}

const READONLY = [
  /^git\s+(status|diff|log|show|blame|ls-files|rev-parse|merge-base|shortlog)\b/,
  /^git\s+branch(\s+(-a|-r|--list|--show-current|-v+))*\s*$/,
  /^git\s+remote(\s+(-v|get-url\s+\S+))?\s*$/,
  /^(ls|pwd|wc|head|tail|sort|uniq|grep|rg|cat|echo|date)\b/,
  /^(Get-ChildItem|Get-Content|Select-String|Get-Date)\b/i,
  // The code graph's questions (FAC-017); building or installing it is not reading.
  /^graphify\s+(query|path|explain|section|affected|def|callers|callees|chain|importers|tests|outline|god-nodes|cycles)(?=\s|$)/,
  // To judge a page: build it, photograph it and run the checks. They write only where they are told to, outside the repository.
  /^(npm\s+run|pnpm(\s+--filter\s+\S+)?)\s+build\s*$/,
  /^node\s+factory\/scripts\/(shoot|between|sentences|check-[a-z-]+|gather-ticket)\.mjs\b/,
];

const segs = segments(cmd);

// What only the owner decides. The orchestrator writes issues, labels, comments and pull requests, and stops here.
const OWNERS = [
  /^gh\s+pr\s+(merge|close)\b/,
  /^gh\s+pr\s+review\b(?=.*\s(-a|--approve)\b)/,
  /^gh\s+(issue|repo|release|label)\s+delete\b/,
  /^gh\s+api\b(?=.*\/merges?\b)(?=.*(\s(-X|--method)\s*(POST|PUT|PATCH)|\s(-f|-F|--field|--raw-field|--input)\b))/i,
  /^gh\s+api\b(?=.*\s(-X|--method)\s*DELETE)/i,
  /^git\s+push\b(?=.*(\s|:|\/)(main|master)\s*$)/,
];
if (mode === "no-merge") {
  for (const seg of segs)
    if (OWNERS.some((re) => re.test(seg)))
      deny(`\`${seg}\` is the owner's: no agent merges, approves, closes, deletes or pushes to main. Report that it is ready.`);
  process.exit(0);
}

for (const seg of segs) {
  if (/^gh\b/.test(seg) && !ghAllowed(seg)) {
    deny(
      `Your GitHub access does not allow \`${seg}\`. ` +
        "Only the orchestrator writes to GitHub. No agent merges, approves or closes. Report what should change.",
    );
  }
  if (mode === "readonly") {
    const s = seg.replace(/\d?>\s*(\/dev\/null|\$null)/gi, "");
    if (/(^|[^>&])>{1,2}(?!&)/.test(s) || /\bOut-File\b|\bSet-Content\b/i.test(seg)) {
      deny("You are a restricted agent: output redirection to files is not allowed.");
    }
    if (!/^gh\b/.test(seg) && !READONLY.some((re) => re.test(seg))) {
      deny(
        `You are a restricted agent and cannot run \`${seg}\`. ` +
          "Allowed: read-only git (status/diff/log/show/blame), gh views, inspection " +
          "commands, the build and node factory/scripts/{shoot,between,sentences,check-*}.mjs. Tests are the worker's.",
      );
    }
  }
}
process.exit(0);
