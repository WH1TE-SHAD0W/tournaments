#!/usr/bin/env node
// Builds and guards the committed code graph in graphify-out/ (FAC-017, ADR 0018).
//
//   node factory/scripts/code-graph.mjs --build [--rev <commit>] [--out <dir>]
//       build the graph of one commit (default HEAD) with Graphify and write the three committed
//       files to <dir> (default graphify-out). Needs the pinned `graphify` on PATH.
//   node factory/scripts/code-graph.mjs --verify-only-graph
//       exit 1 unless every change in the work tree is one of the three files (the CI commit)
//   node factory/scripts/code-graph.mjs --check-pr --base <commit>
//       exit 1 when HEAD changes graphify-out/ compared with <commit>, the PR's base (CI)
//   node factory/scripts/code-graph.mjs --install
//       Claude Code's SessionStart hook (FAC-017 item 7): in a cloud session without the pinned
//       Graphify, start its install in the background. Always exits 0.
//
// The build is code-only: Graphify's local syntax pass, no language model, no API key. The same
// commit always gives the same bytes, because the build
//   - reads an export of the commit's tracked files (`git archive`) in an empty temp directory, so
//     nothing untracked or ignored can get in and no earlier graph changes the result;
//   - fixes Python's hash seed (the import cycle list follows set order otherwise);
//   - removes what depends on where and when it ran: the temp directory's path, which Graphify puts
//     in the id of an import it cannot resolve, and the report's date.
// graph.json is written with one node or edge per line, so a text search that hits it prints one
// entry and not the whole file.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const GRAPH_DIR = "graphify-out";
export const GRAPH_FILES = ["graph.json", "graph.html", "GRAPH_REPORT.md"];
const REQUIREMENTS = "factory/graphify/requirements.txt";

function run(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, ...options });
  if (r.error) throw new Error(`${cmd} could not be started: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (exit ${r.status}): ${r.stderr}`);
  return r.stdout;
}

/** The Graphify version every build uses, from the pinned requirements file. */
export function pinnedVersion(requirements) {
  const m = /^graphifyy==(\S+)/m.exec(requirements);
  if (!m) throw new Error(`No graphifyy==<version> line in ${REQUIREMENTS}.`);
  return m[1];
}

