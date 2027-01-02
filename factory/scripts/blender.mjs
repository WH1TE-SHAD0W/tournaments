#!/usr/bin/env node
// Blender for the designer: 3D objects for a page that the browser shows and the visitor moves, and stills of them. The `blender`
// skill says when it is worth it and how to work with it; factory/blender/kit.py has what a scene needs. It makes no films.
//
//   setup                     installs Blender as a Python module outside the repository (about 1 GB, half a minute)
//   run <script.py> [args]    runs a scene script with it, at a low priority
//   size <model.glb>...       what a model costs the visitor: weight, triangles, pictures; fails above --max (3 MB together)
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const VERSION = "5.3.1"; // the PyPI package `bpy`; it needs exactly this Python
const PYTHON = "3.13";
const HOME = process.env.BLENDER_HOME ?? join(homedir(), ".cache", `factory-blender-${VERSION}`);
const python = join(HOME, "bin", "python");
const KIT = fileURLToPath(new URL("../blender", import.meta.url));
const go = (cmd, args, options = {}) => spawnSync(cmd, args, { stdio: "inherit", ...options }).status ?? 1;

/** Weight, triangles as drawn, meshes and pictures of a .glb, from its own table of contents. */
export function modelSize(bytes) {
  if (bytes.length < 20 || bytes.toString("latin1", 0, 4) !== "glTF") throw new Error("not a .glb file");
  const g = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
  const count = (p) => { const n = g.accessors[p.indices ?? p.attributes.POSITION].count; return (p.mode ?? 4) === 4 ? n / 3 : Math.max(0, n - 2); };
  const each = (g.meshes ?? []).map((m) => m.primitives.reduce((n, p) => n + count(p), 0));
  return { bytes: bytes.length, triangles: Math.round((g.nodes ?? []).reduce((n, x) => n + (x.mesh === undefined ? 0 : each[x.mesh]), 0)), meshes: each.length, pictures: (g.images ?? []).length, clips: (g.animations ?? []).length };
}

function main([what, ...args]) {
  const flag = (name, otherwise) => { const i = args.indexOf(`--${name}`); return i < 0 ? otherwise : Number(args.splice(i, 2)[1]); };
  if (what === "setup") {
    if (existsSync(python) && go(python, ["-c", "import bpy"], { stdio: "ignore" }) === 0) return console.log(`Blender ${VERSION} is ready: ${python}`), 0;
    mkdirSync(HOME, { recursive: true });
    if (go(`python${PYTHON}`, ["-m", "venv", HOME])) throw new Error(`Python ${PYTHON} is needed for Blender ${VERSION}`);
    if (go(python, ["-m", "pip", "install", "-q", "--disable-pip-version-check", "--only-binary", ":all:", `bpy==${VERSION}`])) throw new Error("Blender could not be installed: is pypi.org reachable, and are 1.5 GB free?");
    return console.log(`Blender ${VERSION} is ready: ${python}`), 0;
  }
  if (what === "where") { if (!existsSync(python)) return 1; return console.log(python), 0; }
  if (what === "run" && args[0]) {
    if (!existsSync(python)) throw new Error("Blender is not installed here: node factory/scripts/blender.mjs setup");
    return go("nice", ["-n", "10", python, resolve(args[0]), ...args.slice(1)], { env: { ...process.env, PYTHONPATH: KIT, PYTHONDONTWRITEBYTECODE: "1" } });
  }
  if (what === "size" && args.length) {
    const max = flag("max", 3), all = args.map((f) => ({ f, ...modelSize(readFileSync(f)) })), sum = all.reduce((n, x) => n + x.bytes, 0) / 1048576;
    for (const x of all) console.log(`${x.f}: ${Math.round(x.bytes / 1024)} KB, ${x.triangles} triangles, ${x.meshes} meshes, ${x.pictures} pictures, ${x.clips} clips`);
    console.log(`Together ${sum.toFixed(1)} MB of ${max}`);
    return sum > max ? 1 : 0;
  }
  throw new Error("Usage: blender.mjs setup | where | run <script.py> [args] | size <model.glb>... [--max 3]");
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  }
}
