import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Parses a PDF (it must open) and gives each page's text and size, as a reader would extract it. */
export async function pdfPages(bytes: ArrayBuffer): Promise<Array<{ text: string; width: number; height: number; fonts: string[] }>> {
  const task = getDocument({ data: new Uint8Array(bytes.slice(0)), useSystemFonts: false, disableFontFace: true });
  const pdf = await task.promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const [, , width, height] = page.view as [number, number, number, number];
    const content = await page.getTextContent();
    const items = content.items.filter((i): i is typeof i & { str: string; fontName: string } => 'str' in i);
    const fonts = [...new Set(items.map((i) => content.styles[i.fontName]?.fontFamily ?? i.fontName))];
    pages.push({ text: items.map((i) => i.str).join(' ').replace(/\s+/g, ' '), width, height, fonts });
  }
  await task.destroy();
  return pages;
}

/** The raw PDF bytes as Latin-1 text, to look for embedded font names. */
export const rawPdf = (bytes: ArrayBuffer) => Buffer.from(bytes).toString('latin1');

/** I18N-004: every Slovak diacritic, small and capital. */
export const SLOVAK_DIACRITICS = 'áäčďéíĺľňóôŕšťúýž';
