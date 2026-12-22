import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { AppError, ERROR_CODES } from '../../lib/errors.js';

/** SPN-003 item 3: at most 2 MB. */
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
/** SPN-003 item 3: refused before decoding, so a small file cannot unpack into a huge image. */
const MAX_INPUT_PIXELS = 25_000_000;
/** SPN-003 item 4: a logo is scaled down to fit this square. */
export const LOGO_MAX_SIDE_PX = 1000;
/** The multipart field of the file. */
export const LOGO_FIELD = 'logo';

export type LogoContentType = 'image/png' | 'image/jpeg' | 'image/webp';

export interface PreparedLogo {
  contentType: LogoContentType;
  /** The image written again without its metadata: what is stored and served. */
  bytes: Uint8Array;
  /** sha256 of `bytes`, lower-case hex. */
  sha256: string;
}

const invalid = () => new AppError(400, ERROR_CODES.SPONSOR_LOGO_INVALID, LOGO_FIELD);

const FORMATS = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp' } as const;

/** SPN-003 item 3: the type by the first bytes, never by the file's name or sent type; SVG and every other type are null. */
export function sniffLogoType(bytes: Uint8Array): LogoContentType | null {
  const head = Buffer.from(bytes.subarray(0, 12)).toString('latin1');
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * SPN-003 items 3 and 4: checks an uploaded logo and writes it again in its own type: upright, at most 1000 × 1000,
 * the first frame only, transparency kept. sharp drops EXIF, XMP and IPTC and converts the colours to sRGB. Anything
 * it cannot take is `400 SPONSOR_LOGO_INVALID`.
 */
export async function prepareSponsorLogo(bytes: Uint8Array): Promise<PreparedLogo> {
  const contentType = bytes.byteLength > LOGO_MAX_BYTES ? null : sniffLogoType(bytes);
  if (contentType === null) throw invalid();
  let written: Buffer;
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS });
    // The decoder must agree with the first bytes, so a file cannot pass as one type and decode as another.
    if ((await image.metadata()).format !== FORMATS[contentType]) throw invalid();
    const upright = image.autoOrient().resize({ width: LOGO_MAX_SIDE_PX, height: LOGO_MAX_SIDE_PX, fit: 'inside', withoutEnlargement: true });
    written = await (contentType === 'image/png'
      ? upright.png()
      : contentType === 'image/jpeg'
        ? upright.jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
        : upright.webp({ quality: 90 })
    ).toBuffer();
  } catch {
    throw invalid();
  }
  return { contentType, bytes: new Uint8Array(written), sha256: createHash('sha256').update(written).digest('hex') };
}
