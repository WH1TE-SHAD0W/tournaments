import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import common from '../locales/sk/common.json';

const webRoot = resolve(__dirname, '../..');
const publicDir = resolve(webRoot, 'public');
const globalsCss = resolve(
  webRoot,
  '../../design/v0/table-tennis-tournament-prototype/app/globals.css',
);

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}
interface Manifest {
  name: string;
  short_name: string;
  description: string;
  lang: string;
  start_url: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: ManifestIcon[];
}

const manifest = JSON.parse(
  readFileSync(resolve(publicDir, 'manifest.webmanifest'), 'utf8'),
) as Manifest;
const indexHtml = readFileSync(resolve(webRoot, 'index.html'), 'utf8');
const globals = readFileSync(globalsCss, 'utf8');

/** The `<link>` tags of index.html that point at icons. */
function indexIconLinks(html: string) {
  return [...html.matchAll(/<link\b[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => /rel="(icon|apple-touch-icon)"/.test(tag))
    .map((tag) => ({
      rel: /rel="([^"]+)"/.exec(tag)![1]!,
      href: /href="([^"]+)"/.exec(tag)![1]!,
      sizes: /sizes="([^"]+)"/.exec(tag)?.[1],
    }));
}

/**
 * Problems with one icon reference: a missing file, or a file that is not a PNG of the declared
 * size. Returns an empty list when the icon is fine. Used by the tests below and by the error case.
 */
