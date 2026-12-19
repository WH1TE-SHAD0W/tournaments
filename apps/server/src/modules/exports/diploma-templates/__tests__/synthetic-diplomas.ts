import PDFDocument from 'pdfkit';
import sharp from 'sharp';

/**
 * Synthetic diplomas made in the test, never real artwork: a coloured page with a title band and a signature line,
 * and an empty band where a name would go.
 */
export async function pngDiploma(options: { width?: number; height?: number } = {}): Promise<Uint8Array> {
  const width = options.width ?? 1240;
  const height = options.height ?? Math.round((width * 297) / 210);
  const band = Buffer.from(
    `<svg width="${width}" height="${height}"><rect x="0" y="0" width="${width}" height="${Math.round(height / 6)}" fill="#c2410c"/>` +
      `<rect x="${Math.round(width / 4)}" y="${Math.round(height * 0.85)}" width="${Math.round(width / 2)}" height="4" fill="#111827"/></svg>`,
  );
  const out = await sharp({ create: { width, height, channels: 3, background: '#fff7ed' } })
    .composite([{ input: band }])
    .png()
    .toBuffer();
  return new Uint8Array(out);
}

/** A JPEG with EXIF (artist, GPS-like comment) and XMP metadata that must be stripped (ADM-015 item 2). */
export async function jpegDiplomaWithMetadata(orientation?: number): Promise<Uint8Array> {
  const png = await pngDiploma();
  let image = sharp(png);
  if (orientation && orientation >= 5) image = image.rotate(90); // stored on its side, EXIF turns it upright
  const out = await image
    .jpeg({ quality: 90 })
    .withMetadata({
      orientation,
      exif: { IFD0: { Artist: 'Synthetic Designer', Copyright: 'example.test', ImageDescription: 'GPS 48.1486 17.1077' } },
    })
    .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Synthetic Designer</dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>')
    .toBuffer();
  return new Uint8Array(out);
}

/** A PDF of `pages` pages of the given size in points (A4 portrait by default). */
export async function pdfDiploma(options: { pages?: number; size?: [number, number] } = {}): Promise<Uint8Array> {
  const doc = new PDFDocument({ size: options.size ?? 'A4', autoFirstPage: false, info: { Author: 'Synthetic Designer' } });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on('end', () => resolve()));
  for (let i = 0; i < (options.pages ?? 1); i += 1) {
    doc.addPage({ size: options.size ?? 'A4', margin: 0 });
    doc.rect(0, 0, doc.page.width, doc.page.height / 6).fill(i === 0 ? '#c2410c' : '#1d4ed8');
  }
  doc.end();
  await done;
  return new Uint8Array(Buffer.concat(chunks));
}

export const SVG_DIPLOMA = new TextEncoder().encode(
  '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm"><rect width="100%" height="100%" fill="#fff"/></svg>',
);
