// Shell and edit guard for every agent (FAC-016). Secrets live in a `.env` file on
// each machine or VM, outside the repository (ADR 0004). Their contents must never be printed,
// copied, sent or staged, and a real-looking secret must never be written into a committed file.
// CI repeats the tracked-file check, because people do not run this hook.
import { readInput, deny, segments } from "./lib.mjs";

// Any .env file except the committed template.
const SECRETS_FILE = /(^|[\s"'\\/=])\.env(\.(?!example\b)[\w.-]+)?(?=$|[\s"'])/i;
// Commands that print, copy, send or stage a file. Creating or editing it stays allowed.
const LEAKS = /^(?:\S+=\S+\s+)*(cat|type|gc|get-content|head|tail|less|more|grep|rg|select-string|sls|sed|awk|cp|copy|copy-item|mv|move|move-item|curl|wget|scp|base64|xxd|od|strings|printenv|git\s+(-C\s+\S+\s+)?(add|show|diff|stash))\b/i;
// Values that look like real secrets.
const SECRET_VALUE = [
  /https:\/\/[0-9a-f]{16,}@[\w.-]*sentry\.io\/\d+/i,           // Sentry DSN
  /\b0x4AAAAAAA[\w-]{20,}/,                                    // Cloudflare Turnstile secret
  /postgres(ql)?:\/\/[^:\s/]+:[^@\s]{6,}@(?!localhost|127\.0\.0\.1|postgres\b|db\b)/i, // DB URL with a password, non-local host
  /\b(ghp|gho|github_pat)_[A-Za-z0-9_]{20,}/,                  // GitHub token
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

const why = (what) =>
  `Blocked by repository policy (FAC-016, secrets): ${what}. ` +
  "Secrets live only in a git-ignored .env on the machine or VM. Stop and tell the human what you need.";

const input = await readInput();

if (input.path) {
  const path = input.path.replace(/\\/g, "/");
  const isEnv = /(^|\/)\.env(\.[\w.-]+)?$/i.test(path) && !/\.env\.example$/i.test(path);
  if (!isEnv && SECRET_VALUE.some((re) => re.test(input.text))) {
    deny(why(`a real-looking secret must not be written into ${input.path}; put a placeholder in .env.example`));
  }
}

if (input.command) {
  for (const segment of segments(input.command)) {
    if (SECRETS_FILE.test(segment) && LEAKS.test(segment)) {
      deny(why("the contents of a .env file must not be printed, copied, sent or staged"));
    }
  }
}
process.exit(0);
