// PLT-012 (#1713): the text colours of styles/theme.css reach 4.5:1 on every surface they lie on (web rule 4), and the
// dark theme's text colours are still the plain accent and state colours. Also the tables of the new design (#1749).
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

const THEMES = Object.entries({ dark, light });

describe('PLT-012: the tables of the new design (#1749)', () => {
  /** [the PLT-012 item, text, what it lies on]: 4.5:1 in both themes. */
  const TEXT_PAIRS: [string, string, string][] = [
    ['AC3, text on a table', '--table-line', '--table'],
    ['AC3, text on the edge of a table', '--table-line', '--table-edge'],
    ['AC3, the number on its sheet', '--sheet-ink', '--sheet'],
    ['AC3, the number of a chosen table', '--sheet-chosen-ink', '--sheet-chosen'],
    ['AC3, text on an ink fill', '--background', '--foreground'],
    ['AC3, text on the ground or in a field', '--foreground', '--background'],
    ['AC3, a table without a connection', '--sheet-ink', '--table-offline'],
    ['AC3, your half without a connection', '--foreground', '--offline-stripe'],
    ['AC7, text on a success fill', '--sheet-ink', '--success'],
    ['AC6, text on orange', '--primary-foreground', '--primary'],
  ];
  /** Shapes, not text (WCAG 1.4.11): 3:1 against what they lie on. */
  const SHAPE_PAIRS: [string, string, string][] = [
    ['AC3, lines on a table', '--table-line', '--table'],
    ['AC6, table green drawn on the ground', '--table-mark', '--background'],
    ['AC6, table green drawn on a panel', '--table-mark', '--surface'],
    ['AC6, table green drawn on a second panel', '--table-mark', '--surface-2'],
  ];

  describe.each(THEMES)('%s theme', (_, theme) => {
    it.each(TEXT_PAIRS)('PLT-012 %s: %s on %s reaches 4.5:1', (_item, text, under) => {
      expect(contrast(rgb(theme[text]!), rgb(theme[under]!))).toBeGreaterThanOrEqual(4.5);
    });
    it.each(SHAPE_PAIRS)('PLT-012 %s: %s on %s reaches 3:1', (_item, shape, under) => {
      expect(contrast(rgb(theme[shape]!), rgb(theme[under]!))).toBeGreaterThanOrEqual(3);
    });

    it('PLT-012 AC7: text with a meaning is --success-text, readable on the ground and not the green of a table', () => {
      const name = theme['--success-text']!.match(/^var\((--[\w-]+)\)$/)?.[1] ?? '--success-text';
      for (const surface of SURFACES) expect(contrast(rgb(theme[name]!), rgb(theme[surface]!)), surface).toBeGreaterThanOrEqual(4.5);
      const greens = [theme['--table'], theme['--table-mark'], theme['--table-offline']];
      expect(greens).not.toContain(theme[name]);
      expect(greens).not.toContain(theme['--success']);
    });

    it('PLT-012 AC3, AC6: the values the owner fixed are the same in both themes', () => {
      expect(theme).toMatchObject({
        '--primary': '#FF6A13',
        '--table': '#0A5F47',
        '--table-edge': '#063C2D',
        '--table-line': '#FFFFFF',
        '--sheet': '#FFFFFF',
        '--sheet-ink': '#0D2019',
        '--sheet-chosen': '#0D2019',
        '--sheet-chosen-ink': '#FFFFFF',
        '--table-offline': '#8FA69A',
        '--card-yellow': '#FFD400',
        '--card-red': '#D3121B',
      });
    });
  });

  it('PLT-012 AC3: both backgrounds stay', () => {
    expect([dark['--background'], light['--background']]).toEqual(['#0B0B10', '#F4F4F6']);
  });

  it('PLT-012 AC1: every new colour has a dark and a light value and a Tailwind name', () => {
    const names = ['table', 'table-edge', 'table-line', 'table-mark', 'table-offline', 'offline-stripe', 'sheet', 'sheet-ink', 'sheet-chosen', 'sheet-chosen-ink', 'sheet-shadow', 'card-yellow', 'card-red'];
    for (const name of names) {
      expect(dark[`--${name}`], name).toBeDefined();
      expect(light[`--${name}`], name).toBeDefined();
      expect(css).toContain(`--color-${name}: var(--${name});`);
    }
  });
});
