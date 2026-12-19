import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { AppError, ERROR_CODES } from '../../../lib/errors.js';

/** ADM-015 item 2: at most 10 MB per file. */
export const DIPLOMA_MAX_BYTES = 10 * 1024 * 1024;

/** ADM-015 item 2: A4 portrait, 210 × 297 mm. */
export const A4_MM = { width: 210, height: 297 } as const;
const A4_RATIO = A4_MM.height / A4_MM.width;
/** How far height ÷ width may be from A4's (a designer's export rounds to whole pixels or points). */
const A4_RATIO_TOLERANCE = 0.02;
/** A smaller image would print blurred: about 72 dpi on A4. */
const MIN_IMAGE_WIDTH_PX = 595;
/** Refuses decompression bombs before decoding (about 300 dpi A4 is 8.7 million pixels; this allows about 500 dpi). */
const MAX_INPUT_PIXELS = 25_000_000;
/** A PDF's images larger than this are not drawn (pdfjs skips them), so one cannot exhaust memory. */
const PDF_MAX_IMAGE_PIXELS = 25_000_000;
/** The canvas pdfjs may allocate while drawing (the analysis page is about 1131 × 1600 × 4 bytes). */
const PDF_CANVAS_MAX_BYTES = 64_000_000;
/** Loading and drawing a PDF's first page must finish within this time, or the file is refused. */
export const PDF_RENDER_DEADLINE_MS = 15_000;
/** The image sent to the analyser is this tall: enough to read a diploma, small enough to send. */
const ANALYSIS_HEIGHT_PX = 1600;

export type DiplomaContentType = 'image/png' | 'image/jpeg' | 'application/pdf';

/** What is kept and what the analyser gets (ADM-015 items 2 and 3). */
export interface PreparedDiplomaFile {
  contentType: DiplomaContentType;
  /** The bytes to store: images re-encoded without their metadata; a PDF as uploaded. */
  bytes: Uint8Array;
  /** sha256 of `bytes`, lower-case hex (ADM-017 items 1 and 4). */
  sha256: string;
  /** The artwork as a PNG for the analyser: the image, or the PDF's first page. Never anything else. */
  preview: { png: Uint8Array; widthPx: number; heightPx: number };
}

function invalid(field: string | undefined): AppError {
  return new AppError(400, ERROR_CODES.DIPLOMA_FILE_INVALID, field);
}

const startsWith = (bytes: Uint8Array, magic: readonly number[]) =>
  bytes.length >= magic.length && magic.every((b, i) => bytes[i] === b);

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // "%PDF-"

/**
 * ADM-015 item 2: the type by the file's first bytes, never by its name or `Content-Type`. SVG and every other type
 * (GIF, WebP, HEIC, text, ...) are null.
 */
export function sniffDiplomaType(bytes: Uint8Array): DiplomaContentType | null {
  if (startsWith(bytes, PNG_MAGIC)) return 'image/png';
  if (startsWith(bytes, JPEG_MAGIC)) return 'image/jpeg';
  if (startsWith(bytes, PDF_MAGIC)) return 'application/pdf';
  return null;
}

export function isA4Portrait(width: number, height: number): boolean {
  if (!(width > 0 && height > 0)) return false;
  return Math.abs(height / width - A4_RATIO) / A4_RATIO <= A4_RATIO_TOLERANCE;
}

