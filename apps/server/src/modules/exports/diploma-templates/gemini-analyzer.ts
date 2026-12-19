import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  DIPLOMA_ANALYSIS_TIMEOUT_MS,
  DiplomaAnalysisUnavailableError,
  createFakeDiplomaAnalyzer,
  type DiplomaAnalyzer,
} from './analyzer.js';

/** Compose passes an unset setting as empty text: empty or blank counts as absent (as in `lib/env.ts`). */
const emptyAsAbsent = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

/** The model used when `GEMINI_MODEL` is not set: a fast vision model. */
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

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

/** The part of the SDK the adapter uses, so the contract test drives the real SDK with a stubbed `fetch`. */
export type GeminiModels = Pick<GoogleGenAI['models'], 'generateContent'>;

/**
 * What Gemini is asked for (ADM-015 item 3). Only the artwork is sent with it: no name, division or tournament
 * (item 5).
 */
export const DIPLOMA_PROMPT = [
  'This image is a finished diploma for a sports tournament, an A4 portrait page (210 mm wide, 297 mm tall).',
  "Everything is printed on it except the winner's full name. Find the empty space meant for that name:",
  'usually a blank area or a line below the title or the place, centred horizontally.',
  'Never choose the space for a signature, a date, a venue or any other line.',
  'Answer with the box of that space in millimetres from the top-left corner of the page (x, y, width, height),',
  "a text colour in #rrggbb that matches the diploma's artwork, and a font size in points that fills the box",
  'height well. If there is no such empty space, answer found = false.',
].join(' ');

/** The response schema (JSON Schema) Gemini must answer in; the answer is validated again by `analyzeDiploma`. */
export const DIPLOMA_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    found: { type: 'boolean', description: 'Whether the diploma has an empty space for the name.' },
    slot: {
      type: 'object',
      description: 'The empty space for the name, in millimetres from the top-left corner of the A4 page.',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        width: { type: 'number' },
        height: { type: 'number' },
      },
      required: ['x', 'y', 'width', 'height'],
    },
    color: { type: 'string', description: 'Text colour as #rrggbb.' },
    fontSize: { type: 'number', description: 'Font size in points.' },
  },
  required: ['found'],
} as const;

/**
 * ADM-015 items 3, 5 and 8: the Gemini adapter. One `generateContent` call per diploma with the PNG and the prompt,
 * JSON out by the response schema, temperature 0, cancelled by the 30-second timeout. A failed call or a reply
 * that is not JSON never carries the SDK's message (which can quote the request) out of here.
 */
export function createGeminiAnalyzer(options: { model: string; models: GeminiModels }): DiplomaAnalyzer {
  const { model, models } = options;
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
      } catch {
        throw new DiplomaAnalysisUnavailableError();
      }
      if (typeof text !== 'string') return null;
      try {
        return JSON.parse(text) as unknown;
      } catch {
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
