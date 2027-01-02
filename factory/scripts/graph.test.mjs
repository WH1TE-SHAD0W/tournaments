import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FILES, OUT, RELEASED_BEFORE, VERSION, buildGraph, changedGraphFiles, installArgs, installInCloud, normalize, sessionStart } from "./graph.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const read = (path) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n");

const work = mkdtempSync(join(tmpdir(), "graph-test-"));
after(() => rmSync(work, { recursive: true, force: true }));
let count = 0;
const newDir = () => {
  const dir = join(work, String(++count));
  mkdirSync(dir);
  return dir;
};
function git(root, ...args) {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
function write(root, path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}
function commit(root) {
  git(root, "add", "-A");
  git(root, "commit", "-qm", "x", "--allow-empty");
}
function newRepo() {
  const root = newDir();
  git(root, "init", "-q", "-b", "main");
  commit(root);
  return root;
}

const graph = (nodes, sha) => `{"graph":{"v":1},"nodes":[${nodes}],"links":[],"built_at_commit":"${sha}"}`;
const report = (nodes, sha, date) => `# Graph Report - app  (${date})\n\n- ${nodes} nodes\n- Built from commit: \`${sha}\`\n`;

/** Stands in for the graphify command: writes the files it is told to, and working files beside them. */
function fakeGraphify({ nodes = 1, sha = "aaaa1111", date = "2030-01-01", version = VERSION, status = 0, html = true, calls = [] } = {}) {
  return (cmd, args, { root, env }) => {
    if (cmd === "git") {
      const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr };
    }
    calls.push({ args, env, root, files: readdirSync(root) });
    if (args[0] === "--version") return { status: 0, stdout: `graphify ${version}\n`, stderr: "" };
    if (status === 0) {
      write(root, `${OUT}/graph.json`, graph(nodes, sha));
      write(root, `${OUT}/GRAPH_REPORT.md`, report(nodes, sha, date));
      if (html) write(root, `${OUT}/graph.html`, `<p>${nodes}</p>`);
      write(root, `${OUT}/cache/x.json`, "{}");
      write(root, `${OUT}/.graphify_root`, ".");
    }
    return { status, stdout: "", stderr: status ? "boom" : "" };
  };
}

describe("the graph build (FAC-017)", () => {
  it("FAC-017 AC1: leaves exactly the three committed files, and drops one graphify no longer makes", () => {
    const root = newRepo();
    assert.equal(buildGraph({ root, exec: fakeGraphify() }), true);
    assert.deepEqual(readdirSync(join(root, OUT)).sort(), [...FILES].sort());
    commit(root);
    assert.equal(buildGraph({ root, exec: fakeGraphify({ html: false }) }), true);
    assert.deepEqual(readdirSync(join(root, OUT)).sort(), ["GRAPH_REPORT.md", "graph.json"]);
  });

  it("FAC-017 AC1: secrets and the generated tool configs are left out of the graph, and git ignores graphify's working files", () => {
    const ignored = read(".graphifyignore").split("\n");
    for (const line of [".env*", "*.pem", "*.key", ".claude/", ".opencode/", ".agents/agents/"]) assert.ok(ignored.includes(line), line);
    const gitignore = read(".gitignore").split("\n");
    assert.ok(gitignore.includes(`${OUT}/*`));
    for (const name of FILES) assert.ok(gitignore.includes(`!${OUT}/${name}`), name);
  });

  it("FAC-017 AC1, FAC-017 AC2: builds from the tracked files alone, in an empty folder, without a language model", () => {
    const root = newRepo();
    write(root, "tracked.ts", "");
    write(root, `${OUT}/graph.json`, "old");
    commit(root);
    write(root, "untracked.ts", "");
    const calls = [];
    buildGraph({ root, exec: fakeGraphify({ calls }) });
    const update = calls.find((c) => c.args[0] === "update");
    assert.deepEqual(update.args, ["update", "."]);
    assert.deepEqual(update.files, ["tracked.ts"], "no untracked file, and nothing carried over from the old graph");
    assert.equal(update.env.GRAPHIFY_BACKEND, "none");
    assert.equal(update.env.PYTHONHASHSEED, "0");
    assert.ok(!existsSync(update.root), "the temp folder is removed");
  });

  it("FAC-017 AC2: refuses another version, and a failed build changes nothing", () => {
    const root = newRepo();
    write(root, `${OUT}/graph.json`, "old");
    assert.throws(() => buildGraph({ root, exec: fakeGraphify({ version: "9.9.9" }) }), /found 9\.9\.9.*graph\.mjs install/);
    assert.throws(() => buildGraph({ root, exec: fakeGraphify({ status: 1 }) }), /exit 1.*boom/);
    assert.equal(readFileSync(join(root, OUT, "graph.json"), "utf8"), "old");
  });

  it("FAC-017 AC2: the install pins graphify and the date of everything it depends on", () => {
    assert.ok(installArgs().includes(`graphifyy==${VERSION}`));
    assert.equal(installArgs()[installArgs().indexOf("--exclude-newer") + 1], RELEASED_BEFORE);
  });

  it("FAC-017 AC5: another date and commit alone change nothing", () => {
    const root = newRepo();
    buildGraph({ root, exec: fakeGraphify() });
    commit(root);
    assert.equal(buildGraph({ root, exec: fakeGraphify({ sha: "b".repeat(64), date: "2030-02-02" }) }), false);
    assert.equal(buildGraph({ root, exec: fakeGraphify({ nodes: 2 }) }), true);
  });

  it("FAC-017 AC2: the files do not name the build folder, and the graph has one node or link per line", () => {
    const dir = "/tmp/factory-graph-Ab1/app";
    const text = JSON.stringify({ nodes: [{ id: "tmp_factory_graph_ab1_app_gone_x" }, { id: "b", file: `${dir}/b.ts` }], links: [] });
    assert.equal(normalize("graph.json", text, dir), '{\n"nodes":[\n{"id":"gone_x"},\n{"id":"b","file":"b.ts"}\n],\n"links":[]\n}\n');
    const html = '[{"id": "a", "label": "}, {"}, {"id": "b"}]';
    assert.equal(normalize("graph.html", html, dir), '[{"id": "a", "label": "}, {"},\n{"id": "b"}]');
  });
});

