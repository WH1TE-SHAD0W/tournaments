import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QRCodeSVG } from 'qrcode.react';
import jsQR from 'jsqr';
import { createFrameDecoder, scannedPlayerId } from '../qr-decode';

const ID = '4f1c2b9e-7d3a-4c55-9a10-2b6f8e0d1a77';

/**
 * The player card's QR (BUF-008: `QRCodeSVG` with the bare id, as `PlayerQrCard` draws it) turned into RGBA pixels:
 * the dark modules from the SVG path, 4 px per module, on white. jsQR then reads it like a camera frame would.
 */
function cardPixels(value: string) {
  const svg = renderToStaticMarkup(createElement(QRCodeSVG, { value, size: 240, level: 'M', includeMargin: true }));
  const viewBox = /viewBox="0 0 (\d+) (\d+)"/.exec(svg)!;
  const modules = Number(viewBox[1]);
  const paths = [...svg.matchAll(/<path[^>]* d="([^"]+)"/g)].map((m) => m[1]!);
  const dark = paths[paths.length - 1]!;
  const scale = 4;
  const size = modules * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  // qrcode.react draws each dark run as `M<x> <y>h<n>v1H<x>z` (sometimes `M<x>,<y> h<n>…`).
  for (const run of dark.matchAll(/M(\d+)[ ,](\d+) ?h(\d+)v1H\d+z/g)) {
    const [x, y, n] = [Number(run[1]), Number(run[2]), Number(run[3])];
    for (let py = y * scale; py < (y + 1) * scale; py += 1) {
      for (let px = x * scale; px < (x + n) * scale; px += 1) {
        const i = (py * size + px) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
      }
    }
  }
  return { data, size };
}

describe('BUF-009 and BUF-008: reading the player card\'s QR', () => {
  it('BUF-008 AC2, BUF-009 AC1: the card\'s QR decodes to the bare player id, which the scanner accepts', () => {
    const { data, size } = cardPixels(ID);
    const decoded = jsQR(data, size, size);
    expect(decoded?.data).toBe(ID);
    expect(scannedPlayerId(decoded?.data)).toBe(ID);
  });

  it('BUF-009 AC2: text that is not a player id is an unknown code and gives no id', () => {
    for (const text of ['', 'https://example.test/t/x/player?token=test-token-not-real', 'Jakub Kováč', `${ID}x`, null, undefined]) {
      expect(scannedPlayerId(text)).toBeNull();
    }
    expect(scannedPlayerId(`  ${ID.toUpperCase()}  `)).toBe(ID);
  });

  it('BUF-009 AC4: the browser\'s BarcodeDetector is used where it reads QR codes, jsQR only where it does not', async () => {
    class Native {
      static getSupportedFormats = async () => ['qr_code', 'ean_13'];
      detect = async () => [{ rawValue: ID }];
    }
    const native = await createFrameDecoder({ BarcodeDetector: Native as never });
    expect(native.kind).toBe('native');
    expect(await native.decode({} as HTMLVideoElement)).toBe(ID);

    class NoQr {
      static getSupportedFormats = async () => ['ean_13'];
      detect = async () => [];
    }
    expect((await createFrameDecoder({ BarcodeDetector: NoQr as never })).kind).toBe('jsqr');
    expect((await createFrameDecoder({})).kind).toBe('jsqr');
  });
});
