import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * Labels of the division exports (ADM-007, ADM-008, I18N-003 item 2). They live with the matches export's labels in
 * `apps/web/src/locales/<language>/exports.json` (I18N-001 AC4), never in server code; in production
 * `scripts/copy-locales.mjs` copies that file to `dist/locales/<language>/exports.json`.
 */
const text = z.string().min(1);
/** A file name without extension: ASCII only, so every browser and OS keeps it as it is. */
const baseName = z.string().regex(/^[A-Za-z0-9_-]+$/);

const labelsSchema = z.object({
  exports: z.object({
    placings: z.object({
      filename: baseName,
      headers: z.object({ division: text, place: text, name: text }),
    }),
    document: z.object({ brand: text }),
    results: z.object({
      filename: baseName,
      title: text,
      placingsHeading: text,
      headers: z.object({ place: text, name: text }),
      /** The place as shown, with `{{place}}` (Slovak ordinal "1."). */
      place: text,
    }),
    diplomas: z.object({
      filename: baseName,
      title: text,
      /** The placing line, with `{{place}}` ("za 1. miesto"). */
      place: text,
      /** The division line, with `{{division}}` ("v kategórii Ženy"). */
      division: text,
    }),
  }),
});

export type DivisionExportLabels = z.infer<typeof labelsSchema>['exports'];

const here = dirname(fileURLToPath(import.meta.url));
const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const cache = new Map<string, DivisionExportLabels>();

/** Candidate roots: `dist/locales` (production copy), then the web sources (dev, tests). */
function localeRoots(): string[] {
  return [join(here, '..', '..', 'locales'), join(here, '..', '..', '..', '..', 'web', 'src', 'locales')];
}

export function loadDivisionExportLabels(language: string): DivisionExportLabels {
  const cached = cache.get(language);
  if (cached) return cached;
  if (!LANGUAGE_CODE.test(language)) throw new Error(`Invalid export language code: ${language}`);
  const file = localeRoots()
    .map((root) => join(root, language, 'exports.json'))
    .find((candidate) => existsSync(candidate));
  if (!file) throw new Error(`Export labels file not found: locales/${language}/exports.json`);
  const parsed = labelsSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    const where = parsed.error.issues[0]?.path.join('.') ?? '';
    throw new Error(`Export labels file locales/${language}/exports.json is invalid at ${where}`);
  }
  cache.set(language, parsed.data.exports);
  return parsed.data.exports;
}
