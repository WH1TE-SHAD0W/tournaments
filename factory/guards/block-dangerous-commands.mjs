// Shell guard applied to the main session and every agent (ADR 0013).
// Translated from the workshop's .github/hooks/scripts/block-dangerous-commands.{sh,ps1}.
import { readInput, deny } from "./lib.mjs";

const input = await readInput();
const cmd = input.command;
if (typeof cmd !== "string" || !cmd.trim()) process.exit(0);

// ---------- force push (#1464) ----------
// Block unless proven harmless. The old rule ("`git push` and later a force flag on the same line")
// is relaxed only when EVERY command on the line is on the known list below (none of them can run
// text or a variable). Then, and only then:
//   1. a simple command ends at ; && || | & ( ) and newlines outside quotes, so the `-f` of a later
//      command is not the push's flag;
//   2. quoted text and heredoc bodies of a text command (echo, cat, git commit, gh ...) are data.
// On top of that the push's own words are checked (`git -C d push -f`, `-uf`, `+main`, `"-f"`).
// Anything the reader below cannot follow falls back to the old whole-line rule.

const OLD = /\bgit\s+push\b.*(--force\b|--force-with-lease\b|\s-f\b)/i;
// Used only for a line the reader cannot follow: the forms OLD misses (`git -C d push`, `+ref`).
// Searched step by step, so a long line cannot make it backtrack past the hook's timeout.
function loose(line) {
  return line.split(/[\n;&|]/).some((part) => {
    const git = part.search(/\bgit\b/i);
    if (git < 0) return false;
    const rest = part.slice(git);
    const push = rest.search(/\bpush\b/i);
    return push >= 0 && /\s["']?(\+[\w./:]|-[a-z]*f|--for)/i.test(rest.slice(push + 4));
  });
}

class Unreadable extends Error {}

// Reads `src` into simple commands. Substitutions add their own commands to `out`.
function read(src, out) {
  let i = 0;

  // Reads commands from `i`; with `close`, up to the unmatched ")" that ends a substitution.
  function commands(close) {
    let seg;
    let word = null;
    let redirect = false;
    let depth = 0;
    const pending = []; // heredocs whose bodies start at the next newline
    const fresh = () => (seg = { pieces: [], words: [], redirects: [], heredocs: [] });
    const add = (text, value, quoted = false) => {
      seg.pieces.push({ text, quoted });
      if (value !== undefined) word = (word ?? "") + value;
    };
    const endWord = () => {
      if (word === null) return;
      if (word === "case" || word === "function") throw new Unreadable(word);
      (redirect ? seg.redirects : seg.words).push(word);
      redirect = false;
      word = null;
    };
    const endCommand = () => {
      endWord();
      redirect = false;
      if (seg.pieces.some((p) => p.text.trim())) out.push(seg);
      fresh();
    };
    fresh();

    while (i < src.length) {
      const c = src[i];
      const n = src[i + 1] ?? "";
      if (c === "\\") {
        if (n !== "\n") add(c + n, n);
        i += 2;
      } else if (c === "'") {
        const end = src.indexOf("'", i + 1);
        if (end < 0) throw new Unreadable("quote");
        add(src.slice(i, end + 1), src.slice(i + 1, end), true);
        i = end + 1;
      } else if (c === "$" && n === "'") {
        const m = /^\$'((?:\\[\s\S]|[^'\\])*)'/.exec(src.slice(i));
        if (!m) throw new Unreadable("quote");
        add(m[0], m[1], true);
        i += m[0].length;
      } else if (c === '"') {
        const start = i++;
        const value = double('"');
        add(src.slice(start, i), value, true);
      } else if ((c === "<" && n === "#") || (c === "$" && /^\$\{[^}]*[\s"']/.test(src.slice(i)))) {
        throw new Unreadable(c + n); // `<# ... #>`, or a `#` or quote inside `${...}`
      } else if (c === "$" && n === "[") {
        throw new Unreadable("$[");
      } else if (c === "`" || ((c === "$" || c === "<" || c === ">") && n === "(")) {
        const text = substitution();
        add(text, text);
      } else if (c === "#" && word === null) {
        const end = src.indexOf("\n", i);
        add(src.slice(i, end < 0 ? src.length : end));
        i = end < 0 ? src.length : end;
      } else if (c === "<" && n === "<" && src[i + 2] !== "<") {
        const m = /^<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|(\\?)([^\s;&|<>()'"`\\]+))/.exec(src.slice(i));
        if (!m || !/^(?:[\s;&|<>()]|$)/.test(src.slice(i + m[0].length))) throw new Unreadable("heredoc");
        endWord();
        pending.push({ seg, strip: m[1] === "-", tag: m[2] ?? m[3] ?? m[5], literal: m[5] === undefined || m[4] !== "" });
        add(m[0]);
        i += m[0].length;
      } else if (c === "<" || c === ">" || (c === "&" && n === ">")) {
        if (word !== null && /^\d+$/.test(word)) word = null;
        endWord();
        const op = /^(?:<<<|&>>|&>|>>|>\||>&|<&|<>|<|>)/.exec(src.slice(i))[0];
        add(op);
        redirect = true;
        i += op.length;
      } else if (c === "\n") {
        i++;
        for (const h of pending.splice(0)) heredoc(h);
        endCommand();
      } else if (c === ";" || c === "&" || c === "|") {
        endCommand();
        i += (c !== ";" && n === c) || (c === "|" && n === "&") ? 2 : 1;
      } else if (c === "(") {
        // `name() { ...` redefines a command, so no command's name can be trusted after it.
        // After a word it is a function definition or a PowerShell `(...)` argument.
        if (word !== null || seg.words.some((w) => !KEYWORDS.has(w)) || /^\(\s*\)/.test(src.slice(i))) throw new Unreadable("(");
        endCommand();
        depth++;
        i++;
      } else if (c === ")") {
        endCommand();
        i++;
        if (close && depth === 0) {
          if (pending.length) throw new Unreadable("heredoc");
          return;
        }
        depth--;
      } else if (c === " " || c === "\t" || c === "\r") {
        endWord();
        add(c);
        i++;
      } else {
        add(c, c);
        i++;
      }
    }
    if (close || pending.length) throw new Unreadable("unterminated");
    endCommand();
  }

  // Double-quoted text from `i` up to `end` ("" for a heredoc body, which has no closing quote).
  function double(end) {
    let value = "";
    while (i < src.length) {
      const c = src[i];
      const n = src[i + 1] ?? "";
      if (c === "$" && /^\$\{[^}]*["']/.test(src.slice(i))) throw new Unreadable("${");
      if (c === end) {
        i++;
        return value;
      }
      if (c === "\\") {
        if (n !== "\n") value += '$`"\\'.includes(n) ? n : c + n;
        i += 2;
      } else if (c === "`" || (c === "$" && n === "(")) {
        value += substitution();
      } else {
        value += c;
        i++;
      }
    }
    if (end) throw new Unreadable("quote");
    return value;
  }

  // `$(...)`, `<(...)`, `$((...))` or backticks at `i`; returns the raw text.
  function substitution() {
    const start = i;
    if (src[i] === "`") {
      const m = /^`((?:\\[\s\S]|[^`\\])*)`/.exec(src.slice(i));
      if (!m) throw new Unreadable("backtick");
      read(m[1].replace(/\\([$`\\])/g, "$1"), out);
      i += m[0].length;
    } else if (src.startsWith("$((", i)) {
      const end = src.indexOf("))", i);
      if (end < 0 || /\$\(|`|<<|;|\n|[("']|\bgit\b/.test(src.slice(i + 3, end))) throw new Unreadable("arithmetic");
      i = end + 2;
    } else {
      i += 2;
      commands(true);
    }
    return src.slice(start, i);
  }

  function heredoc({ seg, strip, tag, literal }) {
    const lines = [];
    for (;;) {
      if (i >= src.length) throw new Unreadable("heredoc");
      const end = src.indexOf("\n", i);
      const line = src.slice(i, end < 0 ? src.length : end);
      i = end < 0 ? src.length : end + 1;
      if ((strip ? line.replace(/^\t+/, "") : line) === tag) break;
      lines.push(line);
    }
    // An unquoted body joins a line ending in "\" with the next, which may be the delimiter.
    if (!literal && lines.some((l) => l.endsWith("\\"))) throw new Unreadable("heredoc");
    const body = lines.join("\n");
    seg.heredocs.push(body);
    // An unquoted delimiter means the shell runs the body's substitutions.
    if (!literal) {
      const [s, at] = [src, i];
      [src, i] = [body, 0];
      double("");
      [src, i] = [s, at];
    }
  }

  commands(false);
  return out;
}

const KEYWORDS = new Set(["!", "{", "}", "do", "then", "else", "elif", "if", "while", "until", "fi", "done"]);
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;

// The command a segment runs, its arguments, and whether variables are set for it.
function parts(seg) {
  let k = 0;
  let env = false;
  for (; k < seg.words.length; k++) {
    if (ASSIGNMENT.test(seg.words[k])) env = true;
    else if (!KEYWORDS.has(seg.words[k])) break;
  }
  return { name: seg.words[k], args: seg.words.slice(k + 1), env };
}

// May this command's quoted arguments and heredoc bodies be treated as plain text?
function takesText(seg) {
  const { name, args, env } = parts(seg);
  if (env) return false;
  // `printf -v a[$(cmd)]` runs cmd, and the option may come from a variable.
  if (name === "printf") return !args.some((a) => a.startsWith("-v")) && !/[$`]/.test(args[0] ?? "");
  if (["echo", "cat", "grep", "egrep", "fgrep"].includes(name)) return true;
  if (name === "rg") return !args.some((a) => a.startsWith("--pre"));
  if (name === "git" && args.some((a) => a.startsWith("--output"))) return false; // may write git's config
  if (name === "git") return ["commit", "tag", "log"].includes(args[0] === "-C" ? args[2] : args[0]);
  if (name === "gh") return ["api", "issue", "pr", "release"].includes(args[0]);
  return false;
}

// Commands that cannot run a piece of text or a file written earlier on the line.
function harmless(seg) {
  // Git's own files (hooks, config) can make a later git command run text.
  const { name, args } = parts(seg);
  // A target held in a variable could be one of them.
  if ([...seg.redirects, ...(name === "cd" ? args : [])].some((w) => /\.git(?!hub)|git\/config|hooks|[$`]/i.test(w))) return false;
  // A push whose arguments come from a variable or substitution may get its flag from elsewhere.
  if (seg.words.includes("push") && seg.pieces.some((p) => /[$`]/.test(p.text))) return false;
  if (takesText(seg)) return true;
  if (name === undefined) return true; // only assignments, keywords or redirects
  if (["cd", "pwd", "ls", "mkdir", "date", "true", "false", "wc", "head", "tail", "sleep"].includes(name)) return true;
  if (name !== "git" || args.some((a) => /^--(upload-pack|receive-pack|exec|output)/.test(a))) return false;
  const sub = args[0] === "-C" ? args[2] : args[0];
  return ["add", "status", "diff", "show", "push", "fetch", "pull", "checkout", "switch", "branch", "rev-parse", "merge-base"].includes(sub);
}

const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);

