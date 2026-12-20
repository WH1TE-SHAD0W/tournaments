import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { BRAND_LOGO_PATHS, BRAND_LOGO_VIEWBOX } from './brand-logo.js';

/**
 * Shared PDF parts of the division exports (ADM-007 item 2, ADM-008), composed from the v0 prototype's own parts
 * (ADR 0012, 0015): its font (Geist), the light theme's colours for print and the Choppa brand (logo and wordmark, PLT-012 item 4).
 *
 * I18N-004: the font is Geist (SIL Open Font License 1.1, `assets/fonts/OFL.txt`), self-hosted in
 * `apps/server/assets/fonts/` and embedded (subset) in every PDF; it covers á ä č ď é í ĺ ľ ň ó ô ŕ š ť ú ý ž and
 * their capitals. `scripts/copy-fonts.mjs` copies the files to `dist/assets/fonts/` for the production image.
 */

/** The v0 light theme (`design/v0/.../app/globals.css`, `.light-mode`) with its orange accent. */
export const COLORS = {
  foreground: '#15151D',
  muted: '#656575',
  border: '#D8D8E0',
  surface2: '#EBEBEF',
  primary: '#FF6A13',
} as const;

export const FONT = { regular: 'Geist', bold: 'Geist-Bold' } as const;

const here = dirname(fileURLToPath(import.meta.url));
const fontCache = new Map<string, Buffer>();

/** Candidate folders: `dist/assets/fonts` (production copy), then `apps/server/assets/fonts` (dev, tests). */
export function fontFile(name: string): Buffer {
  const cached = fontCache.get(name);
  if (cached) return cached;
  const file = [join(here, '..', '..', 'assets', 'fonts', name), join(here, '..', '..', '..', 'assets', 'fonts', name)]
    .find((candidate) => existsSync(candidate));
  if (!file) throw new Error(`PDF font not found: assets/fonts/${name}`);
  const data = readFileSync(file);
  fontCache.set(name, data);
  return data;
}

/** An A4 portrait document with the embedded fonts registered; `finish()` ends it and gives its bytes. */
export function createA4(title: string): { doc: PDFKit.PDFDocument; finish: () => Promise<Uint8Array<ArrayBuffer>> } {
  const doc = new PDFDocument({ size: 'A4', layout: 'portrait', margin: 56, info: { Title: title, Producer: 'Choppa', Creator: 'Choppa' }, lang: 'sk-SK', autoFirstPage: false });
  doc.registerFont(FONT.regular, fontFile('Geist-Regular.ttf'));
  doc.registerFont(FONT.bold, fontFile('Geist-Bold.ttf'));
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const ended = new Promise<void>((resolve, reject) => {
    doc.on('end', () => resolve());
    doc.on('error', reject);
  });
  return {
    doc,
    finish: async () => {
      doc.end();
      await ended;
      return new Uint8Array(Buffer.concat(chunks));
    },
  };
}

/**
 * The brand as the web header shows it (`.brand`, `.brand-mark`, `.brand-period`): the Choppa logo in the mark's
 * 25 px box, then the word and an orange period. `size` is the word's font size; the mark scales with it (25 px mark
 * for a 19 px word in v0).
 */
export function drawBrand(doc: PDFKit.PDFDocument, word: string, x: number, y: number, size: number): void {
  const k = size / 19;
  const [vx, vy, vw, vh] = BRAND_LOGO_VIEWBOX;
  const scale = (25 * k) / Math.max(vw, vh);
  doc.save();
  // The logo is wider than tall: fit its width to the box and centre it vertically.
  doc.translate(x, y + (25 * k - vh * scale) / 2).scale(scale).translate(-vx, -vy);
  for (const path of BRAND_LOGO_PATHS) doc.path(path.d).fill(path.fill);
  doc.restore();
  const textX = x + 35 * k;
  const textY = y + (25 * k - size) / 2;
  // No negative letter spacing (v0 has -.06em): a reader would then extract the word in pieces.
  doc.font(FONT.bold).fontSize(size).fillColor(COLORS.foreground).text(word, textX, textY, { lineBreak: false });
  const wordWidth = doc.widthOfString(word);
  doc.fillColor(COLORS.primary).text('.', textX + wordWidth, textY, { lineBreak: false });
  doc.fillColor(COLORS.foreground);
}

/** The brand's width at `size`, for centring it (the mark, the gap, the word and the period). */
export function brandWidth(doc: PDFKit.PDFDocument, word: string, size: number): number {
  doc.font(FONT.bold).fontSize(size);
  return (35 * size) / 19 + doc.widthOfString(word) + doc.widthOfString('.');
}

/** I18N-003 item 1: the tournament's date (`YYYY-MM-DD`) as Slovak `29. 12. 2026`; anything else as stored. */
export function formatSlovakDate(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(parsed);
}

/** Fills `{{name}}` placeholders of a label (i18next's syntax, so the same files stay readable). */
export function fill(label: string, values: Record<string, string | number>): string {
  return label.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) => String(values[key] ?? ''));
}
