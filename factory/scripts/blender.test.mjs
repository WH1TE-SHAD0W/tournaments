import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { modelSize } from "./blender.mjs";

const SCRIPT = fileURLToPath(new URL("./blender.mjs", import.meta.url));
const KIT = fileURLToPath(new URL("../blender/kit.py", import.meta.url));

describe("blender", () => {
  it("says what a model costs the visitor", () => {
    const json = Buffer.from(JSON.stringify({ accessors: [{ count: 36 }], meshes: [{ primitives: [{ indices: 0, attributes: {} }] }], nodes: [{ mesh: 0 }, { mesh: 0 }, {}], images: [{}] }));
    const head = Buffer.alloc(20);
    head.write("glTF", 0, "latin1");
    head.writeUInt32LE(json.length, 12);
    assert.deepEqual(modelSize(Buffer.concat([head, json])), { bytes: 20 + json.length, triangles: 24, meshes: 1, pictures: 1, clips: 0 });
    assert.throws(() => modelSize(Buffer.from("a picture, not a model")), /not a \.glb/);
  });

  it("says how to install it when it isn't there", () => {
    const r = spawnSync(process.execPath, [SCRIPT, "run", "scene.py"], { encoding: "utf8", env: { ...process.env, BLENDER_HOME: "/nowhere" } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /blender\.mjs setup/);
  });

  it("refuses what it doesn't know, films among it", () => {
    for (const what of ["melt", "film"]) assert.equal(spawnSync(process.execPath, [SCRIPT, what], { encoding: "utf8" }).status, 1);
  });

  it("has a kit that is valid Python and makes objects, not films", () => {
    const r = spawnSync("python3", ["-c", "import ast,sys; ast.parse(open(sys.argv[1], encoding='utf-8').read())", KIT], { encoding: "utf8" });
    if (r.error) return; // no Python on this machine
    assert.equal(r.status, 0, r.stderr);
    const kit = readFileSync(KIT, "utf8");
    for (const f of ["bake", "clip", "model", "still"]) assert.match(kit, new RegExp(`^def ${f}\\(`, "m"));
    assert.doesNotMatch(kit, /^def film/m);
  });
});
