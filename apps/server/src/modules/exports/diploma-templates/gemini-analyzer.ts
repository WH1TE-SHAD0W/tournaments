import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { EnvValidationError } from '../../../lib/env.js';
import {
  DIPLOMA_ANALYSIS_TIMEOUT_MS,
  DiplomaAnalysisUnavailableError,
  createFakeDiplomaAnalyzer,
  type DiplomaAnalyzer,
} from './analyzer.js';
import { A4_MM } from './diploma-file.js';
import { errorClass, errorCode } from '../../../lib/error-info.js';
import { createLogger, type Logger } from '../../../lib/logger.js';

/** Compose passes an unset setting as empty text: empty or blank counts as absent (as in `lib/env.ts`). */
const emptyAsAbsent = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

/** The model used when `GEMINI_MODEL` is not set: a fast vision model. */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash';

/**
 * ADM-015 item 5: the Gemini key and model from the server's `.env`. They are never logged or returned; a malformed
 * value is reported by name only (`EnvValidationError` via the caller). Kept apart from `envSchema` until the Compose
 * files pass them on (#1130), like `r2EnvSchema`.
 */
export const geminiEnvSchema = z.object({
  GEMINI_API_KEY: z.preprocess(emptyAsAbsent, z.string().trim().min(1).optional()),
  GEMINI_MODEL: z.preprocess(emptyAsAbsent, z.string().trim().regex(/^[a-z0-9][a-z0-9.-]{0,63}$/).default(DEFAULT_GEMINI_MODEL)),
});
export type GeminiEnv = z.infer<typeof geminiEnvSchema>;

/** The Gemini settings, or `EnvValidationError` naming the variable (never its value). */
export function parseGeminiEnv(rawEnv: NodeJS.ProcessEnv = process.env): GeminiEnv {
  const result = geminiEnvSchema.safeParse(rawEnv);
  if (result.success) return result.data;
  throw new EnvValidationError(result.error.issues.map((issue) => ({ variable: String(issue.path[0] ?? 'ENVIRONMENT'), code: issue.code })));
}

/** The part of the SDK the adapter uses, so the contract test drives the real SDK with a stubbed `fetch`. */
export type GeminiModels = Pick<GoogleGenAI['models'], 'generateContent'>;

/**
 * What Gemini is asked for (ADM-015 item 3). Only the artwork is sent with it: no name, division or tournament
 * (item 5). The box is asked in Gemini's own bounding-box form (`box_2d`: [ymin, xmin, ymax, xmax], 0 to 1000 of
 * the image), which its vision models are trained on, and turned into millimetres on A4 here.
 */
export const DIPLOMA_PROMPT = [
  'This image is a finished diploma for a sports tournament, an A4 portrait page.',
  "Everything is printed on it except the winner's full name. Find the empty space meant for that name:",
  'usually a blank area or a line below the title or the place, centred horizontally.',
  'Never choose the space for a signature, a date, a venue or any other line.',
  'Answer with box_2d, the bounding box of that space as [ymin, xmin, ymax, xmax] normalised to 0-1000,',
  "a text colour in #rrggbb that matches the diploma's artwork, and a font size in points (for a page 297 mm tall)",
  'that fills the box height well. If there is no such empty space, answer found = false.',
].join(' ');

/** The response schema (JSON Schema) Gemini must answer in; the answer is validated again by `analyzeDiploma`. */
export const DIPLOMA_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    found: { type: 'boolean', description: 'Whether the diploma has an empty space for the name.' },
    box_2d: {
      type: 'array',
      description: 'The empty space for the name: [ymin, xmin, ymax, xmax], each 0 to 1000.',
      items: { type: 'integer' },
      minItems: 4,
      maxItems: 4,
    },
    color: { type: 'string', description: 'Text colour as #rrggbb.' },
    fontSize: { type: 'number', description: 'Font size in points.' },
  },
  required: ['found'],
} as const;

const geminiAnswerSchema = z.object({
  found: z.boolean(),
  box_2d: z.array(z.number()).length(4).optional(),
  color: z.string().optional(),
  fontSize: z.number().optional(),
});

/**
 * Gemini's answer in the analyser's shape: `box_2d` (0 to 1000 of the image) becomes a box in millimetres on A4.
 * Anything malformed is passed on as is, so `validateAnalyzerAnswer` refuses it (ADM-015 item 4).
 */
export function geminiAnswerToMm(answer: unknown): unknown {
  const parsed = geminiAnswerSchema.safeParse(answer);
  if (!parsed.success) return answer;
  const { found, box_2d: box, color, fontSize } = parsed.data;
  if (!box) return { found, color, fontSize };
  const [ymin, xmin, ymax, xmax] = box as [number, number, number, number];
  return {
    found,
    slot: {
      x: (xmin / 1000) * A4_MM.width,
      y: (ymin / 1000) * A4_MM.height,
      width: ((xmax - xmin) / 1000) * A4_MM.width,
      height: ((ymax - ymin) / 1000) * A4_MM.height,
    },
    color,
    fontSize,
  };
}

/**
 * ADM-015 items 3, 5 and 8: the Gemini adapter. One `generateContent` call per diploma with the PNG and the prompt,
 * JSON out by the response schema, temperature 0, cancelled by the 30-second timeout. A failed call or a reply
 * that is not JSON never carries the SDK's message (which can quote the request) out of here.
 */
export function createGeminiAnalyzer(options: { model: string; models: GeminiModels; logger?: Logger }): DiplomaAnalyzer {
  const { model, models, logger = createLogger() } = options;
  // #1542: the reason, as a code only; the SDK's message can quote the request (the image and the key).
  const failed = (code: string) => logger.warn('diploma analysis failed', { code });
  return {
    async analyze(image, signal) {
      let text: string | undefined;
      try {
        const response = await models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType: 'image/png', data: Buffer.from(image.png).toString('base64') } },
                { text: DIPLOMA_PROMPT },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
            responseJsonSchema: DIPLOMA_RESPONSE_SCHEMA,
            temperature: 0,
            abortSignal: signal,
            httpOptions: { timeout: DIPLOMA_ANALYSIS_TIMEOUT_MS },
          },
        });
        text = response.text;
      } catch (err) {
        const status = (err as { status?: unknown } | null)?.status;
        failed(signal.aborted ? 'timeout' : typeof status === 'number' ? `http_${status}` : (errorCode(err) ?? errorClass(err)));
        throw new DiplomaAnalysisUnavailableError();
      }
      if (typeof text !== 'string') {
        failed('empty_answer');
        return null;
      }
      try {
        return geminiAnswerToMm(JSON.parse(text) as unknown);
      } catch {
        failed('answer_not_json');
        return null; // not JSON: fails validation, so no slot found (ADM-015 item 4)
      }
    },
  };
}

/**
 * The analyser the server uses: Gemini when `GEMINI_API_KEY` is set; otherwise, outside production, the fake (so
 * development and the end-to-end tests work without Google); in production without a key, null: uploads are off.
 */
export function createDiplomaAnalyzerFromEnv(env: GeminiEnv & { NODE_ENV: 'development' | 'test' | 'production' }): DiplomaAnalyzer | null {
  if (env.GEMINI_API_KEY) {
    const client = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
    return createGeminiAnalyzer({ model: env.GEMINI_MODEL, models: client.models });
  }
  return env.NODE_ENV === 'production' ? null : createFakeDiplomaAnalyzer();
}
