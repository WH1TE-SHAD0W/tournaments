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

describe('PLT-012 AC4: web manifest icons are generated from the paddle logo', () => {
  it('PLT-012 AC4: name, description and language match the owner-approved Slovak copy', () => {
    expect(manifest.name).toBe('Rally — Slovenský pohár');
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

  it('PLT-012 AC4: the "any" icons keep a transparent background; the maskable one is opaque', async () => {
    for (const icon of manifest.icons) {
      const meta = await sharp(resolve(publicDir, icon.src.slice(1))).metadata();
      if (icon.purpose === 'maskable') expect(meta.hasAlpha, icon.src).toBe(false);
      else expect(meta.hasAlpha, icon.src).toBe(true);
    }
  });
});

describe('PLT-012 AC4: the maskable icon keeps the paddle inside the central 80%', () => {
  it('PLT-012 AC4: the paddle sits within the 10% margin on every side and the background is the theme colour', async () => {
    const dark = /--background:\s*(#[0-9A-Fa-f]{6})/.exec(globals)![1]!.toLowerCase();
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

  it('PLT-012 AC4: a 32x32 favicon per colour scheme and a 180x180 apple-touch-icon, each resolving to a PNG', async () => {
    const links = indexIconLinks(indexHtml);
    const tab = links.filter((l) => l.rel === 'icon');
    expect(tab.map((l) => l.href).sort()).toEqual(['/icon-dark-32x32.png', '/icon-light-32x32.png']);
    const apple = links.filter((l) => l.rel === 'apple-touch-icon');
    expect(apple.map((l) => l.href)).toEqual(['/apple-touch-icon.png']);
    for (const link of links) {
      expect(await iconProblems(link.href, link.rel === 'icon' ? '32x32' : '180x180')).toEqual([]);
    }
  });

  it('PLT-012 AC4: index.html no longer references the v0 icon files', () => {
    expect(indexHtml).not.toMatch(/icon\.svg|apple-icon\.png/);
  });
});

describe('PLT-012 AC4: no reference to a removed icon file', () => {
  it('PLT-012 AC4: the manifest lists no v0 icon', () => {
    const text = JSON.stringify(manifest);
    expect(text).not.toMatch(/icon\.svg|apple-icon\.png/);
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
