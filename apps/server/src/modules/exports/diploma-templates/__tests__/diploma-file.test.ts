import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../../../lib/errors.js';
import { DIPLOMA_MAX_BYTES, isA4Portrait, prepareDiplomaFile, sniffDiplomaType } from '../diploma-file.js';
import { SVG_DIPLOMA, jpegDiplomaWithMetadata, pdfDiploma, pdfWithHugeImage, pngDiploma } from './synthetic-diplomas.js';

async function refusal(bytes: Uint8Array, field = 'place1') {
  try {
    await prepareDiplomaFile(bytes, { field });
    return null;
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    return { status: err.status, code: err.code, field: err.field };
  }
}
const INVALID = { status: 400, code: 'DIPLOMA_FILE_INVALID', field: 'place1' };
const text = (s: string) => new TextEncoder().encode(s);

describe('ADM-015 item 2: checking an uploaded diploma file', () => {
  it('ADM-015 AC2: the type comes from the first bytes, never the name or Content-Type', async () => {
    expect(sniffDiplomaType(await pngDiploma())).toBe('image/png');
    expect(sniffDiplomaType(await jpegDiplomaWithMetadata())).toBe('image/jpeg');
    expect(sniffDiplomaType(await pdfDiploma())).toBe('application/pdf');
    expect(sniffDiplomaType(SVG_DIPLOMA)).toBeNull();
    expect(sniffDiplomaType(text('GIF89a....'))).toBeNull();
    expect(sniffDiplomaType(text('RIFF....WEBPVP8 '))).toBeNull();
    expect(sniffDiplomaType(text('  %PDF-1.7'))).toBeNull();
    expect(sniffDiplomaType(new Uint8Array())).toBeNull();
  });

  it('ADM-015 AC2: a PNG on A4 portrait is accepted and kept as PNG with its checksum and an analysis image', async () => {
    const prepared = await prepareDiplomaFile(await pngDiploma());
    expect(prepared.contentType).toBe('image/png');
    expect(prepared.sha256).toMatch(/^[0-9a-f]{64}$/);
    const kept = await sharp(prepared.bytes).metadata();
    expect([kept.format, kept.width, kept.height]).toEqual(['png', 1240, 1754]);
    const preview = await sharp(prepared.preview.png).metadata();
    expect(preview.format).toBe('png');
    expect(prepared.preview.heightPx).toBe(1600);
    expect(preview.height).toBe(1600);
  });

  it('ADM-015 AC2: a JPEG loses its EXIF and XMP metadata (artist, comments) when kept', async () => {
    const original = await jpegDiplomaWithMetadata();
    const before = await sharp(original).metadata();
    expect(before.exif).toBeDefined();
    expect(before.xmp).toBeDefined();
    const prepared = await prepareDiplomaFile(original);
    expect(prepared.contentType).toBe('image/jpeg');
    const after = await sharp(prepared.bytes).metadata();
    expect(after.format).toBe('jpeg');
    expect(after.exif).toBeUndefined();
    expect(after.xmp).toBeUndefined();
    expect(after.iptc).toBeUndefined();
    expect(Buffer.from(prepared.bytes).includes('Synthetic Designer')).toBe(false);
  });

  it('ADM-015 AC2: an EXIF-rotated JPEG is turned upright before the A4 portrait check', async () => {
    const prepared = await prepareDiplomaFile(await jpegDiplomaWithMetadata(6));
    const after = await sharp(prepared.bytes).metadata();
    expect(after.height! > after.width!).toBe(true);
    expect(after.orientation ?? 1).toBe(1);
  });

  it('ADM-015 AC2: a one-page PDF on A4 is accepted as is, and its page is drawn for the analyser', async () => {
    const pdf = await pdfDiploma();
    const prepared = await prepareDiplomaFile(pdf);
    expect(prepared.contentType).toBe('application/pdf');
    expect(prepared.bytes).toEqual(pdf);
    const preview = await sharp(prepared.preview.png).metadata();
    expect([preview.format, preview.height]).toEqual(['png', 1600]);
    // The top band of page 1 is orange (#c2410c), not page 2's blue.
    const { data } = await sharp(prepared.preview.png).extract({ left: 10, top: 10, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    expect([data[0], data[1], data[2]]).toEqual([0xc2, 0x41, 0x0c]);
  });

  it('ADM-015 AC2: a longer PDF uses its first page', async () => {
    const prepared = await prepareDiplomaFile(await pdfDiploma({ pages: 3 }));
    const { data } = await sharp(prepared.preview.png).extract({ left: 10, top: 10, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    expect([data[0], data[1], data[2]]).toEqual([0xc2, 0x41, 0x0c]);
  });

  it('ADM-015 AC2: SVG and other types are refused with 400 DIPLOMA_FILE_INVALID', async () => {
    expect(await refusal(SVG_DIPLOMA)).toEqual(INVALID);
    expect(await refusal(text('GIF89a\x01\x00\x01\x00'))).toEqual(INVALID);
    expect(await refusal(new Uint8Array(await sharp(await pngDiploma()).webp().toBuffer()))).toEqual(INVALID);
    expect(await refusal(text('Mária Kováčová'))).toEqual(INVALID);
  });

  it('ADM-015 AC2: a file that starts like a PNG or PDF but does not decode as one is refused', async () => {
    const png = await pngDiploma();
    expect(await refusal(png.slice(0, 64))).toEqual(INVALID);
    expect(await refusal(new Uint8Array([...png.slice(0, 8), ...SVG_DIPLOMA]))).toEqual(INVALID);
    expect(await refusal(text('%PDF-1.7\nnot really a pdf'))).toEqual(INVALID);
    // JPEG magic followed by a PNG body: the decoder must agree with the first bytes.
    expect(await refusal(new Uint8Array([0xff, 0xd8, 0xff, ...png]))).toEqual(INVALID);
  });

  it('ADM-015 AC2: pages that are not A4 portrait are refused (landscape, US Letter, square)', async () => {
    expect(await refusal(await pngDiploma({ width: 1754, height: 1240 }))).toEqual(INVALID);
    expect(await refusal(await pngDiploma({ width: 1275, height: 1650 }))).toEqual(INVALID); // Letter
    expect(await refusal(await pngDiploma({ width: 1240, height: 1240 }))).toEqual(INVALID);
    expect(await refusal(await pdfDiploma({ size: [841.89, 595.28] }))).toEqual(INVALID);
    expect(await refusal(await pdfDiploma({ size: [612, 792] }))).toEqual(INVALID);
  });

  it('ADM-015 AC2: an image too small to print sharply is refused', async () => {
    expect(await refusal(await pngDiploma({ width: 594 }))).toEqual(INVALID);
    expect((await prepareDiplomaFile(await pngDiploma({ width: 595 }))).contentType).toBe('image/png');
  });

  it('ADM-015 AC2: at most 10 MB: exactly 10 MB passes the size check, one byte more and empty files are refused', async () => {
    const png = await pngDiploma();
    const padded = (size: number) => {
      const out = new Uint8Array(size);
      out.set(png);
      return out; // trailing zeros after IEND: a valid PNG of that size
    };
    expect((await prepareDiplomaFile(padded(DIPLOMA_MAX_BYTES))).contentType).toBe('image/png');
    expect(await refusal(padded(DIPLOMA_MAX_BYTES + 1))).toEqual(INVALID);
    expect(await refusal(new Uint8Array())).toEqual(INVALID);
  });

  it('ADM-015 AC2: A4 portrait allows rounding to whole pixels or points, nothing more', () => {
    expect(isA4Portrait(210, 297)).toBe(true);
    expect(isA4Portrait(595.28, 841.89)).toBe(true);
    expect(isA4Portrait(2480, 3508)).toBe(true);
    expect(isA4Portrait(612, 792)).toBe(false);
    expect(isA4Portrait(297, 210)).toBe(false);
    expect(isA4Portrait(0, 297)).toBe(false);
  });

  it('ADM-015 AC2: a PDF image bomb is not decoded: the page is checked quickly and without the image\'s memory', async () => {
    // 12000 × 16970 pixels (about 800 MB drawn at 4 bytes per pixel) in a file of about 0.5 MB.
    const bomb = pdfWithHugeImage(12000, 16970);
    expect(bomb.byteLength).toBeLessThan(DIPLOMA_MAX_BYTES);
    const before = process.memoryUsage().rss;
    const started = Date.now();
    const prepared = await prepareDiplomaFile(bomb).catch((err: unknown) => err);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(process.memoryUsage().rss - before).toBeLessThan(300 * 1024 * 1024);
    // Either refused or drawn without the oversized image; never the whole image in memory.
    if (prepared instanceof AppError) expect(prepared.code).toBe('DIPLOMA_FILE_INVALID');
    else expect((prepared as { contentType: string }).contentType).toBe('application/pdf');
  });

  it('ADM-015 AC2: an image over 25 million pixels is refused before it is decoded', async () => {
    // A4 at about 600 dpi: 4961 × 7016, 34.8 million pixels; a uniform image compresses to a small file.
    const big = new Uint8Array(
      await sharp({ create: { width: 4961, height: 7016, channels: 3, background: '#ffffff' } }).png({ compressionLevel: 9 }).toBuffer(),
    );
    expect(big.byteLength).toBeLessThan(DIPLOMA_MAX_BYTES);
    expect(await refusal(big)).toEqual(INVALID);
  });

  it('ADM-015 AC2: PNG text chunks and JPEG comments are not kept', async () => {
    const png = await sharp(await pngDiploma()).png().withMetadata({ exif: { IFD0: { Artist: 'Synthetic Designer' } } }).toBuffer();
    const keptPng = (await prepareDiplomaFile(new Uint8Array(png))).bytes;
    expect(Buffer.from(keptPng).includes('Synthetic Designer')).toBe(false);
    expect((await sharp(keptPng).metadata()).exif).toBeUndefined();
    const jpeg = await sharp(await pngDiploma()).jpeg().toBuffer();
    // Insert a COM segment (0xFFFE) right after SOI.
    const comment = Buffer.from('Synthetic Designer comment');
    const com = Buffer.concat([Buffer.from([0xff, 0xfe, 0, comment.length + 2]), comment]);
    const withComment = Buffer.concat([jpeg.subarray(0, 2), com, jpeg.subarray(2)]);
    expect(withComment.includes('Synthetic Designer')).toBe(true);
    const keptJpeg = (await prepareDiplomaFile(new Uint8Array(withComment))).bytes;
    expect(Buffer.from(keptJpeg).includes('Synthetic Designer')).toBe(false);
  });
});