// Is one of this command's own words a force flag or a `+refspec` of a `git push`?
function forcedWords(words) {
  return words.some((w, at) => {
    if (!/^(?:.*[\\/])?git(\.exe)?$/i.test(w)) return false;
    let k = at + 1;
    while (words[k]?.startsWith("-")) k += GIT_VALUE_OPTIONS.has(words[k]) ? 2 : 1;
    return words[k] === "push" && words.slice(k + 1).some((a) => /^(--for|-[A-Za-z]*f|\+.)/.test(a));
  });
}

function isForcePush(cmd, depth = 0) {
  let segs;
  try {
    segs = read(cmd, []);
  } catch {
    // Not only Unreadable: any failure of the reader falls back to the strict rule.
    const joined = cmd.replace(/\\\r?\n/g, "");
    return OLD.test(joined) || loose(joined);
  }
  const inert = segs.every(harmless);
  // Something on the line may run text or a variable (`$P -f`, `| sh`, `xargs`): the old rule stays.
  if (!inert && OLD.test(cmd.replace(/\\\r?\n/g, ""))) return true;
  return segs.some((seg) => {
    const data = inert && takesText(seg);
    const text = seg.pieces.map((p) => (data && p.quoted ? '""' : p.text)).join("");
    if (OLD.test(text) || forcedWords(seg.words)) return true;
    if (data) return false;
    // Text that something on the line may run: a heredoc fed to a shell, `bash -c "..."`.
    const nested = [...seg.heredocs, ...[...seg.words, ...seg.redirects].filter((w) => w !== cmd && /\spush\b/.test(w))];
    return nested.some((t) => OLD.test(t) || (depth < 4 && isForcePush(t, depth + 1)));
  });
}

