#!/usr/bin/env node
// Makes or edits a picture with Google's image models ("Nano Banana", Gemini API) and writes down where it came from.
// What a generated picture may be used for: factory/rules/pictures.md.
//
// Usage: node factory/scripts/make-image.mjs --prompt "<text>" | --prompt-file <file>  --out <picture.png>
//          [--ref <picture>]...      up to 14 pictures to start from or to keep to: a sketch, a render, a photo you may use
//          [--ratio 16:9] [--size 1K|2K|4K] [--transparent] [--model <id>] [--dry-run]
//
// The key: a network secret for generativelanguage.googleapis.com with the header x-goog-api-key (cloud sessions add it on the
// way out, so nothing here ever sees it), or the variable GEMINI_API_KEY. Never in the repository, a prompt or a chat.
// Every call costs money: draft at 1K, and make the chosen one larger. Writes <picture>.json beside the picture: model, prompt,
// the pictures it started from, date. Keep it; CREDITS or SOURCES says "generated".
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const URL_ = "https://generativelanguage.googleapis.com/v1beta/interactions";
export const MODELS = ["gemini-nano-banana-3", "gemini-nano-banana-2.1", "gemini-3.1-flash-lite-image"]; // best first, cheapest last
const RATIOS = ["1:1", "1:4", "4:1", "1:8", "8:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];
const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

export function parse(argv) {
  const o = { ref: [], ratio: "16:9", size: "1K", model: MODELS[0] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--transparent" || a === "--dry-run") o[a.slice(2)] = true;
    else if (a === "--ref" && argv[i + 1]) o.ref.push(argv[++i]);
    else if (/^--(prompt|prompt-file|out|ratio|size|model)$/.test(a) && argv[i + 1]) o[a.slice(2)] = argv[++i];
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (o["prompt-file"]) o.prompt = readFileSync(o["prompt-file"], "utf8").trim();
  if (!o.prompt || !o.out) throw new Error("--prompt (or --prompt-file) and --out are needed");
  if (!RATIOS.includes(o.ratio)) throw new Error(`--ratio is one of ${RATIOS.join(", ")}`);
  if (!["1K", "2K", "4K"].includes(o.size)) throw new Error("--size is 1K, 2K or 4K");
  if (!/\.(png|jpe?g)$/i.test(o.out)) throw new Error("--out ends in .png or .jpg");
  if (o.transparent && extname(o.out).toLowerCase() !== ".png") throw new Error("a transparent picture is a .png");
  if (o.ref.length > 14) throw new Error("at most 14 pictures to start from");
  for (const r of o.ref) if (!existsSync(r) || !MIME[extname(r).toLowerCase()]) throw new Error(`Not a picture: ${r}`);
  if (/@[\w-]+\.\w|(?:\+|00)\d[\d ]{7,}/.test(o.prompt)) throw new Error("the prompt holds an email address or a phone number; a prompt goes to an outside service");
  return o;
}

/** The request body for the Interactions API. */
export function request(o, read = (f) => readFileSync(f).toString("base64")) {
  const input = o.ref.length ? [{ type: "text", text: o.prompt }, ...o.ref.map((f) => ({ type: "image", data: read(f), mime_type: MIME[extname(f).toLowerCase()] }))] : o.prompt;
  return { model: o.model, input, response_format: { type: "image", aspect_ratio: o.ratio, image_size: o.size, mime_type: MIME[extname(o.out).toLowerCase()], ...(o.transparent ? { background: "transparent" } : {}) } };
}

/** The first picture in an answer as { data, mime_type }, or an error that says what came instead. */
export function pictureIn(answer) {
  const parts = (answer.steps ?? []).filter((s) => s.type === "model_output").flatMap((s) => s.content ?? []);
  const picture = parts.find((p) => p.type === "image" && p.data);
  if (picture) return picture;
  throw new Error(`No picture came back (status ${answer.status ?? "unknown"}): ${parts.map((p) => p.text).filter(Boolean).join(" ").slice(0, 300) || "no reason given"}`);
}

/** What a file really is, from its first bytes. */
export const kind = (bytes) => (bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : "unknown");

export function explain(status, message) {
  if (/API[_ ]key/i.test(message) || status === 401 || status === 403) return `Google refused the key (${status}). Save it as a network secret for generativelanguage.googleapis.com, header x-goog-api-key, without a prefix, or set GEMINI_API_KEY. ${MODELS[0]} needs a key with billing switched on.`;
  if (status === 429) return "Too many calls or no budget left (429). Wait, or use a cheaper model.";
  return `Google answered ${status}: ${message.slice(0, 300)}`;
}

async function main() {
  const o = parse(process.argv.slice(2));
  const body = request(o);
  if (o["dry-run"]) return console.log(JSON.stringify(body, (k, v) => (k === "data" ? `<${v.length} characters>` : v), 2));
  const res = await fetch(URL_, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY || "added-by-the-network" }, body: JSON.stringify(body), signal: AbortSignal.timeout(300_000) });
  const text = await res.text();
  if (!res.ok) throw new Error(explain(res.status, text));
  const picture = pictureIn(JSON.parse(text));
  const bytes = Buffer.from(picture.data, "base64");
  if (kind(bytes) !== MIME[extname(o.out).toLowerCase()]) o.out = o.out.replace(/\.\w+$/, kind(bytes) === "image/png" ? ".png" : ".jpg"); // the name says what the file is
  writeFileSync(o.out, bytes);
  const made = { generated: true, by: o.model, on: new Date().toISOString().slice(0, 10), prompt: o.prompt, from: o.ref.map((f) => basename(f)), ratio: o.ratio, size: o.size };
  writeFileSync(`${o.out}.json`, `${JSON.stringify(made, null, 2)}\n`);
  console.log(`${o.out} (${picture.mime_type ?? "image"}), and ${o.out}.json`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  // Node's fetch takes the proxy of a cloud session only when it is told to at the start.
  if (process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY) process.exit(spawnSync(process.execPath, process.argv.slice(1), { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1" } }).status ?? 1);
  main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
}
