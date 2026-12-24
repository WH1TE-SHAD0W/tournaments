import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { adminKey, adminRequest } from '../admin/admin-api';

/** The match as the editor reads it (`GET /api/admin/t/:tournamentId/matches/:id`, ADM-006, #427). */
export interface EditableMatch {
  id: string;
  version: number;
  stage: 'group' | 'playoff' | 'decider';
  status: string;
  bestOf: number;
  playerA: { id: string; name: string; nickname?: string | null } | null;
  playerB: { id: string; name: string; nickname?: string | null } | null;
  winner: 'A' | 'B' | null;
  sets: SetScore[];
}
export type SetScore = { pointsA: number; pointsB: number };
export type EditStatus = 'completed' | 'walkover' | 'retired';
export interface EditBody {
  version: number;
  status: EditStatus;
  winner?: 'A' | 'B';
  sets: SetScore[];
  confirm?: boolean;
}

type PlayerBrief = { playerId: string; name: string; nickname?: string | null };
/** A later bracket match the change touches (BRK-005 item 3): which slot changes, from whom to whom. */
export interface BracketEffect {
  matchId: string;
  round: number;
  status: string;
  completed: boolean;
  changes: Array<{ slot: 'A' | 'B'; before: PlayerBrief | null; after: PlayerBrief | null }>;
}
/** The server's knock-on preview (ADM-006 item 2, SCO-012 item 3, #415). */
export interface KnockOnPreview {
  advancesChange: boolean;
  needsReset: boolean;
  standings: Array<{ groupId: string; groupName: string; before: PlayerBrief[]; after: PlayerBrief[] }>;
  qualifiers: { added: PlayerBrief[]; removed: PlayerBrief[]; seedsChanged: boolean; tieChanged?: boolean };
  bracket: { notStarted: BracketEffect[]; started: BracketEffect[] };
}

type Post = { $post: (args: { param: { id: string }; json: EditBody }) => Promise<Response> };
interface MatchRoutes {
  ':id': { $get: (args: { param: { id: string } }) => Promise<Response>; edit: Post & { preview: Post } };
}
/** The admin matches router is typed here, like the takeover route (control-room/admin-takeover-api.ts). */
const routes = () => (api.api.admin as unknown as { matches: MatchRoutes }).matches[':id'];

export const matchEditorKey = (matchId: string) => adminKey('match-editor', matchId);

export function fetchEditableMatch(queryClient: QueryClient, matchId: string): Promise<EditableMatch> {
  return adminRequest(queryClient, async () => ((await (await routes().$get({ param: { id: matchId } })).json()) as { match: EditableMatch }).match);
}

/** Sets the result (ADM-006 items 1 and 3); the typed client sends the request id and repeats it after no answer. */
export function saveMatchEdit(queryClient: QueryClient, matchId: string, body: EditBody): Promise<{ edit: { version: number } }> {
  return adminRequest(queryClient, async () => (await (await routes().edit.$post({ param: { id: matchId }, json: body })).json()) as { edit: { version: number } });
}

/** What the edit would change, before it is made (ADM-006 item 2). Writes nothing. */
export function previewMatchEdit(queryClient: QueryClient, matchId: string, body: EditBody): Promise<KnockOnPreview> {
  return adminRequest(queryClient, async () => ((await (await routes().edit.preview.$post({ param: { id: matchId }, json: body })).json()) as { preview: KnockOnPreview }).preview);
}
