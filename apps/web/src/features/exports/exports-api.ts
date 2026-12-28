import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import { adminKey, adminRequest } from '../admin/admin-api';
import { listedDivisions } from '../divisions/divisions-model';

/** A division as the export screen needs it: its id and its public name. */
export interface ExportDivision {
  id: string;
  name: string;
}

/**
 * Where a division's final placings stand (BRK-006, `GET /api/admin/playoffs/:divisionId/placings`). The server
 * builds the placings CSV, the results PDF and the diplomas only when they are `fixed` or `completed`
 * (409 `INVALID_STATE` before), so the screen offers the files only then.
 */
export type PlacingsStatus = 'no_bracket' | 'waiting' | 'fixed' | 'completed';

/** True when the server can build the division's files (ADM-007 items 1 and 2, ADM-008). */
export const placingsReady = (status: PlacingsStatus | undefined) => status === 'fixed' || status === 'completed';

/** The division files the server builds (`apps/server/src/modules/exports/routes.ts`). */
export type DivisionFile = 'placings' | 'results' | 'diplomas';

/** Cache keys under `adminKey()`, so a sign-out drops them with the other admin answers. */
export const exportDivisionsKey = () => adminKey('exports', 'divisions');
export const exportPlacingsKey = (divisionId: string) => adminKey('exports', 'placings', divisionId);

/** The tournament's divisions, from the admin divisions list. */
export function fetchExportDivisions(queryClient: QueryClient): Promise<ExportDivision[]> {
  return adminRequest(queryClient, async () => {
    const list = await (await api.api.admin.divisions.$get()).json();
    // DIV-015 item 8: both pools, in order, an SSTZ category named with its pool.
    return listedDivisions(list).map((division) => ({ id: division.id, name: division.name }));
  });
}

/**
 * The playoffs router adds its routes one by one, so they are not in the typed client's type (as in
 * `playoffs/playoffs-api.ts`); the call still goes through the typed client and its error handling.
 */
type PlacingsRoute = { $get: (args: { param: { divisionId: string } }) => Promise<Response> };
const placingsRoute = () =>
  (api.api.admin as unknown as { playoffs: Record<':divisionId', { placings: PlacingsRoute }> }).playoffs[':divisionId']
    .placings;

/** The state of one division's final placings (names are not read here). */
export function fetchPlacingsStatus(queryClient: QueryClient, divisionId: string): Promise<PlacingsStatus> {
  return adminRequest(queryClient, async () => {
    const res = await placingsRoute().$get({ param: { divisionId } });
    const body: unknown = await res.json().catch(() => null);
    const status = (body as { status?: unknown } | null)?.status;
    if (status === 'no_bracket' || status === 'waiting' || status === 'fixed' || status === 'completed') return status;
    // A broken answer is an error, never "no placings".
    throw new RpcError(500, 'INTERNAL_ERROR');
  });
}

/** A file as the server sent it: its bytes and the name from `Content-Disposition`. */
export interface ServerFile {
  blob: Blob;
  filename: string;
}

/** The file name the server chose (`attachment; filename="…"`), or the fallback when it is missing. */
export function filenameOf(res: Response, fallback: string): string {
  const header = res.headers.get('Content-Disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(header);
  return match?.[1] ?? fallback;
}

/** ADM-007 item 1: the CSV of all matches (`GET /api/admin/export/matches.csv`). */
export function fetchMatchesCsv(queryClient: QueryClient): Promise<ServerFile> {
  return adminRequest(queryClient, async () => {
    const res = await api.api.admin.export['matches.csv'].$get();
    return { blob: await res.blob(), filename: filenameOf(res, 'zapasy.csv') };
  });
}

/**
 * One division's file: the placings CSV (ADM-007 item 1), the results PDF (ADM-007 item 2) or the diplomas PDF of its
 * top three (ADM-008), all built by the server from the database. Refusals arrive as `RpcError` codes.
 */
export function fetchDivisionFile(queryClient: QueryClient, divisionId: string, file: DivisionFile): Promise<ServerFile> {
  return adminRequest(queryClient, async () => {
    const division = api.api.admin.export.divisions[':divisionId'];
    const param = { param: { divisionId } };
    const res =
      file === 'placings'
        ? await division['placings.csv'].$get(param)
        : file === 'results'
          ? await division['results.pdf'].$get(param)
          : await division['diplomas.pdf'].$get(param);
    const fallback = file === 'placings' ? 'umiestnenia.csv' : file === 'results' ? 'vysledky.pdf' : 'diplomy.pdf';
    return { blob: await res.blob(), filename: filenameOf(res, fallback) };
  });
}

/** Save a file the server sent: a link to its bytes with the server's file name, clicked once. */
export function saveFile(file: ServerFile): void {
  const url = URL.createObjectURL(file.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  // The browser has taken the bytes once the click is handled; free them a little later.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * ADM-008, ADM-015 item 6: show a PDF the server built (the diplomas, a template's preview), in a new tab, where the browser's viewer prints it. The tab is
 * opened before the request (inside the click) so a pop-up blocker lets it through; if the browser still refuses it,
 * the file is saved instead. On a refusal the empty tab is closed again.
 */
export async function openForPrinting(load: () => Promise<ServerFile>): Promise<'opened' | 'saved'> {
  const tab = window.open('', '_blank');
  let file: ServerFile;
  try {
    file = await load();
  } catch (error) {
    tab?.close();
    throw error;
  }
  if (!tab) {
    saveFile(file);
    return 'saved';
  }
  const url = URL.createObjectURL(file.blob);
  tab.location.href = url;
  // The tab keeps the document it loaded; free the bytes once it has had time to read them.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'opened';
}