async function iconProblems(src: string, declaredSize: string | undefined, dir = publicDir) {
  const file = resolve(dir, src.replace(/^\//, ''));
  if (!existsSync(file)) return [`${src}: file is missing`];
  const meta = await sharp(file).metadata();
  const problems: string[] = [];
  if (meta.format !== 'png') problems.push(`${src}: not a PNG (${meta.format ?? 'unknown'})`);
  if (declaredSize && `${meta.width}x${meta.height}` !== declaredSize) {
    problems.push(`${src}: ${meta.width}x${meta.height}, declared ${declaredSize}`);
  }
  return problems;
}

describe('PLT-012 AC4: web manifest icons are generated from the Choppa logo', () => {
  it('PLT-012 AC4: name, description and language match the owner-approved Slovak copy', () => {
    expect(manifest.name).toBe('Choppa');
    expect(manifest.short_name).toBe('Choppa');
    expect(manifest.name).toBe(common.app.title);
    expect(manifest.description).toBe(common.app.description);
    expect(manifest.lang).toBe('sk');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
  });

  it('PLT-012 AC4: theme and background colour are the theme dark --background', () => {
    const dark = /--background:\s*(#[0-9A-Fa-f]{6})/.exec(globals)?.[1];
    expect(dark).toBeDefined();
    expect(manifest.theme_color.toLowerCase()).toBe(dark!.toLowerCase());
    expect(manifest.background_color.toLowerCase()).toBe(dark!.toLowerCase());
  });

  it('PLT-012 AC4: lists 192 and 512 "any" icons and a 512 "maskable" icon, all PNG', () => {
    const shape = manifest.icons.map((i) => `${i.src} ${i.sizes} ${i.type} ${i.purpose ?? ''}`.trim());
    expect(shape).toEqual([
      '/icon-192x192.png 192x192 image/png any',
      '/icon-512x512.png 512x512 image/png any',
      '/icon-maskable-512x512.png 512x512 image/png maskable',
    ]);
  });

  it('PLT-012 AC4: every manifest icon resolves to a PNG of its declared size', async () => {
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) {
      expect(await iconProblems(icon.src, icon.sizes)).toEqual([]);
    }
  });

  it('PLT-012 AC4: every manifest icon keeps the black tile of the source (opaque, black corners)', async () => {
    for (const icon of manifest.icons) {
      const file = resolve(publicDir, icon.src.slice(1));
      expect((await sharp(file).metadata()).hasAlpha, icon.src).toBe(false);
      const { data } = await sharp(file).extract({ left: 0, top: 0, width: 4, height: 4 }).raw().toBuffer({ resolveWithObject: true });
      expect(Math.max(...data), icon.src).toBeLessThan(8);
    }
  });
});

describe('PLT-012 AC4: the maskable icon keeps the logo inside the central 80%', () => {
  it('PLT-012 AC4: the logo sits within the 10% margin on every side of the black tile', async () => {
    const dark = '#000000';
    const { data, info } = await sharp(resolve(publicDir, 'icon-maskable-512x512.png'))
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const bg = [0, 1, 2].map((c) => parseInt(dark.slice(1 + c * 2, 3 + c * 2), 16));
    let minX = info.width;
    let minY = info.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        const i = (y * info.width + x) * info.channels;
        const differs =
          Math.abs(data[i]! - bg[0]!) + Math.abs(data[i + 1]! - bg[1]!) + Math.abs(data[i + 2]! - bg[2]!) > 40;
        if (!differs) continue;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
    expect(maxX).toBeGreaterThan(minX);
    const margin = info.width * 0.1;
    expect(minX).toBeGreaterThanOrEqual(margin);
    expect(minY).toBeGreaterThanOrEqual(margin);
    expect(maxX).toBeLessThanOrEqual(info.width - margin);
    expect(maxY).toBeLessThanOrEqual(info.height - margin);
  });
});

describe('PLT-012 AC4: index.html icon links', () => {
  it('PLT-012 AC4: name, theme colours and manifest link are kept', () => {
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(indexHtml).toContain('content="#F4F4F6"');
    expect(indexHtml).toContain('content="#0B0B10"');
  });

  it('PLT-012 AC4: favicon.ico (16/32/48), favicon.svg and a 180x180 apple-touch-icon are linked and exist', async () => {
    const links = indexIconLinks(indexHtml);
    const tab = links.filter((l) => l.rel === 'icon');
    expect(tab.map((l) => l.href).sort()).toEqual(['/favicon.ico', '/favicon.svg']);
    const apple = links.filter((l) => l.rel === 'apple-touch-icon');
    expect(apple.map((l) => l.href)).toEqual(['/apple-touch-icon.png']);
    expect(await iconProblems('/apple-touch-icon.png', '180x180')).toEqual([]);
    for (const link of tab) expect(existsSync(resolve(publicDir, link.href.slice(1))), link.href).toBe(true);
  });

  it('PLT-012 AC4: favicon.ico holds 16, 32 and 48 px PNG images', () => {
    const ico = readFileSync(resolve(publicDir, 'favicon.ico'));
    expect(ico.readUInt16LE(2)).toBe(1);
    const count = ico.readUInt16LE(4);
    const sizes = Array.from({ length: count }, (_, i) => ico.readUInt8(6 + i * 16));
    expect(sizes).toEqual([16, 32, 48]);
    for (let i = 0; i < count; i++) {
      const offset = ico.readUInt32LE(6 + i * 16 + 12);
      expect(ico.subarray(offset + 1, offset + 4).toString('latin1')).toBe('PNG');
    }
  });

  it('PLT-012 AC4: favicon.svg is the logo SVG on a black tile', () => {
    const favicon = readFileSync(resolve(publicDir, 'favicon.svg'), 'utf8');
    const logo = readFileSync(resolve(webRoot, 'src/assets/brand/choppa-logo.svg'), 'utf8');
    expect(favicon).toContain('<rect width="1024" height="1024" fill="#000000"/>');
    for (const path of logo.match(/<path\b[^>]*\/>/g) ?? []) expect(favicon).toContain(path);
  });

  it('PLT-012 AC4: index.html no longer references the v0 icon files', () => {
    expect(indexHtml).not.toMatch(/["/]icon\.svg|apple-icon\.png/);
  });
});

describe('PLT-012 AC4: no reference to a removed icon file', () => {
  it('PLT-012 AC4: the manifest lists no v0 icon', () => {
    const text = JSON.stringify(manifest);
    expect(text).not.toMatch(/["/]icon\.svg|apple-icon\.png/);
  });
});

describe('PLT-012 AC4: the icon check fails on a missing or wrong file', () => {
  it('PLT-012 AC4: a missing icon file is reported as a problem', async () => {
    expect(await iconProblems('/no-such-icon-512x512.png', '512x512')).toEqual([
      '/no-such-icon-512x512.png: file is missing',
    ]);
  });

  it('PLT-012 AC4: a PNG whose size differs from the declared size is reported', async () => {
    expect(await iconProblems('/icon-192x192.png', '512x512')).toEqual([
      '/icon-192x192.png: 192x192, declared 512x512',
    ]);
  });
});
