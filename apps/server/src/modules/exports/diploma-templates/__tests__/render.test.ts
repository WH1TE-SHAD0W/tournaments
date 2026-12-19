import { inflateSync } from 'node:zlib';
import { PDFArray, PDFDocument, PDFName, PDFRawStream, PDFDict } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { describe, expect, it } from 'vitest';
import { fontFile } from '../../pdf.js';
import { pdfPages, rawPdf, SLOVAK_DIACRITICS } from '../../__tests__/pdf-text.js';
import {
  A4_PT,
  DIPLOMA_NAME_FONT_FILE,
  SWASH_INSET,
  createDiplomaDocument,
  placeName,
  renderDiplomaPage,
  type DiplomaNameStyle,
} from '../render.js';
import { jpegBackground, pdfBackground, pngBackground } from './backgrounds.js';

const PT_PER_MM = 72 / 25.4;
const STYLE: DiplomaNameStyle = { slot: { x: 30, y: 135, width: 150, height: 25 }, color: '#7a1f1f', fontSize: 40 };
/** Synthetic names (docs/05-slovak.md); the last one is far longer than any slot. */
const NAMES = ['Žofia Kováčová', 'Ľubica Ťažká', 'Ján Mrkvička-Šťastný Ďurčo Ňaňo Ŕázny Ĺžička Ôsmy Äpfel Kráľovič Horváthová'];

function slotPt(style: DiplomaNameStyle) {
  return {
    left: style.slot.x * PT_PER_MM,
    right: (style.slot.x + style.slot.width) * PT_PER_MM,
    top: A4_PT.height - style.slot.y * PT_PER_MM,
    bottom: A4_PT.height - (style.slot.y + style.slot.height) * PT_PER_MM,
  };
}

async function printed(background: { contentType: 'image/png' | 'image/jpeg' | 'application/pdf'; bytes: Uint8Array }, names = NAMES.slice(0, 1)) {
  const { doc, font } = await createDiplomaDocument('Diplomy — Muži 18–35');
  const placements = [];
  for (const name of names) placements.push(await renderDiplomaPage(doc, background, STYLE, name, font));
  return { bytes: await doc.save(), placements, font };
}

