import type { PublicBracket, PublicBracketMatch } from '../../../../../server/src/modules/public/schemas';
import { api } from '@/lib/api';

/** The public bracket shapes (DSH-005, PLT-002, PRV-001): names, results, statuses, table labels and links only. */
export type { PublicBracket, PublicBracketMatch };
export type PublicBracketDivision = PublicBracket['divisions'][number];

/** `GET /api/public/bracket` (#423): every division's rounds in drawing order and its third-place match. */
export async function fetchBracket(signal?: AbortSignal): Promise<PublicBracket> {
  const res = await api.api.public.bracket.$get({ query: {} }, { init: { signal } });
  if (!res.ok) throw new Error('bracket');
  return (await res.json()) as PublicBracket;
}
