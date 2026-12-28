import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import type { MemberState } from './players-api';
import type { ErrorCode } from '@tournaments/server/lib/errors';

/** One row of the preview, as the server classifies it (REG-007 AC2). No contact data is ever in a row. */
export type ImportRowStatus = 'valid' | 'invalid' | 'possible_duplicate';

export interface ImportPreviewRow {
  rowNumber: number;
  name: string;
  age: number | null;
  ageText?: string;
  sex: string | null;
  status: ImportRowStatus;
  reason?: string;
  matchesPlayerId?: string;
  matchesRowNumber?: number;
  /**
   * REG-007 item 4, ADM-019 item 2: the optional fourth cell "Klub" (`áno`/`ano`, empty or missing is `nie`). Absent
   * from an older answer, which reads as not marked; an unknown value makes the row invalid (`CLUB_INVALID`).
   */
  clubPlayer?: boolean;
  /** ADM-022 item 7: the same cell as a state; it also accepts `sstz`. */
  memberState?: MemberState;
  /** REG-007 item 6: the optional fifth cell, the nickname, or null; absent from an older answer. */
  nickname?: string | null;
}

/** What a save came to: counts, and the rows not imported with their reason codes (no names). */
export interface ImportResult {
  importedCount: number;
  duplicateCount: number;
  waitlistedCount: number;
  errors: Array<{ rowNumber: number; reason: string }>;
}

/** The body the import routes take: the text as the admin pasted or chose it, and the one parent confirmation. */
export interface ImportInput {
  content: string;
  parentConfirmed: boolean;
}

/** Classifies every row, saving nothing (`POST /api/admin/players/import/preview`). */
export async function previewImport(input: ImportInput): Promise<ImportPreviewRow[]> {
  const res = await api.api.admin.players.import.preview.$post({ json: input });
  const body: unknown = await res.json();
  if (!(typeof body === 'object' && body !== null && 'rows' in body)) {
    const failure = body as { code?: string; field?: string };
    throw new RpcError(res.status, (failure.code ?? 'INTERNAL_ERROR') as ErrorCode, failure.field);
  }
  return (body as { rows: ImportPreviewRow[] }).rows;
}

/**
 * Saves the import in one transaction (`POST /api/admin/players/import/execute`). The request id comes from the RPC
 * client: the same import sent again after a lost answer keeps its id, so the server saves it once.
 */
export async function executeImport(input: ImportInput): Promise<ImportResult> {
  const res = await api.api.admin.players.import.execute.$post({ json: input });
  const body: unknown = await res.json();
  if (!(typeof body === 'object' && body !== null && 'importedCount' in body)) {
    const failure = body as { code?: string; field?: string };
    throw new RpcError(res.status, (failure.code ?? 'INTERNAL_ERROR') as ErrorCode, failure.field);
  }
  return body as ImportResult;
}
