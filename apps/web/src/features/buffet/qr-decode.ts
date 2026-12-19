/**
 * Reading a player's QR code (BUF-009). The code holds the player's id only (BUF-008 item 2), so a decoded text is a
 * player id exactly when it is a uuid; anything else is "an unknown code" and is never sent anywhere.
 */
/** The widest frame jsQR is given (BUF-009, battery and CPU on older phones). */
export const MAX_FRAME_WIDTH = 640;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The player id in a decoded QR text, or null for any text that is not one (BUF-009 item 2). */
export function scannedPlayerId(text: string | null | undefined): string | null {
  const value = typeof text === 'string' ? text.trim() : '';
  return UUID.test(value) ? value.toLowerCase() : null;
}

/** Reads one frame; resolves the decoded text, or null when no code is in the frame. */
export type FrameDecoder = (source: HTMLVideoElement) => Promise<string | null>;

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
}
interface BarcodeDetectorClass {
  new (options: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

/**
 * BUF-009 item 4: the browser's `BarcodeDetector` where it reads QR codes, otherwise jsQR on a canvas frame. jsQR is
 * loaded only then, so phones with the detector never download it. Nothing leaves the device.
 */
export async function createFrameDecoder(env: { BarcodeDetector?: BarcodeDetectorClass } = globalThis as never): Promise<{ kind: 'native' | 'jsqr'; decode: FrameDecoder }> {
  const Detector = env.BarcodeDetector;
  if (Detector) {
    try {
      const formats = Detector.getSupportedFormats ? await Detector.getSupportedFormats() : ['qr_code'];
      if (formats.includes('qr_code')) {
        const detector = new Detector({ formats: ['qr_code'] });
        return {
          kind: 'native',
          decode: async (video) => (await detector.detect(video))[0]?.rawValue ?? null,
        };
      }
    } catch {
      // A detector that cannot start falls back to jsQR.
    }
  }
  const { default: jsQR } = await import('jsqr');
  let canvas: HTMLCanvasElement | null = null;
  return {
    kind: 'jsqr',
    decode: async (video) => {
      if (!video.videoWidth || !video.videoHeight) return null;
      // At most 640 px wide: enough for a card held near the lens, and far less work on an older phone.
      const scale = Math.min(1, MAX_FRAME_WIDTH / video.videoWidth);
      const width = Math.round(video.videoWidth * scale);
      const height = Math.round(video.videoHeight * scale);
      canvas ??= document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return null;
      context.drawImage(video, 0, 0, width, height);
      const frame = context.getImageData(0, 0, width, height);
      return jsQR(frame.data, width, height, { inversionAttempts: 'dontInvert' })?.data ?? null;
    },
  };
}
