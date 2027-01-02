// PLT-012 items 1 and 12 (#1749): Archivo is served by the app itself, both of its files are wired and together hold every
// Slovak letter, and the theme has the type scale of design/designer-v2/STYLE.md §5 and the projector sizes of DSH-007.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = resolve(import.meta.dirname, '..');
const read = (path: string) => readFileSync(resolve(src, path), 'utf8');
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const theme = read('styles/theme.css');
const font = withoutComments(read('assets/fonts/archivo/archivo.css'));

const faces = [...font.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => ({
  body: body!,
  file: body!.match(/url\('([^']+)'\)/)![1]!,
  ranges: [...body!.matchAll(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?/g)].map(([, from, to]) => [parseInt(from!, 16), parseInt(to ?? from!, 16)] as const),
}));

describe('PLT-012 AC12: Archivo, self-hosted (#1749)', () => {
  it('PLT-012 AC12: the app\'s text is set in Archivo', () => {
    expect(read('index.css')).toContain("@import './assets/fonts/archivo/archivo.css';");
    expect(theme).toMatch(/--font-sans: 'Archivo', /);
    expect(theme).toMatch(/body \{ @apply [^}]*\bfont-sans\b/);
  });

  it('PLT-012 AC12: both files are wired, as one variable font', () => {
    expect(faces.map((face) => face.file).sort()).toEqual(['./archivo-ext.woff2', './archivo-latin.woff2']);
    for (const { body, file } of faces) {
      expect(readFileSync(resolve(src, 'assets/fonts/archivo', file)).subarray(0, 4).toString('latin1')).toBe('wOF2');
      expect(body).toContain("font-family: 'Archivo'");
      expect(body).toContain('font-weight: 100 900');
      expect(body).toContain('font-stretch: 62% 125%');
      expect(body).toContain('font-display: swap');
    }
    expect(existsSync(resolve(src, 'assets/fonts/archivo/OFL.txt'))).toBe(true);
  });

  it('PLT-012 AC12, I18N-004: every Slovak letter is in the range of exactly one file', () => {
    const letters = 'áäčďéíĺľňóôŕšťúýž';
    for (const letter of letters + letters.toUpperCase() + 'aZ09€') {
      const code = letter.codePointAt(0)!;
      const files = faces.filter(({ ranges }) => ranges.some(([from, to]) => code >= from && code <= to));
      expect(files.map((face) => face.file), letter).toHaveLength(1);
    }
  });

  it('PLT-012 AC12: no stylesheet and no page asks a third party for a font', () => {
    const sheets = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.css'));
    expect(sheets.length).toBeGreaterThan(10);
    for (const name of sheets) {
      const css = withoutComments(read(name));
      for (const [address] of css.matchAll(/(?:https?:)?\/\/[^\s'")]+/g)) expect.fail(`${name} asks for ${address}`);
      for (const [, file] of css.matchAll(/url\(['"]?([^'")]+\.(?:woff2?|ttf|otf))['"]?\)/g)) expect(existsSync(join(src, dirname(name), file!)), `${name}: ${file}`).toBe(true);
    }
    expect(read('../index.html')).not.toMatch(/fonts\.(?:googleapis|gstatic)\.com|rel="(?:stylesheet|preconnect)"/);
  });
});

/** The declarations of one `type-…` class of the theme. */
const step = (name: string) => {
  const body = theme.match(new RegExp(`@utility ${name} \\{([^}]*)\\}`))?.[1];
  expect(body, name).toBeDefined();
  return Object.fromEntries(body!.split(';').filter((line) => line.trim()).map((line) => line.split(/:(.*)/s).map((part) => part.trim()).slice(0, 2)));
};

describe('PLT-012: the type scale (#1749)', () => {
  it.each([
    ['type-h1', 'var(--type-h1-size)', '800', '80%', '1'],
    ['type-h1-long', 'var(--type-h1-size)', '800', '66%', '1'],
    ['type-h2', '1.5rem', '800', '80%', '1.1'],
    ['type-text', '1.0625rem', '500', '100%', '1.35'],
    ['type-under-table', '1rem', '500', '82%', '1.25'],
    ['type-smallest', '.9375rem', '500', '100%', '1.35'],
    ['type-name', '1.0625rem', '600', '82%', '1.08'],
    ['type-number', '3rem', '800', '88%', '.86'],
    ['type-list-number', '1.9rem', '800', '88%', '.86'],
  ])('PLT-012 AC12: %s is STYLE.md\'s step', (name, size, weight, width, line) => {
    expect(step(name)).toMatchObject({ 'font-size': size, 'font-weight': weight, 'font-stretch': width, 'line-height': line });
  });

  it('PLT-012 AC12: the large heading grows from 900 px, and numbers keep their places', () => {
    expect(theme).toContain('--type-h1-size: clamp(2rem, 9.6vw, 2.7rem);');
    expect(theme).toMatch(/@media \(min-width: 900px\) \{\s*:root \{ --type-h1-size: clamp\(2\.6rem, 4\.6vw, 4rem\); \}/);
    for (const name of ['type-number', 'type-list-number', 'type-tv-points', 'type-tv-sets', 'type-tv-table']) expect(step(name)['font-variant-numeric'], name).toBe('tabular-nums');
  });

  it('PLT-012 AC1, AC12, DSH-007 AC18: the projector mode\'s steps have at least the sizes read from 15 m', () => {
    const least = { points: 110, sets: 90, table: 120, name: 56, 'name-least': 44, free: 56, line: 28 };
    for (const [name, px] of Object.entries(least)) {
      expect(Number(theme.match(new RegExp(`--type-tv-${name}: (\\d+);`))?.[1]), name).toBeGreaterThanOrEqual(px);
      if (name !== 'name-least') expect(step(`type-tv-${name}`)['font-size']).toBe(`calc(var(--type-tv-${name}) * var(--tv-px))`);
    }
    expect(Number(step('type-tv-line')['font-weight'])).toBeGreaterThanOrEqual(700);
  });
});
