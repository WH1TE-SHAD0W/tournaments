import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleGenAI } from '@google/genai';
import { AppError } from '../../../../lib/errors.js';
import {
  DIPLOMA_ANALYSIS_TIMEOUT_MS,
  DiplomaAnalysisUnavailableError,
  FAKE_ANALYZER_ANSWER,
  analyzeDiploma,
  createFakeDiplomaAnalyzer,
  validateAnalyzerAnswer,
  type DiplomaAnalyzer,
  type DiplomaImage,
} from '../analyzer.js';
import { prepareDiplomaFile } from '../diploma-file.js';
import {
  DEFAULT_GEMINI_MODEL,
  DIPLOMA_PROMPT,
  createDiplomaAnalyzerFromEnv,
  createGeminiAnalyzer,
  geminiAnswerToMm,
  geminiEnvSchema,
} from '../gemini-analyzer.js';
import { pngDiploma } from './synthetic-diplomas.js';

const IMAGE: DiplomaImage = { png: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), widthPx: 1131, heightPx: 1600 };
/** A synthetic key, never a real one; the tests check it never leaves the request header. */
const API_KEY = 'synthetic-gemini-key-0001';
const RECORDED = readFileSync(new URL('./fixtures/gemini-generate-content.json', import.meta.url), 'utf8');

async function outcome(run: () => Promise<unknown>) {
  try {
    return { ok: await run() };
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    return { status: err.status, code: err.code, field: err.field };
  }
}

const answering = (answer: unknown): DiplomaAnalyzer => ({ analyze: async () => answer });

describe('ADM-015 items 3, 4 and 8: analysing a diploma', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('ADM-015 AC8: the fake analyser returns a fixed slot, records the image and never calls the network', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const fake = createFakeDiplomaAnalyzer();
    const analysis = await analyzeDiploma(fake, IMAGE, { field: 'place2' });
    expect(analysis).toEqual({ slot: FAKE_ANALYZER_ANSWER.slot, color: '#1f2937', fontSize: 36 });
    expect(fake.calls).toEqual([IMAGE]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('ADM-015 AC3: a valid answer gives the slot in mm, the colour and the font size', () => {
    expect(validateAnalyzerAnswer({ found: true, slot: { x: 30, y: 140, width: 150, height: 20 }, color: '7A1F1F', fontSize: 40 })).toEqual({
      slot: { x: 30, y: 140, width: 150, height: 20 },
      color: '#7a1f1f',
      fontSize: 40,
    });
  });

  it('ADM-015 AC3: the box is kept inside the 10 mm page margins', () => {
    const clamped = validateAnalyzerAnswer({ found: true, slot: { x: -5, y: 2, width: 230, height: 30 }, color: '#000000', fontSize: 30 });
    expect(clamped?.slot).toEqual({ x: 10, y: 10, width: 190, height: 22 });
    const bottomRight = validateAnalyzerAnswer({ found: true, slot: { x: 150, y: 280, width: 80, height: 40 }, color: '#000000', fontSize: 30 });
    expect(bottomRight?.slot).toEqual({ x: 150, y: 280, width: 50, height: 7 });
  });

  it('ADM-015 AC3: the font size is kept between 6 and 144 pt', () => {
    const at = (fontSize: number) => validateAnalyzerAnswer({ ...FAKE_ANALYZER_ANSWER, fontSize })?.fontSize;
    expect([at(1), at(6), at(36.456), at(144), at(500)]).toEqual([6, 6, 36.46, 144, 144]);
  });

  it('ADM-015 AC4: no slot, a malformed answer or a box left only in the margins is 422 DIPLOMA_SLOT_NOT_FOUND', async () => {
    const slot = FAKE_ANALYZER_ANSWER.slot!;
    for (const answer of [
      { found: false },
      { found: true },
      { found: true, slot, color: '#000000' },
      { found: true, slot, fontSize: 30 },
      { found: true, slot, color: 'dark red', fontSize: 30 },
      { found: true, slot: { ...slot, width: -1 }, color: '#000000', fontSize: 30 },
      { found: true, slot: { x: 0, y: 0, width: 9, height: 9 }, color: '#000000', fontSize: 30 },
      { found: true, slot: { x: 10, y: 100, width: 29.99, height: 20 }, color: '#000000', fontSize: 30 },
      { found: 'yes', slot, color: '#000000', fontSize: 30 },
      null,
      'not json',
      [],
    ]) {
      expect(await outcome(() => analyzeDiploma(answering(answer), IMAGE, { field: 'place1' })), JSON.stringify(answer)).toEqual({
        status: 422,
        code: 'DIPLOMA_SLOT_NOT_FOUND',
        field: 'place1',
      });
    }
  });

  it('ADM-015 AC4: a failing analyser is 503 DIPLOMA_ANALYSIS_UNAVAILABLE', async () => {
    const failing: DiplomaAnalyzer = { analyze: async () => Promise.reject(new DiplomaAnalysisUnavailableError()) };
    expect(await outcome(() => analyzeDiploma(failing, IMAGE, { field: 'place3' }))).toEqual({
      status: 503,
      code: 'DIPLOMA_ANALYSIS_UNAVAILABLE',
      field: 'place3',
    });
    const throwing: DiplomaAnalyzer = { analyze: async () => Promise.reject(new Error('socket hang up')) };
    expect((await outcome(() => analyzeDiploma(throwing, IMAGE))).code).toBe('DIPLOMA_ANALYSIS_UNAVAILABLE');
  });

  it('ADM-015 AC8: the request times out after 30 seconds (503) and is cancelled', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const hanging: DiplomaAnalyzer = {
      analyze: (_image, s) => {
        signal = s;
        return new Promise(() => {});
      },
    };
    const pending = outcome(() => analyzeDiploma(hanging, IMAGE));
    await vi.advanceTimersByTimeAsync(DIPLOMA_ANALYSIS_TIMEOUT_MS - 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ status: 503, code: 'DIPLOMA_ANALYSIS_UNAVAILABLE' });
    expect(signal?.aborted).toBe(true);
    expect(DIPLOMA_ANALYSIS_TIMEOUT_MS).toBe(30_000);
  });
});

