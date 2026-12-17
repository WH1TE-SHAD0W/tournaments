import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * Export labels live in `apps/web/src/locales/<language>/exports.json` (I18N-001 AC4, ADR 0008),
 * never in server code. In dev and tests they are read from the web sources; in production
 * `scripts/copy-locales.mjs` copies them to `dist/locales/<language>/exports.json` after tsc.
 */
const stageKeys = ['group', 'playoff', 'decider'] as const;
const statusKeys = ['scheduled', 'called', 'in_play', 'completed', 'walkover', 'retired', 'cancelled'] as const;
const headerKeys = [
  'division', 'stage', 'group', 'round', 'playerA', 'playerB', 'setsWonA', 'setsWonB', 'points', 'status', 'winner', 'table',
] as const;

const text = z.string().min(1);

export const exportLabelsFileSchema = z.object({
  exports: z.object({
    matches: z.object({
      filename: z.string().regex(/^[A-Za-z0-9_-]+\.csv$/),
      headers: z.object(Object.fromEntries(headerKeys.map((k) => [k, text])) as Record<(typeof headerKeys)[number], typeof text>),
      stage: z.object(Object.fromEntries(stageKeys.map((k) => [k, text])) as Record<(typeof stageKeys)[number], typeof text>),
      status: z.object(Object.fromEntries(statusKeys.map((k) => [k, text])) as Record<(typeof statusKeys)[number], typeof text>),
      setInProgress: text,
    }),
  }),
});

export type MatchesExportLabels = z.infer<typeof exportLabelsFileSchema>['exports']['matches'];
export const matchesHeaderOrder = headerKeys;

const here = dirname(fileURLToPath(import.meta.url));
const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const cache = new Map<string, MatchesExportLabels>();

/** Candidate roots: `dist/locales` (production copy), then the web sources (dev, tests). */
function localeRoots(): string[] {
  return [join(here, '..', '..', 'locales'), join(here, '..', '..', '..', '..', 'web', 'src', 'locales')];
}

export function loadMatchesExportLabels(language: string): MatchesExportLabels {
  const cached = cache.get(language);
  if (cached) return cached;
  if (!LANGUAGE_CODE.test(language)) {
    throw new Error(`Invalid export language code: ${language}`);
  }
  const file = localeRoots()
    .map((root) => join(root, language, 'exports.json'))
    .find((candidate) => existsSync(candidate));
  if (!file) {
    throw new Error(`Export labels file not found: locales/${language}/exports.json`);
  }
  const parsed = exportLabelsFileSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    const where = parsed.error.issues[0]?.path.join('.') ?? '';
    throw new Error(`Export labels file locales/${language}/exports.json is invalid at ${where}`);
  }
  cache.set(language, parsed.data.exports.matches);
  return parsed.data.exports.matches;
}
