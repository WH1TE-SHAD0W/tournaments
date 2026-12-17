import { api } from '@/lib/api';
import type { AcceptAssignment, SplitPlayer, SuggestionReply } from './split-model';

/**
 * The divisions router is mounted under the admin API but not chained, so its suggestion routes are typed here by hand
 * (as in divisions-api.ts). The calls still go through the typed client, so the request id header and the errors apply.
 */
interface SuggestionRoutes {
  suggestion: {
    $get: () => Promise<Response>;
    accept: { $post: (args: { json: unknown }) => Promise<Response> };
  };
}
const suggestionRoutes = (api.api.admin as unknown as { divisions: SuggestionRoutes }).divisions;

/** The suggestion cache keys start with `admin` (sign-out drops them) and `admin/divisions`, so a division change refreshes them. */
export const splitKey = (...parts: readonly string[]) => ['admin', 'divisions', 'split', ...parts] as const;

/** What `POST /api/admin/divisions/suggestion/accept` answers (DIV-002 AC2-3). */
export interface AcceptReply {
  assignedCount: number;
  manualCount: number;
  skippedManual: string[];
  assignments: Array<{ playerId: string; divisionId: string | null; manual: boolean }>;
}

/** DIV-002 AC1: the suggestion for the players without a division (the server's default; no other mode is offered). */
export async function fetchSuggestion(): Promise<SuggestionReply> {
  const res = await suggestionRoutes.suggestion.$get();
  return (await res.json()) as unknown as SuggestionReply;
}

/** The players with the fields the review needs. Phone and e-mail are not kept here. */
export async function fetchSplitPlayers(): Promise<SplitPlayer[]> {
  const res = await api.api.admin.players.$get({ query: {} });
  const body = (await res.json()) as unknown as { players: SplitPlayer[] };
  return body.players.map((p) => ({
    id: p.id,
    name: p.name,
    age: p.age,
    sex: p.sex,
    status: p.status,
    divisionId: p.divisionId,
    divisionManual: p.divisionManual,
  }));
}

/**
 * DIV-002 AC2-3: sends exactly the assignments the admin saw in the review. The server skips a player moved by hand
 * (`skippedManual`) and never overwrites them. The request id is made by the typed client (same content, same id).
 */
export async function acceptSuggestion(assignments: AcceptAssignment[]): Promise<AcceptReply> {
  const res = await suggestionRoutes.suggestion.accept.$post({ json: { assignments } });
  return (await res.json()) as unknown as AcceptReply;
}
