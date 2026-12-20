import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont } from 'pdf-lib';
import { fontFile } from '../pdf.js';
import type { DiplomaContentType, DiplomaSlot } from './places.js';

/**
 * ADM-016 items 1 to 3: printing a name on an uploaded diploma. The background is the whole page (a PDF's first page
 * stays vector, an image keeps its resolution); the full name is written once in the bundled script font, centred
 * in the slot, starting at the stored size and shrinking until it fits the slot's width and height: never wrapped
 * or cut. No network and no Gemini (item 4). The preview (ADM-015 item 6) uses the same renderer.
 */

/** ADM-016 item 2: Great Vibes, SIL Open Font License 1.1 (`assets/fonts/GreatVibes-OFL.txt`), with every Slovak letter. */
export const DIPLOMA_NAME_FONT_FILE = 'GreatVibes-Regular.ttf';

/** A4 in PDF points (1 pt = 1/72 inch). */
export const A4_PT = { width: 595.28, height: 841.89 } as const;
const PT_PER_MM = 72 / 25.4;
/**
 * Script capitals swing past their advance width; the name is fitted into the slot less this share on each side so
 * the ink stays inside it.
 */
export const SWASH_INSET = 0.03;
/** The smallest size drawn; unreachable with ADM-017's limits, but never 0. */
const MIN_SIZE_PT = 0.25;

export interface DiplomaBackground {
  contentType: DiplomaContentType;
  bytes: Uint8Array;
}

export interface DiplomaNameStyle {
  slot: DiplomaSlot;
  /** `#rrggbb`. */
  color: string;
  /** The starting size in points. */
  fontSize: number;
}

/** Where and how large the name is drawn, in PDF points from the page's bottom-left corner. */
export interface NamePlacement {
  size: number;
  x: number;
  baseline: number;
  width: number;
  height: number;
}

function hexToRgb(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  return rgb(((value >> 16) & 0xff) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255);
}

/**
 * ADM-016 item 2, pure: the largest size up to the stored one at which the name fits the slot's width (less
 * `SWASH_INSET` on each side) and height (font ascent to descent), centred both ways. Sizes step down by 0.25 pt so the result is stable.
 */
export function placeName(font: PDFFont, name: string, style: DiplomaNameStyle): NamePlacement {
  const inset = style.slot.width * SWASH_INSET * PT_PER_MM;
  const box = {
    left: style.slot.x * PT_PER_MM + inset,
    top: A4_PT.height - style.slot.y * PT_PER_MM,
    width: style.slot.width * PT_PER_MM - 2 * inset,
    height: style.slot.height * PT_PER_MM,
  };
  const measure = (size: number) => ({
    width: font.widthOfTextAtSize(name, size),
    height: font.heightAtSize(size, { descender: true }),
    ascent: font.heightAtSize(size, { descender: false }),
  });
  let size = style.fontSize;
  let m = measure(size);
  if (m.width > box.width || m.height > box.height) {
    // Width and height grow linearly with the size: scale once, then step down for rounding.
    size = Math.floor(size * Math.min(box.width / m.width, box.height / m.height) * 4) / 4;
    m = measure(size);
    while (size > MIN_SIZE_PT && (m.width > box.width || m.height > box.height)) {
      size -= 0.25;
      m = measure(size);
    }
    size = Math.max(size, MIN_SIZE_PT);
    m = measure(size);
  }
  const bottom = box.top - box.height + (box.height - m.height) / 2;
  return {
    size,
    x: box.left + (box.width - m.width) / 2,
    baseline: bottom + (m.height - m.ascent),
    width: m.width,
    height: m.height,
  };
}

/** Embeds the bundled name font (subset: only the letters used end up in the file, ADM-016 item 3). */
export async function embedDiplomaFont(doc: PDFDocument): Promise<PDFFont> {
  doc.registerFontkit(fontkit);
  return doc.embedFont(fontFile(DIPLOMA_NAME_FONT_FILE), { subset: true });
}

/** ADM-016 items 1 to 3: adds one A4 page: the diploma as its background, the name in the slot. */
export async function renderDiplomaPage(
  doc: PDFDocument,
  background: DiplomaBackground,
  style: DiplomaNameStyle,
  name: string,
  font: PDFFont,
): Promise<NamePlacement> {
  const page = doc.addPage([A4_PT.width, A4_PT.height]);
  const full = { x: 0, y: 0, width: A4_PT.width, height: A4_PT.height };
  if (background.contentType === 'application/pdf') {
    const [embedded] = await doc.embedPdf(background.bytes, [0]);
    page.drawPage(embedded!, full);
  } else {
    const image = background.contentType === 'image/png' ? await doc.embedPng(background.bytes) : await doc.embedJpg(background.bytes);
    page.drawImage(image, full);
  }
  const placement = placeName(font, name, style);
  page.drawText(name, { x: placement.x, y: placement.baseline, size: placement.size, font, color: hexToRgb(style.color) });
  return placement;
}

/** Creates the diplomas document with its title; the language is Slovak (I18N-003). */
export async function createDiplomaDocument(title: string): Promise<{ doc: PDFDocument; font: PDFFont }> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setLanguage('sk');
  doc.setProducer('Choppa');
  doc.setCreator('Choppa');
  const font = await embedDiplomaFont(doc);
  return { doc, font };
}