/** Starts a command that outlives this process; a command that cannot start is not an error here. */
function detach(cmd, args, env) {
  const child = spawn(cmd, args, { env, detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
}

/**
 * Starts the install of the pinned Graphify in a cloud session that lacks it (FAC-017 item 7).
 * Only the two version checks are waited for: the install runs detached, so it never holds up the
 * session start. Returns the line to print, or nothing when there is nothing to do.
 */
export function installInCloud({ env = process.env, exec = spawnSync, start = detach, home = homedir() } = {}) {
  if (env.CLAUDE_CODE_REMOTE !== "true") return undefined;
  const requirements = join(ROOT, REQUIREMENTS);
  const pin = pinnedVersion(readFileSync(requirements, "utf8"));
  // Windows spells it `Path`; two spellings in one environment would be ambiguous.
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const withBin = { ...env, [key]: [join(home, ".local", "bin"), env[key]].filter(Boolean).join(delimiter) };
  const probe = (cmd) => exec(cmd, ["--version"], { env: withBin, encoding: "utf8", timeout: 10_000 });
  const found = probe("graphify");
  if (found.status === 0 && found.stdout.trim().split(/\s+/).pop() === pin) return undefined;
  if (probe("uv").status === 0) {
    // The constraints hold every dependency at the version CI builds the graph with; wheels only, so no
    // package's build code runs. Unlike CI and the pip path, uv does not check the hashes here.
    start("uv", ["tool", "install", "--quiet", "--no-build", "--constraints", requirements, `graphifyy==${pin}`], withBin);
  } else {
    start("pip3", ["install", "--quiet", "--require-hashes", "--only-binary", ":all:", "-r", requirements], withBin);
  }
  return `Installing graphifyy ${pin} in the background (FAC-017).`;
}

/** Graphify turns a path into an id by lower-casing it and joining its words with `_`. */
export const pathSlug = (path) =>
  path
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "");

/** graph.json without the build directory's path, one node or edge per line. */
export function normalizeGraph(text, buildDir) {
  const slug = `${pathSlug(buildDir)}_`;
  const graph = JSON.parse(text.replaceAll(`${buildDir}/`, "").replaceAll(slug, ""));
  delete graph.built_at_commit;
  const value = (v) =>
    Array.isArray(v) && v.length > 0 ? `[\n${v.map((item) => JSON.stringify(item)).join(",\n")}\n]` : JSON.stringify(v);
  return `{\n${Object.entries(graph)
    .map(([key, v]) => `${JSON.stringify(key)}: ${value(v)}`)
    .join(",\n")}\n}\n`;
}

/** GRAPH_REPORT.md or graph.html without the build directory's path and the report's date. */
export function normalizeText(text, buildDir) {
  return text
    .replaceAll(`${buildDir}/`, "")
    .replaceAll(`${pathSlug(buildDir)}_`, "")
    .replace(/^(# Graph Report - .*?)\s+\(\d{4}-\d{2}-\d{2}\)$/m, "$1");
}

export function build({ rev = "HEAD", out = join(ROOT, GRAPH_DIR), root = ROOT, graphify = "graphify" } = {}) {
  const pin = pinnedVersion(readFileSync(join(ROOT, REQUIREMENTS), "utf8"));
  const version = run(graphify, ["--version"]).trim().split(/\s+/).pop();
  if (version !== pin) {
    throw new Error(`graphify ${version} is installed, the pinned version is ${pin}: uv tool install graphifyy==${pin}`);
  }
  const work = realpathSync(mkdtempSync(join(tmpdir(), "code-graph-")));
  try {
    // The report's title is the directory's name.
    const name = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name;
    const dir = join(work, name);
    mkdirSync(dir);
    const tar = join(work, "tree.tar");
    run("git", ["archive", "--format=tar", "-o", tar, rev], { cwd: root });
    run("tar", ["-xf", tar, "-C", dir]);
    // An earlier graph in the commit would be updated, not replaced.
    rmSync(join(dir, GRAPH_DIR), { recursive: true, force: true });

    // No GRAPHIFY_* setting of the caller changes the result.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GRAPHIFY_")));
    Object.assign(env, { GRAPHIFY_BACKEND: "none", GRAPHIFY_NO_AUTO_REFRESH: "1", PYTHONHASHSEED: "0" });
    run(graphify, ["update", "."], { cwd: dir, env });

    mkdirSync(out, { recursive: true });
    for (const file of GRAPH_FILES) {
      const text = readFileSync(join(dir, GRAPH_DIR, file), "utf8");
      writeFileSync(join(out, file), file === "graph.json" ? normalizeGraph(text, dir) : normalizeText(text, dir));
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Paths in the work tree that are changed and are not one of the graph's files. */
export function changesOutsideGraph(root = ROOT) {
  const allowed = new Set(GRAPH_FILES.map((f) => `${GRAPH_DIR}/${f}`));
  // -z: paths as they are, a rename as two entries; every entry must be allowed.
  const entries = run("git", ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root });
  return entries
    .split("\0")
    .filter(Boolean)
    .map((entry) => entry.slice(3))
    .filter((path) => !allowed.has(path));
}

/**
 * Files in graphify-out/ that HEAD changes compared with its base. A base without a graph is the
 * pull request that introduces it, the only one that may add the files.
 */
export function graphChangesInPr(base, root = ROOT) {
  const inBase = run("git", ["ls-tree", "-r", "--name-only", base, "--", `${GRAPH_DIR}/`], { cwd: root }).trim();
  if (!inBase) return [];
  return run("git", ["diff", "--name-only", "-z", "--no-renames", base, "HEAD", "--", `${GRAPH_DIR}/`], { cwd: root })
    .split("\0")
    .filter(Boolean);
}

function main(argv) {
  if (argv[0] === "--install") {
    // A session start must never fail because of this.
    try {
      const line = installInCloud();
      if (line) console.log(line);
    } catch (error) {
      console.log(`Graphify was not installed: ${error.message.split("\n")[0]}`);
    }
    return;
  }
  const option = (name) => {
    const i = argv.indexOf(name);
    if (i === -1) return undefined;
    if (!argv[i + 1]) throw new Error(`Missing value for ${name}.`);
    return argv[i + 1];
  };
  if (argv[0] === "--build") {
    build({ rev: option("--rev"), out: resolve(option("--out") ?? join(ROOT, GRAPH_DIR)) });
    console.log("Code graph built.");
  } else if (argv[0] === "--verify-only-graph") {
    const outside = changesOutsideGraph();
    if (outside.length > 0) throw new Error(`Changed outside the code graph's files, refusing:\n${outside.join("\n")}`);
    console.log("Only the code graph's files changed.");
  } else if (argv[0] === "--check-pr") {
    const base = option("--base");
    if (!base) throw new Error("--check-pr needs --base <commit>.");
    const changed = graphChangesInPr(base);
    if (changed.length > 0) {
      throw new Error(
        `This pull request changes the generated code graph (FAC-017):\n${changed.join("\n")}\n` +
          `CI rebuilds it on main after the merge. Take it back: git checkout origin/main -- ${GRAPH_DIR}/`,
      );
    }
    console.log("The pull request leaves the code graph alone.");
  } else {
    throw new Error("Use --build, --verify-only-graph, --check-pr --base <commit> or --install.");
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
