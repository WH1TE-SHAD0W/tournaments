import jsQR from 'jsqr';

/** Reads the drawn QR back as a camera would: paints the SVG's dark modules into pixels and decodes them. */
export function decodeQrSvg(svg: Element): string | null {
  const size = Number(svg.getAttribute('viewBox')!.split(' ')[2]);
  // qrcode.react draws the background first, then the dark modules as `M x yh w v1H x z` runs.
  const path = [...svg.querySelectorAll('path')].at(-1)!.getAttribute('d')!;
  const scale = 6;
  const side = size * scale;
  const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
  for (const run of path.matchAll(/M(\d+)[ ,](\d+)\s*h(\d+)v1H\d+z/g)) {
    const [x, y, width] = [Number(run[1]), Number(run[2]), Number(run[3])];
    for (let row = y * scale; row < (y + 1) * scale; row += 1) {
      for (let column = x * scale; column < (x + width) * scale; column += 1) {
        pixels.fill(0, (row * side + column) * 4, (row * side + column) * 4 + 3);
      }
    }
  }
  return jsQR(pixels, side, side)?.data ?? null;
}
