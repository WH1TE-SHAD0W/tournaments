import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { AppError, ERROR_CODES, errorResponse } from '../../../lib/errors.js';
import type { TournamentEnv } from '../../../lib/tournament-access.js';
import type { Db } from '../../../lib/db.js';
import { answerInTransaction, createIdempotencyMiddleware } from '../../idempotency/service.js';
import { DIPLOMA_MAX_BYTES } from './diploma-file.js';
import { DIPLOMA_PLACES, type DiplomaPlaceNumber } from './places.js';
import {
  PLACE_FIELDS,
  afterSave,
  checkDiplomaUpload,
  deleteDiplomaFiles,
  deleteDiplomaTemplateWithAudit,
  openDraftForSave,
  publicPlaces,
  readDiplomaTemplate,
  renderDraftPreview,
  renderSavedPreview,
  saveDiplomaDraft,
  type DiplomaTemplateDeps,
} from './template-service.js';

const draftBodySchema = z.object({ draft: z.string().min(1).max(16_384) }).strict();

/** The three files and the multipart overhead; a larger body is refused before it is read. */
const MAX_UPLOAD_BYTES = 3 * DIPLOMA_MAX_BYTES + 512 * 1024;

const who = (c: Context<TournamentEnv>): string => c.get('user').email;

function refusal(c: Context, err: unknown) {
  if (err instanceof AppError) return errorResponse(c, err.status, err.code, err.field);
  throw err;
}

function pdf(c: Context, body: Uint8Array, filename: string) {
  return c.body(new Uint8Array(body), 200, {
    'Content-Type': 'application/pdf',
    // ADM-015 item 9: never shown inline from the app's origin; the console opens it as a blob.
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
}

async function readDraft(c: Context): Promise<string> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'draft');
  }
  const parsed = draftBodySchema.safeParse(body);
  if (!parsed.success) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'draft');
  return parsed.data.draft;
}

/**
 * ADM-015 items 1, 4, 6 and 7, ADM-017 item 3: `/api/admin/t/:tournamentId/diploma-template`, behind the console
 * session and `requireTournamentAccess` (the owner or a platform admin; another organiser `403`). Codes only,
 * never prose; every write carries a request id (PLT-001) and its audit entry commits with it.
 *
 * - `GET /` the template's places (no storage keys) or `{ template: null }`.
 * - `POST /check` multipart `place1`, `place2`, `place3`: checks and analyses, stores the files, answers a draft.
 * - `POST /preview` `{ draft }`: the three diplomas with the sample name, before saving (PDF).
 * - `PUT /` `{ draft }`: saves (or replaces) the template.
 * - `GET /preview.pdf`: the saved template with the sample name.
 * - `DELETE /`: deletes the template and its files.
 */
export function createDiplomaTemplateRoutes(db: Db, deps: DiplomaTemplateDeps) {
  const idempotency = createIdempotencyMiddleware(db);
  const tournamentId = (c: Context<TournamentEnv>) => c.get('tournament').id;

  return new Hono<TournamentEnv>()
    .get('/', async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await readDiplomaTemplate(db, tournamentId(c)), 200);
    })
    .post(
      '/check',
      bodyLimit({ maxSize: MAX_UPLOAD_BYTES, onError: (c) => errorResponse(c, 400, ERROR_CODES.DIPLOMA_FILE_INVALID) }),
      idempotency,
      async (c) => {
        try {
          let form: Record<string, unknown>;
          try {
            form = await c.req.parseBody();
          } catch {
            throw new AppError(400, ERROR_CODES.VALIDATION_ERROR);
          }
          const files = {} as Record<DiplomaPlaceNumber, Uint8Array>;
          for (const place of DIPLOMA_PLACES) {
            const field = PLACE_FIELDS[place];
            const value = form[field];
            if (!(value instanceof File)) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, field);
            if (value.size > DIPLOMA_MAX_BYTES) throw new AppError(400, ERROR_CODES.DIPLOMA_FILE_INVALID, field);
            files[place] = new Uint8Array(await value.arrayBuffer());
          }
          return c.json(await checkDiplomaUpload(db, tournamentId(c), files, deps), 200);
        } catch (err) {
          return refusal(c, err);
        }
      },
    )
    .post('/preview', async (c) => {
      try {
        const body = await renderDraftPreview(tournamentId(c), await readDraft(c), deps);
        return pdf(c, body, 'diplom-ukazka.pdf');
      } catch (err) {
        return refusal(c, err);
      }
    })
    .get('/preview.pdf', async (c) => {
      try {
        return pdf(c, await renderSavedPreview(db, tournamentId(c), deps), 'diplom-ukazka.pdf');
      } catch (err) {
        return refusal(c, err);
      }
    })
    .put('/', idempotency, async (c) => {
      try {
        const places = await openDraftForSave(tournamentId(c), await readDraft(c), deps);
        let stale: string[] = [];
        const out = await answerInTransaction(
          c,
          db,
          200,
          async (tx) => {
            const result = await saveDiplomaDraft(tx, tournamentId(c), places, who(c));
            stale = result.stale;
            return result.saved;
          },
          (saved) => ({ template: { places: publicPlaces(saved.places), updatedAt: saved.updatedAt.toISOString() } }),
        );
        await afterSave(db, tournamentId(c), deps, stale);
        return c.json(out.body, out.status);
      } catch (err) {
        return refusal(c, err);
      }
    })
    .delete('/', idempotency, async (c) => {
      try {
        const out = await answerInTransaction(
          c,
          db,
          200,
          (tx) => deleteDiplomaTemplateWithAudit(tx, tournamentId(c), who(c)),
          () => ({ deleted: true as const }),
        );
        await deleteDiplomaFiles(deps.store, tournamentId(c));
        return c.json(out.body, out.status);
      } catch (err) {
        return refusal(c, err);
      }
    });
}
