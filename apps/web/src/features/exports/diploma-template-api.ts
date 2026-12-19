import type { QueryClient } from '@tanstack/react-query';
import type { ErrorCode } from '@tournaments/server/lib/errors';
import { api } from '@/lib/api';
import { RpcError, createTypedApiClient } from '@/lib/rpc';
import { adminKey, adminRequest } from '../admin/admin-api';
import { filenameOf, type ServerFile } from './exports-api';

/** The three places of a template and the upload fields the server reads for them (ADM-015 item 1). */
export const DIPLOMA_PLACES = [1, 2, 3] as const;
export type DiplomaPlace = (typeof DIPLOMA_PLACES)[number];
export const placeField = (place: DiplomaPlace) => `place${place}` as const;

/** ADM-015 item 2: the largest file the server takes; a larger one is refused here before it is sent. */
export const DIPLOMA_MAX_BYTES = 10 * 1024 * 1024;
/** What the file picker offers; the server still checks the type by the file's content. */
export const DIPLOMA_ACCEPT = 'image/png,image/jpeg,application/pdf,.png,.jpg,.jpeg,.pdf';

/** The saved template as the console reads it: when it was saved (no storage keys, no file URLs). */
export interface SavedDiplomaTemplate {
  updatedAt: string;
}

/** A checked upload, not saved yet: the server's signed draft and when it stops being accepted. */
export interface DiplomaDraft {
  draft: string;
  expiresAt: string;
}

/** Under `adminKey()`, so a sign-out drops it with the other admin answers. */
export const diplomaTemplateKey = (tournamentId: string) => adminKey('exports', 'diploma-template', tournamentId);

/**
 * Checking runs the analyser once per file, up to 30 seconds each, one after the other (ADM-015 items 3 and 8), so the
 * upload waits longer than the client's usual 20 seconds. It still goes through the same client and its error handling.
 */
const CHECK_TIMEOUT_MS = 150_000;
const uploadApi = createTypedApiClient('', { timeoutMs: CHECK_TIMEOUT_MS }).client;

const route = () => api.api.admin.t[':tournamentId']['diploma-template'];
const param = (tournamentId: string) => ({ param: { tournamentId } });

/** The routes read their JSON body themselves (no validator in the typed client), so it is sent as the request's body. */
const jsonBody = (body: unknown) => ({ init: { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } });

async function readOrThrow(res: Response): Promise<unknown> {
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const failure = (body ?? {}) as { code?: ErrorCode; field?: string };
    throw new RpcError(res.status, failure.code ?? 'INTERNAL_ERROR', failure.field);
  }
  return body;
}

/** The saved template from an answer `{ template }`; a broken answer is an error, never "no template". */
function templateOf(body: unknown): SavedDiplomaTemplate | null {
  if (!body || typeof body !== 'object' || !('template' in body)) throw new RpcError(500, 'INTERNAL_ERROR');
  const template = (body as { template: unknown }).template;
  if (template === null) return null;
  const updatedAt = (template as { updatedAt?: unknown } | null)?.updatedAt;
  if (typeof updatedAt !== 'string') throw new RpcError(500, 'INTERNAL_ERROR');
  return { updatedAt };
}

/** ADM-015 item 1: the tournament's template, or null when it has none. */
export function fetchDiplomaTemplate(queryClient: QueryClient, tournamentId: string): Promise<SavedDiplomaTemplate | null> {
  return adminRequest(queryClient, async () => templateOf(await readOrThrow(await route().$get(param(tournamentId)))));
}

/**
 * ADM-015 items 1 to 4: sends the three files as `place1`, `place2`, `place3`; the server checks and analyses them and
 * answers a draft. A refusal names the file (`field`) when it is about one; the RPC client adds the request id.
 */
export function checkDiplomaFiles(
  queryClient: QueryClient,
  tournamentId: string,
  files: Record<DiplomaPlace, File>,
): Promise<DiplomaDraft> {
  return adminRequest(queryClient, async () => {
    const form = new FormData();
    for (const place of DIPLOMA_PLACES) form.append(placeField(place), files[place]);
    const res = await uploadApi.api.admin.t[':tournamentId']['diploma-template'].check.$post(param(tournamentId), {
      init: { body: form },
    });
    const body = (await readOrThrow(res)) as Partial<DiplomaDraft> | null;
    if (typeof body?.draft !== 'string' || typeof body.expiresAt !== 'string') throw new RpcError(500, 'INTERNAL_ERROR');
    return { draft: body.draft, expiresAt: body.expiresAt };
  });
}

async function pdfOf(res: Response): Promise<ServerFile> {
  if (!res.ok) await readOrThrow(res);
  return { blob: await res.blob(), filename: filenameOf(res, 'diplom-ukazka.pdf') };
}

/** ADM-015 item 6: the three checked diplomas with the sample name, before saving (a PDF, never a server URL). */
export function fetchDraftPreview(queryClient: QueryClient, tournamentId: string, draft: string): Promise<ServerFile> {
  return adminRequest(queryClient, async () => pdfOf(await route().preview.$post(param(tournamentId), jsonBody({ draft }))));
}

/** ADM-015 item 6: the saved template with the sample name. */
export function fetchSavedPreview(queryClient: QueryClient, tournamentId: string): Promise<ServerFile> {
  return adminRequest(queryClient, async () => pdfOf(await route()['preview.pdf'].$get(param(tournamentId))));
}

/** ADM-015 item 1: saves the checked draft, replacing any saved template. */
export function saveDiplomaDraft(queryClient: QueryClient, tournamentId: string, draft: string): Promise<SavedDiplomaTemplate | null> {
  return adminRequest(queryClient, async () =>
    templateOf(await readOrThrow(await route().$put(param(tournamentId), jsonBody({ draft })))),
  );
}

/** ADM-015 item 1: deletes the template and its files. */
export function deleteDiplomaTemplate(queryClient: QueryClient, tournamentId: string): Promise<void> {
  return adminRequest(queryClient, async () => {
    const body = (await readOrThrow(await route().$delete(param(tournamentId)))) as { deleted?: unknown } | null;
    if (body?.deleted !== true) throw new RpcError(500, 'INTERNAL_ERROR');
  });
}
