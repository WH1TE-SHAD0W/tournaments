import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { prepareSponsorLogo } from '../logo-file.js';

/** SPN-003 items 3 and 4 (#1389): what an uploaded logo may be and how it is stored. */
const image = (width: number, height: number, background: string | object = { r: 230, g: 90, b: 20, alpha: 0.5 }) =>
  sharp({ create: { width, height, channels: 4, background: background as string } });
const refused = { status: 400, code: 'SPONSOR_LOGO_INVALID', field: 'logo' };

describe('SPN-003: the logo file', () => {
  it.each(['png', 'jpeg', 'webp'] as const)('SPN-003 AC3, AC4: a %s is accepted and stays that type', async (format) => {
    const out = await prepareSponsorLogo(await image(300, 100).toFormat(format).toBuffer());
    expect(out.contentType).toBe(`image/${format}`);
    expect(await sharp(out.bytes).metadata()).toMatchObject({ format, width: 300, height: 100 });
    expect(out.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('SPN-003 AC3: every other type is refused, whatever it claims to be', async () => {
    const png = await image(10, 10).png().toBuffer();
    const files: Record<string, Uint8Array> = {
      svg: Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'),
      gif: await image(10, 10).gif().toBuffer(),
      tiff: await image(10, 10).tiff().toBuffer(),
      text: Buffer.from('logo'),
      empty: Buffer.alloc(0),
      'cut-off png': png.subarray(0, 40),
      'png header on an svg': Buffer.concat([png.subarray(0, 8), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')]),
    };
    for (const [name, bytes] of Object.entries(files)) await expect(prepareSponsorLogo(bytes), name).rejects.toMatchObject(refused);
  });

  it('SPN-003 AC3: exactly 2 MB is accepted, one byte more is refused', async () => {
    const png = await image(10, 10).png().toBuffer();
    const padded = (size: number) => Buffer.concat([png, Buffer.alloc(size - png.length)]);
    await expect(prepareSponsorLogo(padded(2 * 1024 * 1024))).resolves.toMatchObject({ contentType: 'image/png' });
    await expect(prepareSponsorLogo(padded(2 * 1024 * 1024 + 1))).rejects.toMatchObject(refused);
  });

  it('SPN-003 AC3: an image of more than 25 million pixels is refused', async () => {
    const large = await image(5001, 5000, 'white').png().toBuffer();
    expect(large.length).toBeLessThan(2 * 1024 * 1024);
    await expect(prepareSponsorLogo(large)).rejects.toMatchObject(refused);
  });

  it('SPN-003 AC4: the metadata is gone and the image is upright', async () => {
    const photo = await image(60, 20).jpeg().withExif({ IFD0: { Artist: 'Jana Kováčová' }, IFD3: { GPSLatitude: '48/1 0/1 0/1' } }).withMetadata({ orientation: 6 }).toBuffer();
    expect((await sharp(photo).metadata()).orientation).toBe(6);
    const out = await prepareSponsorLogo(photo);
    const meta = await sharp(out.bytes).metadata();
    expect(meta).toMatchObject({ width: 20, height: 60 });
    for (const key of ['exif', 'xmp', 'iptc', 'icc', 'orientation'] as const) expect(meta[key], key).toBeUndefined();
  });

  it('SPN-003 AC4: a large logo is scaled down to fit 1000 × 1000, a small one is never scaled up, transparency is kept', async () => {
    const wide = await prepareSponsorLogo(await image(2000, 500).png().toBuffer());
    expect(await sharp(wide.bytes).metadata()).toMatchObject({ width: 1000, height: 250, hasAlpha: true });
    expect((await sharp(wide.bytes).stats()).isOpaque).toBe(false);
    const small = await prepareSponsorLogo(await image(30, 10).webp().toBuffer());
    expect(await sharp(small.bytes).metadata()).toMatchObject({ width: 30, height: 10, hasAlpha: true });
  });

  it('SPN-003 AC4: only the first frame of an animation is kept', async () => {
    const frames = await Promise.all(['#ff0000', '#0000ff'].map((colour) => image(20, 20, colour).png().toBuffer()));
    const animated = await sharp(frames, { join: { animated: true } }).webp({ loop: 0, delay: [100, 100], lossless: true }).toBuffer();
    expect((await sharp(animated, { animated: true }).metadata()).pages).toBe(2);
    const out = await prepareSponsorLogo(animated);
    expect((await sharp(out.bytes, { animated: true }).metadata()).pages ?? 1).toBe(1);
    const [red, , blue] = (await sharp(out.bytes).stats()).channels;
    expect(red!.mean).toBeGreaterThan(200);
    expect(blue!.mean).toBeLessThan(50);
  });
});
