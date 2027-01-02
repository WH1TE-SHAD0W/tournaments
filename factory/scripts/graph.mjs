#!/usr/bin/env node
// The code graph in graphify-out/ (FAC-017, ADR 0004), made by Graphify from the files alone: no
// language model, no API key.
//
//   node factory/scripts/graph.mjs install               install the pinned graphify (needs uv)
//   node factory/scripts/graph.mjs build                 build graphify-out/ from scratch (CI, on main)
//   node factory/scripts/graph.mjs check-pr [--base ref] fail when the pull request changes graphify-out/
//   node factory/scripts/graph.mjs session-start         Claude Code's SessionStart hook: in a cloud session
//                                                        without the pinned graphify, start `session-install`
//   node factory/scripts/graph.mjs session-install       what the hook runs in the background: `install`,
//                                                        with uv from pip when uv is missing
//
// `--root <folder>` names the repository when this file is not in its factory/scripts/.
//
// `build` copies the tracked files to an empty temp folder and runs graphify there, so the graph holds
// nothing else and takes nothing over from the last one. Graphify stamps the date and its own folder on
// what it writes; those are removed, so the same files always give the same bytes and an unrelated push
// makes no commit. With GITHUB_OUTPUT set it writes `changed=true|false` there.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// To raise the version: change both lines. RELEASED_BEFORE also fixes the versions of what graphify
// depends on, so the same commit gives the same graph on every machine.
export const VERSION = "0.9.138";
export const RELEASED_BEFORE = "2026-12-30T00:00:00Z";

export const OUT = "graphify-out";
/** The committed files. graph.html is left out by graphify itself when the graph is very large. */
export const FILES = ["graph.json", "graph.html", "GRAPH_REPORT.md"];
const REQUIRED = ["graph.json", "GRAPH_REPORT.md"];

function run(cmd, args, { root, env, show = false, timeout }) {
  const r = spawnSync(cmd, args, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
    timeout,
    stdio: show ? ["ignore", "inherit", "inherit"] : ["ignore", "pipe", "pipe"],
  });
  return { status: r.error ? 127 : r.status, stdout: r.stdout ?? "", stderr: r.stderr || r.error?.message || "" };
}

export const installArgs = () => ["tool", "install", "--force", "--exclude-newer", RELEASED_BEFORE, `graphifyy==${VERSION}`];

const versionOf = (text) => /(\d+\.\d+\.\d+\S*)/.exec(text)?.[1];

/** Where uv puts the commands it installs, which a fresh container may not have on PATH. */
const localBin = (env) => join(env.HOME || homedir(), ".local", "bin");
const pathWithLocalBin = (env) => [env.PATH, localBin(env)].filter(Boolean).join(delimiter);

function startInstall() {
  const log = openSync(join(tmpdir(), "factory-graphify-install.log"), "w");
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "session-install"], {
    detached: true,
    stdio: ["ignore", log, log],
  });
  child.on("error", () => {});
  child.unref();
}

/**
 * Claude Code's SessionStart hook (FAC-017 AC7). Does nothing outside a cloud session. There it never waits
 * for the install, which can take longer than a hook may: it starts it in the background and returns.
 * @returns {string} the one line to tell the session, or "" when there is nothing to do
 */
export function sessionStart({ env = process.env, exec = run, start = startInstall } = {}) {
  if (env.CLAUDE_CODE_REMOTE !== "true") return "";
  // The session's later commands must find what is installed there.
  if (env.CLAUDE_ENV_FILE && !(env.PATH ?? "").split(delimiter).includes(localBin(env))) {
    appendFileSync(env.CLAUDE_ENV_FILE, 'export PATH="$PATH:$HOME/.local/bin"\n');
  }
  const found = exec("graphify", ["--version"], { root: DEFAULT_ROOT, env: { PATH: pathWithLocalBin(env) }, timeout: 10_000 });
  if (found.status === 0 && versionOf(found.stdout) === VERSION) return "";
  start();
  return `Installing graphify ${VERSION} in the background.`;
}

/** The background install: uv, which pip installs first when it is missing. */
export function installInCloud({ env = process.env, exec = run } = {}) {
  const options = { root: DEFAULT_ROOT, env: { PATH: pathWithLocalBin(env) }, show: true, timeout: 600_000 };
  let r = exec("uv", installArgs(), options);
  if (r.status === 127 && exec("pip3", ["install", "-q", "uv"], options).status === 0) r = exec("uv", installArgs(), options);
  return r.status === 0;
}

/**
 * One of graphify's files without what differs between two builds of the same files: the date, the commit
 * and the build folder, which can end up in the id of an import that leads nowhere. The graph is one
 * enormous line; one node or link per line keeps searches and diffs readable.
 */
