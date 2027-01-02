// node build.mjs: puts src/ together into dist/. No packages are needed.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
rmSync(new URL("dist", import.meta.url), { recursive: true, force: true });
mkdirSync(new URL("dist/fonts", import.meta.url), { recursive: true });
cpSync(new URL("style-page/fonts", import.meta.url), new URL("dist/fonts", import.meta.url), { recursive: true });
cpSync(new URL("style-page/icon.svg", import.meta.url), new URL("dist/icon.svg", import.meta.url));
// One plain script, so that it also runs when the file is opened without a server.
const js = ["words", "model", "view", "screens", "demo"].map((f) => read(`src/${f}.js`)).join("\n");
writeFileSync(new URL("dist/app.js", import.meta.url), `(() => {\n"use strict";\nconst DATA = ${JSON.stringify(JSON.parse(read("referee.json")))};\n${js}\n})();\n`);
for (const f of ["index.html", "style.css"]) writeFileSync(new URL(`dist/${f}`, import.meta.url), read(`src/${f}`));