describe("the cloud session's install (FAC-017)", () => {
  const cloud = { CLAUDE_CODE_REMOTE: "true", PATH: "/usr/bin", HOME: "/home/x" };
  /** Stands in for the commands: `status` says how each ends, 127 meaning not installed. */
  const fake = (calls, status = {}, version = VERSION) => (cmd, args) => {
    calls.push([cmd, ...args]);
    const s = Array.isArray(status[cmd]) ? status[cmd].shift() : (status[cmd] ?? 0);
    return { status: s, stdout: cmd === "graphify" && s === 0 ? `graphify ${version}\n` : "", stderr: "" };
  };
  /** Runs the hook; returns its line, the commands it ran and how often it started the install. */
  function start(env, status, version) {
    const calls = [];
    let started = 0;
    const line = sessionStart({ env, exec: fake(calls, status, version), start: () => started++ });
    return { line, calls, started };
  }

  it("FAC-017 AC7: does nothing in a local session", () => {
    for (const CLAUDE_CODE_REMOTE of [undefined, "false"]) {
      assert.deepEqual(start({ ...cloud, CLAUDE_CODE_REMOTE }, { graphify: 127 }), { line: "", calls: [], started: 0 });
    }
  });

  it("FAC-017 AC7: does nothing when the pinned version is there", () => {
    const { line, started } = start(cloud);
    assert.deepEqual([line, started], ["", 0]);
  });

  it("FAC-017 AC7: starts the install and says so in one line when graphify is missing or another version", () => {
    for (const result of [start(cloud, { graphify: 127 }), start(cloud, {}, "9.9.9")]) {
      assert.equal(result.started, 1);
      assert.equal(result.line, `Installing graphify ${VERSION} in the background.`);
      assert.deepEqual(result.calls, [["graphify", "--version"]], "the hook itself installs nothing");
    }
  });

  it("FAC-017 AC7: puts the install folder on the session's PATH", () => {
    const file = join(newDir(), "env");
    start({ ...cloud, CLAUDE_ENV_FILE: file });
    assert.equal(readFileSync(file, "utf8"), 'export PATH="$PATH:$HOME/.local/bin"\n');
  });

  it("FAC-017 AC7: installs the pin with uv, and gets uv with pip when it is missing", () => {
    const uv = ["uv", ...installArgs()];
    let calls = [];
    assert.equal(installInCloud({ env: cloud, exec: fake(calls) }), true);
    assert.deepEqual(calls, [uv]);
    calls = [];
    assert.equal(installInCloud({ env: cloud, exec: fake(calls, { uv: [127, 0] }) }), true);
    assert.deepEqual(calls, [uv, ["pip3", "install", "-q", "uv"], uv]);
  });

  it("FAC-017 AC7: a failing installer fails the background install alone, never the hook", () => {
    assert.equal(installInCloud({ env: cloud, exec: fake([], { uv: 1 }) }), false);
    assert.equal(installInCloud({ env: cloud, exec: fake([], { uv: 127, pip3: 1 }) }), false);
    // Without graphify, uv or pip, and with a session file that cannot be written: still exit 0.
    const empty = newDir();
    const r = spawnSync(process.execPath, [join(HERE, "graph.mjs"), "session-start"], {
      env: { ...process.env, CLAUDE_CODE_REMOTE: "true", PATH: empty, HOME: empty, TMPDIR: work, TEMP: work, TMP: work, CLAUDE_ENV_FILE: empty },
      encoding: "utf8",
    });
    assert.deepEqual([r.status, r.stderr], [0, ""]);
  });

  it("FAC-017 AC7: Claude Code runs it when a session starts", () => {
    const [entry] = JSON.parse(read(".claude/settings.json")).hooks.SessionStart;
    assert.match(entry.hooks[0].command, /factory\/scripts\/graph\.mjs" session-start$/);
    assert.ok(entry.hooks[0].timeout <= 60);
  });
});

describe("the pull request check (FAC-017)", () => {
  it("FAC-017 AC6: finds an edit, a new file and a deletion in graphify-out/, and not what main changed meanwhile", () => {
    const root = newRepo();
    write(root, `${OUT}/graph.json`, "1");
    write(root, `${OUT}/graph.html`, "1");
    commit(root);
    git(root, "checkout", "-qb", "clean");
    write(root, "a.txt", "a");
    commit(root);
    git(root, "checkout", "-qb", "edited", "main");
    write(root, `${OUT}/graph.json`, "2");
    write(root, `${OUT}/new.md`, "2");
    rmSync(join(root, OUT, "graph.html"));
    commit(root);
    git(root, "checkout", "-q", "main");
    write(root, `${OUT}/GRAPH_REPORT.md`, "from CI");
    commit(root);
    // What actions/checkout gives a pull request run: the branch merged into its base.
    const merged = (branch) => {
      git(root, "checkout", "-q", "--detach", "main");
      git(root, "merge", "-q", "--no-ff", "-m", "merge", branch);
      return changedGraphFiles({ root });
    };
    assert.deepEqual(merged("clean"), []);
    assert.deepEqual(merged("edited"), [`${OUT}/graph.html`, `${OUT}/graph.json`, `${OUT}/new.md`]);
    assert.throws(() => changedGraphFiles({ root, base: "no-such-ref" }), /Cannot compare/);
  });

  it("FAC-017 AC6: the pipeline runs the check on pull requests, with the base commit fetched", () => {
    const job = /\n  factory:\n([\s\S]*?)\n  # Fails a PR/.exec(read(".github/workflows/pipeline.yml"))[1];
    assert.match(job, /fetch-depth: 2/);
    assert.match(job, /if: github\.event_name == 'pull_request'\n\s+run: node factory\/scripts\/graph\.mjs check-pr/);
  });
});

describe("the refresh workflow (FAC-017)", () => {
  const wf = read(".github/workflows/graph-refresh.yml");
  const [build, commitJob] = wf.split("\n  commit:\n");

  it("FAC-017 AC5, FAC-012 AC9: only the job that runs git can write, and it handles only the three files", () => {
    assert.match(wf, /\npermissions:\n  contents: read\n/);
    assert.doesNotMatch(build, /: write/);
    assert.match(build, /persist-credentials: false/);
    assert.match(commitJob, /permissions:\n      contents: write\n    steps:/);
    assert.doesNotMatch(commitJob, /node |pipx|graph\.mjs/, "no other program runs with the write token");
    assert.ok(commitJob.includes(`for name in ${FILES.join(" ")}; do`));
    assert.match(commitJob, /git add --all --force -- graphify-out\n/);
    assert.match(commitJob, /git push origin HEAD:main/);
    assert.doesNotMatch(wf, /push[^\n]*(--force|-f\b)|gh pr\b|\bsecrets\./);
  });

  it("FAC-017 AC5: runs on a push to main and cannot start itself again", () => {
    assert.match(wf, /push:\n    branches: \[main\]\n    paths-ignore:\n      - graphify-out\/\*\*/);
    assert.match(build, /github\.actor != 'github-actions\[bot\]'/);
    assert.doesNotMatch(wf, /pull_request/);
  });
});

describe("the skill and AGENTS.md (FAC-017)", () => {
  it("FAC-017 AC3: AGENTS.md names the report, and the skill and the read-only shells know the commands", () => {
    assert.match(read("AGENTS.md"), /graphify-out\/GRAPH_REPORT\.md/);
    const skill = read(".agents/skills/graphify/SKILL.md");
    for (const cmd of ["query", "def", "callers", "affected", "path"]) assert.ok(skill.includes(`graphify ${cmd} `), cmd);
  });
});

describe("the graph-hint guard (FAC-017)", () => {
  const bin = newDir();
  const command = join(bin, process.platform === "win32" ? "graphify.exe" : "graphify");
  writeFileSync(command, "");
  chmodSync(command, 0o755);
  const project = newDir();
  write(project, `${OUT}/graph.json`, "{}");

  let session = 0;
  /** Runs the guard; every call is a new session unless one is given. Returns the advice, or "". */
  function hint(input, { path = [bin], root = project } = {}) {
    const r = spawnSync(process.execPath, [join(ROOT, "factory/guards/graph-hint.mjs")], {
      input: typeof input === "string" ? input : JSON.stringify({ session_id: `s${++session}`, cwd: root, ...input }),
      env: { ...process.env, PATH: path.join(delimiter), CLAUDE_PROJECT_DIR: root, TMPDIR: work, TEMP: work, TMP: work },
      encoding: "utf8",
    });
    assert.equal(r.status, 0, "it never blocks");
    assert.equal(r.stderr, "");
    if (!r.stdout) return "";
    const out = JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(out), ["hookSpecificOutput"]);
    assert.deepEqual(Object.keys(out.hookSpecificOutput), ["hookEventName", "additionalContext"], "no permission decision");
    return out.hookSpecificOutput.additionalContext;
  }
  const shell = (command) => ({ tool_name: "Bash", tool_input: { command } });

  it("FAC-017 AC4: advises before a search command and before Grep, Glob and Read", () => {
    for (const command of ["grep -rn foo apps", "rg foo", "find . -name '*.ts'", "cat apps/a.ts", "sed -n 1,9p a.ts", "cd apps && git grep foo"]) {
      assert.match(hint(shell(command)), /graphify query/, command);
    }
    assert.match(hint({ tool_name: "Grep", tool_input: { pattern: "foo" } }), /GRAPH_REPORT\.md/);
    assert.match(hint({ tool_name: "Glob", tool_input: { pattern: "**/*.ts", path: "apps" } }), /graphify/);
    assert.match(hint({ tool_name: "Read", tool_input: { file_path: join(project, "a.ts") } }), /graphify/);
  });

  it("FAC-017 AC4: is silent for other commands, filters, writes, the graph itself and files outside the project", () => {
    for (const command of ["pnpm test", "pnpm test | grep FAIL", "git commit -m 'find it'", "cat > a.txt", "sed -i s/a/b/ a.ts", "cat graphify-out/GRAPH_REPORT.md"]) {
      assert.equal(hint(shell(command)), "", command);
    }
    assert.equal(hint({ tool_name: "Read", tool_input: { file_path: join(project, OUT, "GRAPH_REPORT.md") } }), "");
    assert.equal(hint({ tool_name: "Read", tool_input: { file_path: join(work, "elsewhere.txt") } }), "");
  });

  it("FAC-017 AC4: is silent without graphify, without a graph, and on input it cannot read", () => {
    assert.equal(hint(shell("rg foo"), { path: [newDir()] }), "");
    assert.equal(hint(shell("rg foo"), { root: newDir() }), "");
    assert.equal(hint("not json"), "");
    assert.equal(hint("null"), "");
  });

  it("FAC-017 AC4: speaks once per session and once per subagent", () => {
    const main = { session_id: "same", ...shell("rg foo") };
    assert.notEqual(hint(main), "");
    assert.equal(hint(main), "");
    assert.notEqual(hint({ ...main, agent_id: "a1" }), "");
    assert.equal(hint({ ...main, agent_id: "a1" }), "");
  });

  it("FAC-017 AC4: Claude Code runs it before every tool that searches", () => {
    const entry = JSON.parse(read(".claude/settings.json")).hooks.PreToolUse.find((e) => e.hooks.some((h) => h.command.includes("graph-hint")));
    for (const tool of ["Bash", "PowerShell", "Grep", "Glob", "Read"]) assert.match(tool, new RegExp(`^(${entry.matcher})$`));
  });
});
