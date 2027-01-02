// npm run build: writes dist/, static files with relative paths.
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { page } from "./src/page.js";
import { meta, text } from "./src/content.js";
const reg = JSON.parse(readFileSync("registration.json", "utf8"));
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/fonts", { recursive: true });
cpSync("src/fonts", "dist/fonts", { recursive: true });
for (const f of ["icon.svg", "preview.png"]) if (existsSync(`src/${f}`)) cpSync(`src/${f}`, `dist/${f}`);
writeFileSync("dist/index.html", page(reg));
await build({ entryPoints: ["src/app.js"], bundle: true, minify: true, format: "iife", target: "es2021", charset: "utf8", outfile: "dist/app.js" });
await build({ entryPoints: ["src/style.css"], minify: true, target: ["chrome110", "safari16"], external: ["fonts/*"], bundle: true, outfile: "dist/style.css" });
writeFileSync("dist/robots.txt", `User-agent: *\nAllow: /\nSitemap: ${meta.url}sitemap.xml\n`);
writeFileSync("dist/sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${meta.url}</loc><lastmod>${meta.date}</lastmod></url></urlset>\n`);
writeFileSync("dist/llms.txt", `# ${meta.title}\n\n> ${meta.description}\n\n${text.plain.body}\n\n- [${meta.title}](${meta.url}): Stránka, na ktorej sa hráč alebo jeho rodič prihlási na turnaj a dostane osobný odkaz.\n`);
console.log("dist/ built");
