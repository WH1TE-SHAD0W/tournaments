// PLT-012 (#1713): the text colours of styles/theme.css reach 4.5:1 on every surface they lie on (web rule 4), and the
// dark theme's text colours are still the plain accent and state colours.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(import.meta.dirname, 'theme.css'), 'utf8');

/** The variables of every rule for `selector`, in the file's order. */
function variables(selector: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [, head, body] of css.matchAll(/^([.:][^{]+)\{([^}]*)\}/gm)) {
    if (!head!.split(',').some((part) => part.trim() === selector)) continue;
    for (const [, name, value] of body!.matchAll(/(--[\w-]+):\s*([^;]+);/g)) found[name!] = value!.trim();
  }
  return found;
}
const light = variables('.light');
const dark = variables('.dark');

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => {
  expect(hex).toMatch(/^#[0-9A-F]{6}$/i);
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
};
const luminance = (colour: Rgb) => {
  const [r, g, b] = colour.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
};
/** `colour` at `share` over `under`: the tinted boxes of the referee and control-room screens. */
const tint = (colour: Rgb, share: number, under: Rgb) => colour.map((v, i) => v * share + under[i]! * (1 - share)) as Rgb;

const SURFACES = ['--background', '--surface', '--surface-2'];
const TEXT = { '--accent-text': '--primary', '--success-text': '--success', '--warning-text': '--warning', '--danger-text': '--danger', '--confirm-text': '--success' };

describe('PLT-012: text colours of the light theme (#1713)', () => {
  it.each(Object.entries(TEXT))('PLT-012: %s reaches 4.5:1 on every light surface, plain or tinted with its own colour', (name, tone) => {
    for (const surface of SURFACES) {
      const under = rgb(light[surface]!);
      expect(contrast(rgb(light[name]!), under), surface).toBeGreaterThanOrEqual(4.5);
      if (surface !== '--surface-2') expect(contrast(rgb(light[name]!), tint(rgb(light[tone]!), 0.1, under)), `${surface}, tinted`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('PLT-012: muted text reaches 4.5:1 on every light surface', () => {
    for (const surface of SURFACES) expect(contrast(rgb(light['--muted-foreground']!), rgb(light[surface]!)), surface).toBeGreaterThanOrEqual(4.5);
  });

  it('PLT-012: a button\'s text reaches 4.5:1 on the accent and on both ends of its gradient, in both themes', () => {
    for (const theme of [light, dark]) {
      const fills = [theme['--primary']!, ...theme['--primary-gradient']!.match(/#[0-9A-F]{6}/gi)!];
      expect(fills).toHaveLength(3);
      for (const fill of fills) expect(contrast(rgb(theme['--primary-foreground']!), rgb(fill)), fill).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('PLT-012: the dark theme keeps its text colours', () => {
    expect(dark).toMatchObject({
      '--accent-text': 'var(--primary)',
      '--success-text': 'var(--success)',
      '--warning-text': 'var(--warning)',
      '--danger-text': 'var(--danger)',
      '--confirm-text': 'oklch(69.6% 0.17 162.48)',
      '--primary-foreground': '#0B0B10',
    });
  });
});