describe('ADM-016: printing a name on an uploaded diploma', () => {
  it('ADM-016 AC1: one A4 portrait page per name, the diploma behind it, the full name once on its page', async () => {
    const { bytes } = await printed({ contentType: 'application/pdf', bytes: await pdfBackground() }, NAMES);
    const pages = await pdfPages(bytes.buffer as ArrayBuffer);
    expect(pages).toHaveLength(NAMES.length);
    pages.forEach((page, i) => {
      expect(page.width).toBeCloseTo(A4_PT.width, 1);
      expect(page.height).toBeCloseTo(A4_PT.height, 1);
      expect(page.text.trim()).toBe(NAMES[i]);
    });
  });

  it('ADM-016 AC2: the name starts at the stored size when it fits, centred in the slot both ways', async () => {
    const { font } = await createDiplomaDocument('t');
    const placement = placeName(font, NAMES[1]!, { ...STYLE, fontSize: 24 });
    expect(placement.size).toBe(24);
    const box = slotPt(STYLE);
    expect(placement.x - box.left).toBeCloseTo(box.right - (placement.x + placement.width), 6);
    const textBottom = placement.baseline - (placement.height - font.heightAtSize(24, { descender: false }));
    expect(textBottom - box.bottom).toBeCloseTo(box.top - (textBottom + placement.height), 6);
  });

  it('ADM-016 AC2: a long name shrinks until it fits the slot width and height; it is never cut or wrapped', async () => {
    const { font } = await createDiplomaDocument('t');
    const box = slotPt(STYLE);
    for (const name of NAMES) {
      const p = placeName(font, name, STYLE);
      expect(p.size).toBeLessThanOrEqual(STYLE.fontSize);
      expect(p.x).toBeGreaterThanOrEqual(box.left - 1e-6);
      expect(p.x + p.width).toBeLessThanOrEqual(box.right + 1e-6);
      expect(p.height).toBeLessThanOrEqual(box.top - box.bottom + 1e-6);
      // The largest size that fits: a quarter point more would not.
      const next = p.size + 0.25;
      if (p.size < STYLE.fontSize) {
        const fitWidth = box.right - box.left - 2 * STYLE.slot.width * SWASH_INSET * PT_PER_MM;
        expect(font.widthOfTextAtSize(name, next) > fitWidth || font.heightAtSize(next) > box.top - box.bottom).toBe(true);
      }
    }
    const longest = placeName(font, NAMES[2]!, STYLE);
    expect(longest.size).toBeLessThan(STYLE.fontSize);
    // A flat, low slot: the height limits the size.
    const low = placeName(font, NAMES[0]!, { ...STYLE, slot: { ...STYLE.slot, height: 6 } });
    expect(low.height).toBeLessThanOrEqual(6 * PT_PER_MM + 1e-6);
    // Still one line of text on the page with the whole name.
    const { bytes } = await printed({ contentType: 'application/pdf', bytes: await pdfBackground() }, [NAMES[2]!]);
    expect((await pdfPages(bytes.buffer as ArrayBuffer))[0]!.text.trim()).toBe(NAMES[2]);
  });

  it('ADM-016 AC2: a capital-heavy name keeps a side inset so script swashes stay inside the slot', async () => {
    const { font } = await createDiplomaDocument('t');
    const box = slotPt(STYLE);
    const inset = STYLE.slot.width * SWASH_INSET * PT_PER_MM;
    const capitals = 'ŽOFIA ĽUBICA ŤAŽKÁ-ŠŤASTNÁ ĎURČOVÁ';
    const p = placeName(font, capitals, STYLE);
    expect(p.size).toBeLessThan(STYLE.fontSize);
    expect(p.x).toBeGreaterThanOrEqual(box.left + inset - 1e-6);
    expect(p.x + p.width).toBeLessThanOrEqual(box.right - inset + 1e-6);
  });

  it('ADM-016 AC2, I18N-004 AC1: the bundled script font has every Slovak letter, small and capital', async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const font = await doc.embedFont(fontFile(DIPLOMA_NAME_FONT_FILE));
    const letters = SLOVAK_DIACRITICS + SLOVAK_DIACRITICS.toLocaleUpperCase('sk');
    const set = new Set(font.getCharacterSet());
    const missing = [...letters].filter((ch) => !set.has(ch.codePointAt(0)!));
    expect(missing).toEqual([]);
    const name = `${SLOVAK_DIACRITICS} ${SLOVAK_DIACRITICS.toLocaleUpperCase('sk')}`;
    const { bytes } = await printed({ contentType: 'application/pdf', bytes: await pdfBackground() }, [name]);
    expect((await pdfPages(bytes.buffer as ArrayBuffer))[0]!.text.trim()).toBe(name);
  });

  it('ADM-016 AC2: the name is drawn in the stored colour', async () => {
    const { bytes } = await printed({ contentType: 'application/pdf', bytes: await pdfBackground() });
    const doc = await PDFDocument.load(bytes);
    const contents = doc.getPages()[0]!.node.Contents()!;
    const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => (doc.context.lookup(ref) as PDFRawStream)) : [contents as PDFRawStream];
    const text = streams
      .map((stream) => {
        const raw = Buffer.from(stream.getContents());
        return (stream.dict.get(PDFName.of('Filter')) ? inflateSync(raw) : raw).toString('latin1');
      })
      .join('\n');
    // #7a1f1f = 122/255, 31/255, 31/255, set as the fill colour inside the text object.
    const textObject = text.slice(text.lastIndexOf('BT'));
    expect(textObject).toContain('0.47843137254901963 0.12156862745098039 0.12156862745098039 rg');
    expect(textObject).toMatch(/Tj/);
  });

  it('ADM-016 AC3: the font is embedded as a subset', async () => {
    const { bytes } = await printed({ contentType: 'application/pdf', bytes: await pdfBackground() });
    const doc = await PDFDocument.load(bytes);
    const fonts = doc.getPages()[0]!.node.Resources()!.lookup(PDFName.of('Font'), PDFDict);
    const names = fonts.keys().map((key) => String(fonts.lookup(key, PDFDict).get(PDFName.of('BaseFont'))));
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^\/GreatVibes/);
    // Embedded (the file is in the PDF), yet only the letters used: far smaller than the 450 kB font file.
    expect(bytes.byteLength).toBeGreaterThan(2_000);
    expect(bytes.byteLength).toBeLessThan(fontFile(DIPLOMA_NAME_FONT_FILE).byteLength / 10);
  });

  it('ADM-016 AC3: a PDF background stays vector (a form XObject, no image)', async () => {
    const { bytes } = await printed({ contentType: 'application/pdf', bytes: await pdfBackground(3) });
    const doc = await PDFDocument.load(bytes);
    const xobjects = doc.getPages()[0]!.node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
    const subtypes = xobjects.keys().map((key) => String((xobjects.lookup(key) as PDFRawStream).dict.get(PDFName.of('Subtype'))));
    expect(subtypes).toEqual(['/Form']);
    expect(rawPdf(bytes.buffer as ArrayBuffer)).not.toContain('/Subtype /Image');
  });

  it('ADM-016 AC3: an image background keeps its resolution (PNG and JPEG)', async () => {
    for (const [contentType, bytes, width, height] of [
      ['image/png', pngBackground(1240), 1240, 1754],
      ['image/jpeg', jpegBackground(), 620, 877],
    ] as const) {
      const out = await printed({ contentType, bytes });
      const doc = await PDFDocument.load(out.bytes);
      const xobjects = doc.getPages()[0]!.node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
      const images = xobjects.keys().map((key) => (xobjects.lookup(key) as PDFRawStream).dict);
      expect(images).toHaveLength(1);
      expect(String(images[0]!.get(PDFName.of('Subtype')))).toBe('/Image');
      expect(Number(String(images[0]!.get(PDFName.of('Width'))))).toBe(width);
      expect(Number(String(images[0]!.get(PDFName.of('Height'))))).toBe(height);
      expect((await pdfPages(out.bytes.buffer as ArrayBuffer))[0]!.text.trim()).toBe(NAMES[0]);
    }
  });
});
