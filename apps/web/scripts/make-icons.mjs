// Generates the app icons (PLT-012 AC4, #988) from the owner's paddle logo.
//
// Run from the repository root:   pnpm --filter @tournaments/web make:icons
//
// Input:  apps/web/icon-source/paddle.webp (the owner's 960x830 paddle logo, with alpha)
// Colours: the --background values of the v0 theme (design/v0/.../app/globals.css), so the
//          opaque icon backgrounds follow the theme file instead of a copied hex value.
// Output: apps/web/public/*.png, overwritten on every run.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, '..');
const source = resolve(webRoot, 'icon-source/paddle.webp');
const publicDir = resolve(webRoot, 'public');
const globalsCss = resolve(
  webRoot,
  '../../design/v0/table-tennis-tournament-prototype/app/globals.css',
);

// Reads `--background` from the block that starts with `selector {`.
function themeBackground(css, selector) {
  const block = new RegExp(`${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css);
  const hex = block && /--background:\s*(#[0-9A-Fa-f]{6})/.exec(block[1]);
  if (!hex) throw new Error(`--background not found in ${selector}`);
  return hex[1];
}

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, alpha: 1 };
}

const css = readFileSync(globalsCss, 'utf8');
const darkBg = themeBackground(css, ':root');
const lightBg = themeBackground(css, '.light-mode');

// Trim the transparent margin so the paddle's own bounds decide the scale.
const logo = await sharp(source).trim({ threshold: 10 }).png().toBuffer();

// The paddle's black outline and handle, recoloured to the light foreground, for a tab bar
// that is dark. Only near-black pixels change; the red head, the tan wedges and the alpha stay.
async function onDarkTabBar(png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const light = rgb(lightBg);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 0 && Math.max(data[i], data[i + 1], data[i + 2]) < 90) {
      data[i] = light.r;
      data[i + 1] = light.g;
      data[i + 2] = light.b;
    }
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

// A square canvas with the paddle fitted inside `inner` pixels and centred.
// `background` null keeps the canvas transparent.
async function square(size, inner, background, art = logo) {
  const fitted = await sharp(art)
    .resize({ width: inner, height: inner, fit: 'inside' })
    .png()
    .toBuffer();
  const canvas = background
    ? { ...rgb(background), alpha: 1 }
    : { r: 0, g: 0, b: 0, alpha: 0 };
  const out = sharp({ create: { width: size, height: size, channels: 4, background: canvas } })
    .composite([{ input: fitted, gravity: 'centre' }]);
  // Opaque icons drop the alpha channel, so no pixel can be see-through.
  return (background ? out.removeAlpha() : out)
    .png({ compressionLevel: 9 })
    .toBuffer();
}

const outputs = [
  // Browser tab: the artwork as designed for a light tab bar, and a recoloured variant for a dark one.
  ['icon-light-32x32.png', await square(32, 28, null)],
  ['icon-dark-32x32.png', await square(32, 28, null, await onDarkTabBar(logo))],
  // iOS flattens transparency to black, so the home-screen icon gets an opaque dark background.
  ['apple-touch-icon.png', await square(180, 144, darkBg)],
  // PWA "any": transparent with a 10% margin.
  ['icon-192x192.png', await square(192, 173, null)],
  ['icon-512x512.png', await square(512, 461, null)],
  // PWA "maskable": opaque, paddle inside the central 80% safe zone (512 * 0.8 = 409.6).
  ['icon-maskable-512x512.png', await square(512, 408, darkBg)],
];

for (const [name, buffer] of outputs) {
  writeFileSync(resolve(publicDir, name), buffer);
  console.log(`wrote public/${name} (${buffer.length} bytes)`);
}
console.log(`theme backgrounds: dark ${darkBg}, light ${lightBg}`);
