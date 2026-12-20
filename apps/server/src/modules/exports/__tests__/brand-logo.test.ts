import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import PDFDocument from 'pdfkit';
import { describe, expect, it } from 'vitest';
import { BRAND_LOGO_PATHS, BRAND_LOGO_VIEWBOX } from '../brand-logo.js';
import { FONT, drawBrand, fontFile } from '../pdf.js';

const webSvg = readFileSync(resolve(__dirname, '../../../../../web/src/assets/brand/choppa-logo.svg'), 'utf8');

/** One uncompressed page with only the brand on it, as raw PDF text. */
async function brandPdf(): Promise<string> {
  const doc = new PDFDocument({ size: 'A4', compress: false });
  doc.registerFont(FONT.bold, fontFile('Geist-Bold.ttf'));
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const ended = new Promise<void>((done) => doc.on('end', () => done()));
  drawBrand(doc, 'CHOPPA', 56, 48, 16);
  doc.end();
  await ended;
  return Buffer.concat(chunks).toString('latin1');
}

describe('PLT-012 item 4: the PDFs carry the Choppa logo', () => {
  it('PLT-012 AC4: the PDF logo has exactly the shapes and viewBox of the web app\'s choppa-logo.svg', () => {
    expect(webSvg).toContain(`viewBox="${BRAND_LOGO_VIEWBOX.join(' ')}"`);
    const filePaths = [...webSvg.matchAll(/<path fill="([^"]+)" d="([^"]+)"\/>/g)].map((m) => ({ fill: m[1], d: m[2] }));
    expect(filePaths).toEqual(BRAND_LOGO_PATHS.map((p) => ({ fill: p.fill, d: p.d })));
  });

  it('PLT-012 AC4: drawBrand paints the orange paddle and the green bars, no longer the three bars at reduced opacity', async () => {
    const raw = await brandPdf();
    // #FF5100 and #16B57D as PDF fill colours (0–1 per channel).
    expect(raw).toMatch(/1 0\.3176\d* 0 scn/);
    expect(raw).toMatch(/0\.0862\d* 0\.7098\d* 0\.4901\d* scn/);
    expect(raw).not.toMatch(/\/ca 0\.65/);
  });
});