export function normalize(name, text, buildDir) {
  const id = buildDir.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "").toLowerCase();
  let out = text;
  for (const path of new Set([JSON.stringify(buildDir).slice(1, -1), buildDir, buildDir.replace(/\\/g, "/")])) {
    out = out.replaceAll(`${path}/`, "").replaceAll(path, ".");
  }
  out = out.replaceAll(`${id}_`, "").replaceAll(id, "root");
  if (name === "graph.json") {
    const { built_at_commit: _, ...graph } = JSON.parse(out);
    const value = (v) =>
      Array.isArray(v) && v.length ? `[\n${v.map((item) => JSON.stringify(item)).join(",\n")}\n]` : JSON.stringify(v);
    return `{\n${Object.entries(graph).map(([k, v]) => `${JSON.stringify(k)}:${value(v)}`).join(",\n")}\n}\n`;
  }
  if (name === "GRAPH_REPORT.md") {
    return out
      .replace(/^(# Graph Report .*?)\s+\(\d{4}-\d{2}-\d{2}\)$/m, "$1")
      .replace(/^- Built from commit: `[0-9a-f]+`\n/m, "");
  }
  // graph.html: a quote inside a string is escaped, so `}, {"id":` only stands between two items.
  return out.replace(/\}, \{"(id|from)":/g, '},\n{"$1":');
}

/** The report's title is the build folder's name, so it must not depend on where the repository is. */
function projectName(root) {
  const config = join(root, "factory", "project.json");
  return (existsSync(config) && JSON.parse(readFileSync(config, "utf8")).slug) || basename(root);
}

/**
 * Builds graphify-out/ from the tracked files. Throws, and changes nothing, when graphify is missing,
 * another version, or fails.
 * @returns {boolean} whether it differs from the committed one
 */
export function buildGraph({ root = DEFAULT_ROOT, exec = run, show = false } = {}) {
  const must = (what, r) => {
    if (r.status !== 0) throw new Error(`${what} failed (exit ${r.status}). ${r.stderr}`.trim());
    return r;
  };
  const found = exec("graphify", ["--version"], { root });
  const version = versionOf(found.stdout);
  if (found.status !== 0 || version !== VERSION) {
    throw new Error(`graphify ${VERSION} is needed, found ${version ?? "none"}. Run: node factory/scripts/graph.mjs install`);
  }

  const work = mkdtempSync(join(realpathSync(tmpdir()), "factory-graph-"));
  try {
    const src = join(work, projectName(root));
    mkdirSync(src);
    must("git checkout-index", exec("git", ["checkout-index", "--all", `--prefix=${src.replace(/\\/g, "/")}/`], { root }));
    rmSync(join(src, OUT), { recursive: true, force: true });
    // A fixed hash seed: without it Python lists the import cycles in another order each time.
    const env = { GRAPHIFY_BACKEND: "none", GRAPHIFY_OUT: OUT, PYTHONHASHSEED: "0" };
    must("graphify update", exec("graphify", ["update", "."], { root: src, env, show }));
    const files = new Map();
    for (const name of FILES) {
      const path = join(src, OUT, name);
      if (existsSync(path)) files.set(name, normalize(name, readFileSync(path, "utf8"), src));
      else if (REQUIRED.includes(name)) throw new Error(`graphify update wrote no ${name}.`);
    }
    rmSync(join(root, OUT), { recursive: true, force: true });
    mkdirSync(join(root, OUT));
    for (const [name, text] of files) writeFileSync(join(root, OUT, name), text);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return must("git status", exec("git", ["status", "--porcelain", "--", OUT], { root })).stdout.trim() !== "";
}

/**
 * The files under graphify-out/ that a pull request changes. In CI the checkout is GitHub's merge of the
 * pull request into its base, so its first parent is the base and the difference is the pull request.
 */
export function changedGraphFiles({ root = DEFAULT_ROOT, base = "HEAD^1", exec = run } = {}) {
  const r = exec("git", ["diff", "--name-only", "--no-renames", base, "HEAD", "--", OUT], { root });
  if (r.status !== 0) throw new Error(`Cannot compare with ${base}: ${r.stderr.trim()}`);
  return r.stdout.split("\n").filter(Boolean);
}

function main([command, ...rest]) {
  const option = (name) => {
    const at = rest.indexOf(name);
    if (at !== -1 && !rest[at + 1]) throw new Error(`${name} needs a value`);
    return at === -1 ? undefined : rest[at + 1];
  };
  const root = resolve(option("--root") ?? DEFAULT_ROOT);
  if (command === "install") {
    const r = run("uv", installArgs(), { root: DEFAULT_ROOT, show: true });
    if (r.status === 127) throw new Error("uv is not installed: https://docs.astral.sh/uv/getting-started/installation/");
    if (r.status !== 0) throw new Error(`uv tool install failed (exit ${r.status}).`);
  } else if (command === "session-start") {
    // A session starts whatever happens here: no failure, and nothing on stderr.
    try {
      const line = sessionStart();
      if (line) console.log(line);
    } catch {
      // The graph is a help, not a need.
    }
  } else if (command === "session-install") {
    if (!installInCloud()) throw new Error(`graphify ${VERSION} could not be installed.`);
  } else if (command === "build") {
    const changed = buildGraph({ root, show: true });
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
    console.log(changed ? `${OUT}/ is rebuilt.` : `${OUT}/ is already up to date.`);
  } else if (command === "check-pr") {
    const files = changedGraphFiles({ root, base: option("--base") });
    if (files.length) {
      throw new Error(
        `Only CI writes ${OUT}/, on main (FAC-017). This pull request changes:\n${files.map((f) => `  ${f}`).join("\n")}\n` +
          `Put the folder back as it is on main: git fetch origin main && git checkout origin/main -- ${OUT}\n` +
          `(when main has no ${OUT}/ yet: git rm -r --cached ${OUT}), then commit.`,
      );
    }
    console.log(`${OUT}/ is untouched.`);
  } else {
    throw new Error("Usage: node factory/scripts/graph.mjs install | build | check-pr [--base <ref>] | session-start [--root <folder>]");
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
