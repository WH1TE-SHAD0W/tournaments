import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import common from '../locales/sk/common.json';

const webRoot = resolve(__dirname, '../..');
const publicDir = resolve(webRoot, 'public');
const exportDir = resolve(webRoot, '../../design/v0/table-tennis-tournament-prototype/public');

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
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
const globals = readFileSync(
  resolve(exportDir, '../app/globals.css'),
  'utf8',
);

describe('PLT-010 AC2: web manifest and icons from the v0 export', () => {
  it('PLT-010 AC2: name, description and language match the owner-approved Slovak copy', () => {
    expect(manifest.name).toBe('Rally — Slovenský pohár');
    expect(manifest.name).toBe(common.app.title);
    expect(manifest.description).toBe(common.app.description);
    expect(manifest.lang).toBe('sk');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
  });

  it('PLT-010 AC2: theme and background colour are the export dark --background', () => {
    const dark = /--background:\s*(#[0-9A-Fa-f]{6})/.exec(globals)?.[1];
    expect(dark).toBeDefined();
    expect(manifest.theme_color.toLowerCase()).toBe(dark!.toLowerCase());
    expect(manifest.background_color.toLowerCase()).toBe(dark!.toLowerCase());
  });

  it('PLT-010 AC2: every manifest icon is shipped byte for byte from the export', () => {
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) {
      const file = icon.src.replace(/^\//, '');
      expect(existsSync(resolve(publicDir, file)), file).toBe(true);
      expect(
        readFileSync(resolve(publicDir, file)).equals(readFileSync(resolve(exportDir, file))),
        file,
      ).toBe(true);
    }
    for (const file of ['icon-light-32x32.png']) {
      expect(readFileSync(resolve(publicDir, file)).equals(readFileSync(resolve(exportDir, file)))).toBe(true);
    }
  });

  it('PLT-010 AC2: index.html links the manifest, icons and both theme colours', () => {
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(indexHtml).toContain('rel="apple-touch-icon" href="/apple-icon.png"');
    expect(indexHtml).toContain('content="#F4F4F6"');
    expect(indexHtml).toContain('content="#0B0B10"');
  });
});
