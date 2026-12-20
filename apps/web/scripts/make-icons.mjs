// Generates the app icons (PLT-012 item 4, #1290) from the traced Choppa logo SVG.
//
// Run from the repository root:   pnpm --filter @tournaments/web make:icons
//
// Input:  apps/web/src/assets/brand/choppa-logo.svg (transparent; the owner's source JPG sits next to it)
// Output: apps/web/public/favicon.svg, favicon.ico (16/32/48), apple-touch-icon.png (180),
//         icon-192x192.png, icon-512x512.png and icon-maskable-512x512.png, overwritten on every run.
//         Every icon keeps the source's black tile, as the owner asked.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, '..');
const source = resolve(webRoot, 'src/assets/brand/choppa-logo.svg');
const publicDir = resolve(webRoot, 'public');

const TILE = '#000000';
const logoSvg = readFileSync(source, 'utf8');
const viewBox = /viewBox="([^"]+)"/.exec(logoSvg)?.[1]?.split(/\s+/).map(Number);
const shapes = [...logoSvg.matchAll(/<path\b[^>]*\/>/g)].map((m) => m[0]).join('');
if (!viewBox || viewBox.length !== 4 || !shapes) throw new Error('choppa-logo.svg: viewBox or paths not found');
const [vx, vy, vw, vh] = viewBox;

/**
 * The logo on a square black tile of 1024 units, its wider side filling `fill` of the tile, centred.
 * The maskable icon uses a smaller `fill` so the whole logo stays inside the central 80% circle.
 */
function tileSvg(fill) {
  const scale = (1024 * fill) / Math.max(vw, vh);
  const tx = 512 - (vx + vw / 2) * scale;
  const ty = 512 - (vy + vh / 2) * scale;
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">' +
    `<rect width="1024" height="1024" fill="${TILE}"/>` +
    `<g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale.toFixed(4)})">${shapes}</g></svg>\n`
  );
}

async function png(svg, size) {
  return sharp(Buffer.from(svg), { density: 72 * (size / 1024) * 4 })
    .resize(size, size)
    .flatten({ background: TILE })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** A .ico holding PNG images (supported by every current browser), largest last. */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

const full = tileSvg(0.86);
// Maskable: the logo's diagonal fits the safe circle (80% of the tile), so its wider side is ~60%.
const maskable = tileSvg(0.6);
const touch = tileSvg(0.78);

const outputs = [
  ['favicon.svg', Buffer.from(full)],
  ['favicon.ico', ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(full, size) }))))],
  ['apple-touch-icon.png', await png(touch, 180)],
  ['icon-192x192.png', await png(full, 192)],
  ['icon-512x512.png', await png(full, 512)],
  ['icon-maskable-512x512.png', await png(maskable, 512)],
];

for (const [name, buffer] of outputs) {
  writeFileSync(resolve(publicDir, name), buffer);
  console.log(`wrote public/${name} (${buffer.length} bytes)`);
}
