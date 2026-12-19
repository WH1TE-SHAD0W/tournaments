import { z } from 'zod';
import { AppError, ERROR_CODES } from '../../../lib/errors.js';
import { A4_MM } from './diploma-file.js';

/**
 * ADM-015 items 3 to 5 and 8: the provider-neutral analyser. It gets the artwork only (a PNG of the diploma), never
 * a player's name or other personal data, and answers where the name goes. Production uses Gemini
 * (`gemini-analyzer.ts`); tests and CI use `createFakeDiplomaAnalyzer` and never call Google.
 */
export interface DiplomaImage {
  png: Uint8Array;
  widthPx: number;
  heightPx: number;
}

export interface DiplomaAnalyzer {
  /**
   * The provider's answer, not yet trusted (`analyzeDiploma` validates it). Throws `DiplomaAnalysisUnavailableError`
   * when the provider cannot be reached or fails; honours `signal` (the 30-second timeout).
   */
  analyze(image: DiplomaImage, signal: AbortSignal): Promise<unknown>;
}

/** The provider failed, timed out or could not be reached (ADM-015 item 4: `503 DIPLOMA_ANALYSIS_UNAVAILABLE`). */
export class DiplomaAnalysisUnavailableError extends Error {
  constructor() {
    super('DIPLOMA_ANALYSIS_UNAVAILABLE');
    this.name = 'DiplomaAnalysisUnavailableError';
  }
}

/** A box in millimetres on A4 from the page's top-left corner. */
export interface SlotBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** ADM-015 item 3: what is stored with the template for one place (ADM-017 item 1). */
export interface DiplomaAnalysis {
  slot: SlotBox;
  /** `#rrggbb`, lower case. */
  color: string;
  /** Points; the renderer starts here and only shrinks (ADM-016 item 2). */
  fontSize: number;
}

/** ADM-015 item 8: the request times out after 30 seconds. */
export const DIPLOMA_ANALYSIS_TIMEOUT_MS = 30_000;
/** ADM-015 item 3: the box is kept inside these page margins. */
export const DIPLOMA_PAGE_MARGIN_MM = 10;
/** A slot smaller than this after clamping cannot hold a full name: no slot found. */
export const MIN_SLOT_MM = { width: 30, height: 6 } as const;
export const DIPLOMA_FONT_SIZE_PT = { min: 6, max: 144 } as const;

const finite = z.number().finite();

/** The answer every analyser gives (the Gemini response schema has the same shape). */
export const analyzerAnswerSchema = z.object({
  found: z.boolean(),
  slot: z.object({ x: finite, y: finite, width: finite.positive(), height: finite.positive() }).optional(),
  color: z.string().optional(),
  fontSize: finite.positive().optional(),
});
export type AnalyzerAnswer = z.infer<typeof analyzerAnswerSchema>;

const COLOR = /^#?([0-9a-fA-F]{6})$/;

/**
 * ADM-015 item 3: validates an analyser's answer and keeps the box inside the page margins; the font size is kept
 * between 6 and 144 pt. Null when there is no usable slot: no slot found, a malformed answer, or a box that lies
 * (almost) wholly in the margins.
 */
export function validateAnalyzerAnswer(answer: unknown): DiplomaAnalysis | null {
  const parsed = analyzerAnswerSchema.safeParse(answer);
  if (!parsed.success) return null;
  const { found, slot, color, fontSize } = parsed.data;
  if (!found || !slot || color === undefined || fontSize === undefined) return null;
  const colorMatch = COLOR.exec(color.trim());
  if (!colorMatch) return null;

  const m = DIPLOMA_PAGE_MARGIN_MM;
  const left = Math.max(slot.x, m);
  const top = Math.max(slot.y, m);
  const right = Math.min(slot.x + slot.width, A4_MM.width - m);
  const bottom = Math.min(slot.y + slot.height, A4_MM.height - m);
  const width = right - left;
  const height = bottom - top;
  if (!(width >= MIN_SLOT_MM.width && height >= MIN_SLOT_MM.height)) return null;

  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    slot: { x: round(left), y: round(top), width: round(width), height: round(height) },
    color: `#${colorMatch[1]!.toLowerCase()}`,
    fontSize: round(Math.min(Math.max(fontSize, DIPLOMA_FONT_SIZE_PT.min), DIPLOMA_FONT_SIZE_PT.max)),
  };
}

/**
 * ADM-015 items 3 and 4: asks the analyser once, with a 30-second timeout. No usable slot is
 * `422 DIPLOMA_SLOT_NOT_FOUND`; a failure or timeout is `503 DIPLOMA_ANALYSIS_UNAVAILABLE`. Either way the caller
 * saves nothing. `field` names the file (for example `place1`).
 */
export async function analyzeDiploma(
  analyzer: DiplomaAnalyzer,
  image: DiplomaImage,
  options: { field?: string; timeoutMs?: number } = {},
): Promise<DiplomaAnalysis> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DiplomaAnalysisUnavailableError());
    }, options.timeoutMs ?? DIPLOMA_ANALYSIS_TIMEOUT_MS);
  });
  let answer: unknown;
  try {
    answer = await Promise.race([analyzer.analyze(image, controller.signal), timeout]);
  } catch {
    throw new AppError(503, ERROR_CODES.DIPLOMA_ANALYSIS_UNAVAILABLE, options.field);
  } finally {
    clearTimeout(timer);
  }
  const analysis = validateAnalyzerAnswer(answer);
  if (!analysis) throw new AppError(422, ERROR_CODES.DIPLOMA_SLOT_NOT_FOUND, options.field);
  return analysis;
}

/** The fixed answer of the fake: a slot across the middle of the page, dark text, 36 pt. */
export const FAKE_ANALYZER_ANSWER: AnalyzerAnswer = {
  found: true,
  slot: { x: 30, y: 135, width: 150, height: 25 },
  color: '#1f2937',
  fontSize: 36,
};

/**
 * ADM-015 item 8: the analyser of tests, CI and development. It never calls Google; it records what it was given so
 * a test can check that only the artwork was sent.
 */
export function createFakeDiplomaAnalyzer(answer: unknown = FAKE_ANALYZER_ANSWER): DiplomaAnalyzer & {
  calls: DiplomaImage[];
} {
  const calls: DiplomaImage[] = [];
  return {
    calls,
    async analyze(image) {
      calls.push(image);
      return structuredClone(answer);
    },
  };
}