describe('ADM-015 items 3, 5 and 8: the Gemini adapter (contract test, no network)', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Drives the real SDK; `fetch` answers with the response in the Gemini REST shape and records the request. */
  function stubGemini(reply: () => Response) {
    const requests: Array<{ url: string; headers: Headers; body: string }> = [];
    vi.stubGlobal('fetch', async (url: string | URL, init: RequestInit) => {
      requests.push({ url: String(url), headers: new Headers(init.headers), body: String(init.body) });
      return reply();
    });
    const client = new GoogleGenAI({ apiKey: API_KEY });
    const analyzer = createGeminiAnalyzer({ model: DEFAULT_GEMINI_MODEL, models: client.models });
    return { analyzer, requests };
  }

  it('ADM-015 AC3, AC5: sends one request with the artwork and prompt only, and reads the recorded answer', async () => {
    const { analyzer, requests } = stubGemini(() => new Response(RECORDED, { status: 200, headers: { 'content-type': 'application/json' } }));
    const prepared = await prepareDiplomaFile(await pngDiploma());
    const analysis = await analyzeDiploma(analyzer, prepared.preview);
    expect(analysis).toEqual({ slot: { x: 32.55, y: 128.3, width: 145.11, height: 21.68 }, color: '#7a1f1f', fontSize: 40 });

    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request!.url).toMatch(/^https:\/\/generativelanguage\.googleapis\.com\/v[0-9a-z]+\/models\/gemini-2\.5-flash:generateContent$/);
    expect(request!.headers.get('x-goog-api-key')).toBe(API_KEY);
    const body = JSON.parse(request!.body) as {
      contents: Array<{ role: string; parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> }>;
      generationConfig: Record<string, unknown>;
    };
    expect(body.contents).toHaveLength(1);
    const parts = body.contents[0]!.parts;
    expect(parts).toHaveLength(2);
    expect(parts[0]!.inlineData).toEqual({ mimeType: 'image/png', data: Buffer.from(prepared.preview.png).toString('base64') });
    expect(parts[1]!.text).toBe(DIPLOMA_PROMPT);
    expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json', temperature: 0 });
    expect(body.generationConfig.responseJsonSchema).toMatchObject({ type: 'object', required: ['found'], properties: { box_2d: { type: 'array' } } });
    // Only the artwork: no key, name, division or tournament in the body (ADM-015 item 5).
    expect(request!.body).not.toContain(API_KEY);
    for (const word of ['Mária', 'Kováčová', 'Rally', 'Muži', 'divízi']) expect(request!.body).not.toContain(word);
  });

  it('ADM-015 AC4: an HTTP error from Gemini is 503 and never carries its message or the key', async () => {
    const { analyzer } = stubGemini(
      () => new Response(JSON.stringify({ error: { code: 429, message: `quota for key ${API_KEY}`, status: 'RESOURCE_EXHAUSTED' } }), { status: 429 }),
    );
    let caught: unknown;
    try {
      await analyzeDiploma(analyzer, IMAGE);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).code).toBe('DIPLOMA_ANALYSIS_UNAVAILABLE');
    expect(String((caught as Error).message)).not.toContain(API_KEY);
    expect(JSON.stringify(caught)).not.toContain(API_KEY);
  });

  it('ADM-015 AC3: Gemini\'s box_2d (0 to 1000, ymin xmin ymax xmax) becomes millimetres on A4', () => {
    const converted = geminiAnswerToMm({ found: true, box_2d: [500, 100, 600, 900], color: '#000000', fontSize: 30 }) as {
      slot: Record<'x' | 'y' | 'width' | 'height', number>;
    };
    expect(converted).toMatchObject({ found: true, color: '#000000', fontSize: 30 });
    const expected = { x: 21, y: 148.5, width: 168, height: 29.7 };
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(converted.slot[key]).toBeCloseTo(expected[key], 9);
    expect(geminiAnswerToMm({ found: false })).toEqual({ found: false, color: undefined, fontSize: undefined });
    // A malformed box goes on unchanged, so validation refuses it.
    expect(validateAnalyzerAnswer(geminiAnswerToMm({ found: true, box_2d: [1, 2, 3], color: '#000000', fontSize: 30 }))).toBeNull();
    // A reversed box has a negative size: refused.
    expect(validateAnalyzerAnswer(geminiAnswerToMm({ found: true, box_2d: [600, 900, 500, 100], color: '#000000', fontSize: 30 }))).toBeNull();
  });

  it('ADM-015 AC4: a reply that is not JSON, or says no slot, is 422', async () => {
    for (const text of ['I could not find it.', '{"found": false}']) {
      const { analyzer } = stubGemini(
        () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }], role: 'model' } }] }), { status: 200 }),
      );
      expect((await outcome(() => analyzeDiploma(analyzer, IMAGE))).code).toBe('DIPLOMA_SLOT_NOT_FOUND');
    }
  });

  it('ADM-015 AC5: the key and model come from .env; without a key: the fake outside production, none in production', () => {
    expect(geminiEnvSchema.parse({})).toEqual({ GEMINI_API_KEY: undefined, GEMINI_MODEL: DEFAULT_GEMINI_MODEL });
    expect(geminiEnvSchema.parse({ GEMINI_API_KEY: ' ', GEMINI_MODEL: '' })).toEqual({ GEMINI_API_KEY: undefined, GEMINI_MODEL: DEFAULT_GEMINI_MODEL });
    expect(geminiEnvSchema.parse({ GEMINI_API_KEY: API_KEY, GEMINI_MODEL: 'gemini-2.5-pro' }).GEMINI_MODEL).toBe('gemini-2.5-pro');
    expect(geminiEnvSchema.safeParse({ GEMINI_MODEL: 'models/../x' }).success).toBe(false);

    expect(createDiplomaAnalyzerFromEnv({ ...geminiEnvSchema.parse({}), NODE_ENV: 'test' })).not.toBeNull();
    expect(createDiplomaAnalyzerFromEnv({ ...geminiEnvSchema.parse({}), NODE_ENV: 'production' })).toBeNull();
    expect(createDiplomaAnalyzerFromEnv({ ...geminiEnvSchema.parse({ GEMINI_API_KEY: API_KEY }), NODE_ENV: 'production' })).not.toBeNull();
  });
});
