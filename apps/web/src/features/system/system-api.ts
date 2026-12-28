import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { createTypedApiClient } from '@/lib/rpc';
import { adminKey, adminRequest } from '../admin/admin-api';
import { filenameOf, type ServerFile } from '../exports/exports-api';

/** Cache key under `adminKey()`, so a sign-out drops it. */
export const SYSTEM_KEY = adminKey('system');

/** One export or import of the database (ADM-023 item 7): who, when and the size, nothing else. */
export interface CopyEntry {
  id: string;
  kind: 'export' | 'import';
  at: string;
  who: string;
  sizeBytes: number | null;
}

export interface SystemStatus {
  entries: CopyEntry[];
  matchesInPlay: number;
  maxImportBytes: number;
}

/** What an import answers: the matches that were being played when the copy was made run again. */
export interface ImportResult {
  sizeBytes: number;
  matchesInPlay: number;
}

/**
 * A copy may wait for an import, and an import may take 80 s (ADM-023 Default); Cloudflare gives up after 100 s. So
 * these two requests wait longer than the shared client's 20 s. An import's time also holds the upload, which a slow line needs
 * minutes for.
 */
const exportApi = createTypedApiClient('', { timeoutMs: 110_000 }).client;
const importApi = createTypedApiClient('', { timeoutMs: 15 * 60_000 }).client;

export function fetchSystemStatus(queryClient: QueryClient): Promise<SystemStatus> {
  return adminRequest(queryClient, async () => (await api.api.admin.system.$get()).json());
}

/** ADM-023 item 2: a fresh full copy of the database. */
export function downloadCopy(queryClient: QueryClient): Promise<ServerFile> {
  return adminRequest(queryClient, async () => {
    const res = await exportApi.api.admin.system.export.$post();
    return { blob: await res.blob(), filename: filenameOf(res, 'choppa.dump') };
  });
}

/**
 * ADM-023 item 3: replaces the database by `file`. The caller keeps `requestId` for as long as the outcome is unknown, so
 * sending the same file again after a lost answer gets the first answer and imports once.
 */
export function importCopy(queryClient: QueryClient, file: File, requestId: string): Promise<ImportResult> {
  return adminRequest(queryClient, async () => {
    const res = await importApi.api.admin.system.import.$post(undefined, {
      init: { body: file, headers: { 'Content-Type': 'application/octet-stream', 'X-Request-ID': requestId } },
    });
    return (await res.json()) as ImportResult;
  });
}
