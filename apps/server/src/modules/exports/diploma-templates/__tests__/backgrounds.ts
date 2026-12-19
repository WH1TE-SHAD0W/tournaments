import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { PDFDocument, rgb } from 'pdf-lib';

/** Synthetic diploma backgrounds made in the test (or a tiny synthetic fixture), never real artwork. */

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** An RGB PNG of `width` × A4 height with an orange band on top. */
export function pngBackground(width = 1240): Uint8Array {
  const height = Math.round((width * 297) / 210);
  const row = Buffer.alloc(1 + width * 3);
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y += 1) {
    const band = y < height / 6;
    const r = Buffer.from(row);
    for (let x = 0; x < width; x += 1) {
      r[1 + x * 3] = band ? 0xc2 : 0xff;
      r[2 + x * 3] = band ? 0x41 : 0xf7;
      r[3 + x * 3] = band ? 0x0c : 0xed;
    }
    rows.push(r);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(Buffer.concat(rows))),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

/** A 620 × 877 synthetic JPEG (a blue band and a signature line). */
export const jpegBackground = (): Uint8Array =>
  new Uint8Array(readFileSync(new URL('./fixtures/synthetic-diploma.jpg', import.meta.url)));

/** A vector A4 PDF (a frame and a band), `pages` pages long; only the first is used. */
export async function pdfBackground(pages = 1): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) {
    const page = doc.addPage([595.28, 841.89]);
    page.drawRectangle({ x: 28, y: 28, width: 539.28, height: 785.89, borderColor: rgb(1, 0.42, 0.07), borderWidth: 3 });
    page.drawRectangle({ x: 0, y: 700, width: 595.28, height: 141.89, color: i === 0 ? rgb(0.76, 0.25, 0.05) : rgb(0.11, 0.3, 0.85) });
  }
  return doc.save();
}