const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function prepareImage(
  bytes: Uint8Array,
  contentType: 'image/png' | 'image/jpeg',
  field: string | undefined,
): Promise<PreparedDiplomaFile> {
  const expected = contentType === 'image/png' ? 'png' : 'jpeg';
  let width: number;
  let height: number;
  try {
    const meta = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
    // The decoder must agree with the first bytes, so a file cannot pass as one type and decode as another.
    if (meta.format !== expected || !meta.width || !meta.height) throw invalid(field);
    // EXIF orientations 5 to 8 swap width and height once applied.
    const swapped = (meta.orientation ?? 1) >= 5;
    width = swapped ? meta.height : meta.width;
    height = swapped ? meta.width : meta.height;
  } catch {
    throw invalid(field);
  }
  if (!isA4Portrait(width, height) || width < MIN_IMAGE_WIDTH_PX) throw invalid(field);
  try {
    // Apply the orientation, then write the pixels again: sharp drops EXIF, XMP and IPTC (GPS, camera, author);
    // only the colour profile is kept so the colours print as designed.
    const base = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS }).autoOrient().keepIccProfile();
    const stored =
      contentType === 'image/png'
        ? await base.png().toBuffer()
        : await base.jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer();
    const preview = await sharp(stored).resize({ height: ANALYSIS_HEIGHT_PX }).flatten({ background: '#ffffff' }).png().toBuffer({ resolveWithObject: true });
    const out = new Uint8Array(stored);
    return {
      contentType,
      bytes: out,
      sha256: sha256Hex(out),
      preview: { png: new Uint8Array(preview.data), widthPx: preview.info.width, heightPx: preview.info.height },
    };
  } catch {
    throw invalid(field);
  }
}

interface CanvasLike {
  toBuffer(mime: 'image/png'): Buffer;
}

async function preparePdf(bytes: Uint8Array, field: string | undefined): Promise<PreparedDiplomaFile> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // pdfjs takes ownership of the buffer it is given; hand it a copy.
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    // A designer's export with minor errors still draws; the limits below bound what a broken or hostile file costs.
    stopAtErrors: false,
    maxImageSize: PDF_MAX_IMAGE_PIXELS,
    canvasMaxAreaInBytes: PDF_CANVAS_MAX_BYTES,
    verbosity: 0,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('PDF_RENDER_DEADLINE')), PDF_RENDER_DEADLINE_MS);
  });
  try {
    return await Promise.race([renderFirstPage(task, bytes, field), deadline]);
  } catch {
    throw invalid(field);
  } finally {
    clearTimeout(timer);
    await task.destroy();
  }
}

type PdfTask = ReturnType<typeof import('pdfjs-dist/legacy/build/pdf.mjs').getDocument>;

async function renderFirstPage(task: PdfTask, bytes: Uint8Array, field: string | undefined): Promise<PreparedDiplomaFile> {
  {
    const doc = await task.promise;
    // ADM-015 item 2: a longer PDF uses its first page.
    const page = await doc.getPage(1);
    const size = page.getViewport({ scale: 1 });
    if (!isA4Portrait(size.width, size.height)) throw invalid(field);
    const viewport = page.getViewport({ scale: ANALYSIS_HEIGHT_PX / size.height });
    const { canvas, context } = (doc.canvasFactory as { create(w: number, h: number): unknown }).create(Math.round(viewport.width), Math.round(viewport.height)) as {
      canvas: CanvasLike;
      context: unknown;
    };
    // A transparent page is drawn on white, as it prints.
    const ctx = context as { fillStyle: string; fillRect(x: number, y: number, w: number, h: number): void };
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, viewport.width, viewport.height);
    await page.render({ canvasContext: context as never, viewport, canvas: canvas as never }).promise;
    const png = new Uint8Array(canvas.toBuffer('image/png'));
    const info = await sharp(png).metadata();
    const stored = new Uint8Array(bytes);
    return {
      contentType: 'application/pdf',
      bytes: stored,
      sha256: sha256Hex(stored),
      preview: { png, widthPx: info.width ?? 0, heightPx: info.height ?? 0 },
    };
  }
}

/**
 * ADM-015 item 2: checks one uploaded diploma and prepares it. Refuses (`400 DIPLOMA_FILE_INVALID` on `field`) an
 * empty or larger-than-10-MB file, any type but PNG, JPEG or PDF (SVG included), a file that does not decode as its
 * type, and a page that is not A4 portrait.
 */
export async function prepareDiplomaFile(bytes: Uint8Array, options: { field?: string } = {}): Promise<PreparedDiplomaFile> {
  const { field } = options;
  if (bytes.byteLength === 0 || bytes.byteLength > DIPLOMA_MAX_BYTES) throw invalid(field);
  const type = sniffDiplomaType(bytes);
  if (type === null) throw invalid(field);
  return type === 'application/pdf' ? preparePdf(bytes, field) : prepareImage(bytes, type, field);
}