// PowerShell shares this hook ("Bash|PowerShell"). It does not escape a quote with "\" (`"C:\"` is a
// whole string) and takes curly quotes as quotes, so such a line is also read its way.
function forcePush(cmd) {
  const asPowerShell = cmd.replace(/\\(?=["'])/g, "/").replace(/[\u201c-\u201e]/g, '"').replace(/[\u2018-\u201b]/g, "'");
  return isForcePush(cmd) || (asPowerShell !== cmd && isForcePush(asPowerShell));
}

// ---------- every rule ----------
const rules = [
  [/\brm\s+-[a-z]*r[a-z]*f|\brm\s+-[a-z]*f[a-z]*r/i, "recursive force delete (rm -rf)"],
  [/Remove-Item\b.*-Recurse.*-Force|Remove-Item\b.*-Force.*-Recurse/i, "recursive force delete (Remove-Item -Recurse -Force)"],
  [{ test: forcePush }, "force push"], // the push's own flags only, see isForcePush above
  [/\bgit\s+clean\s+-[a-z]*f/i, "git clean -f"],
  [/\bgit\s+reset\s+--hard\b/i, "git reset --hard"],
  [/\bgit\s+branch\s+-D\b/, "force branch delete"],
  [/\bDROP\s+(TABLE|DATABASE)\b/i, "DROP TABLE/DATABASE"],
  [/\b(curl|wget|iwr|Invoke-WebRequest)\b[^|]*\|\s*(ba|z)?sh\b|\|\s*(iex|Invoke-Expression)\b/i, "piping a download into a shell"],
  [/\bTRUNCATE\b/i, "TRUNCATE"],
  [/\b(dropdb|pg_restore\b.*--clean)\b/i, "dropping or overwriting a Postgres database"],
  [/\bdocker(-compose|\s+compose)\b.*\bdown\b.*(\s-v\b|--volumes\b)/i, "removing Compose volumes (the database)"],
  [/\bdocker\s+(volume\s+(rm|prune)|system\s+prune)\b/i, "removing Docker volumes"],
  [/\bdrizzle-kit\s+(push|drop)\b/i, "drizzle-kit push/drop (use generated migrations, ADR 0010)"],
  [/\bcloudflared\s+tunnel\s+(delete|cleanup)\b/i, "deleting a Cloudflare Tunnel"],
  [/\bgh\s+(repo\s+delete|issue\s+delete|release\s+delete)\b/i, "deleting GitHub resources"],
  [/\b(npm|npx|pnpm)\s+publish\b/i, "publishing a package"],
];

for (const [re, what] of rules) {
  if (re.test(cmd)) {
    deny(
      `Blocked by repository policy (AGENTS.md, Destructive operations): ${what}. ` +
        "Stop and explain to the human what you would run and why; prefer a reversible alternative.",
    );
  }
}
process.exit(0);
