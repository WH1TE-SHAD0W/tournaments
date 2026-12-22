import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import { adminKey } from '../admin/admin-api';
import { fetchPlayers, type AdminPlayer } from '../players/players-api';
import { playerNameText } from '@/lib/player-name';

/** Entries per page (the server's default, ADM-005 AC2). */
export const AUDIT_PAGE_SIZE = 50;

/** The filters of the log (ADM-005 AC2): exact match on the match id, the player id and the kind. */
export interface AuditFilter {
  matchId?: string;
  playerId?: string;
  kind?: string;
}

/** One entry as `GET /api/admin/audit` answers it. `before` and `after` are not read by this screen. */
export interface AuditEntry {
  id: string;
  who: string;
  what: string;
  matchId: string | null;
  playerId: string | null;
  createdAt: string;
}

export interface AuditPage {
  entries: AuditEntry[];
  total: number;
  limit: number;
  offset: number;
}

/** A match in the match filter: its id and a label of its two players and division. */
export interface AuditMatchOption {
  id: string;
  label: string;
}

/** Cache keys under `adminKey()`, so a sign-out drops them with the other admin answers. */
export const auditKey = (filter: AuditFilter, offset: number) =>
  [...adminKey('audit', 'list'), filter, offset] as const;
export const auditMatchesKey = () => adminKey('audit', 'matches');
export const auditPlayersKey = () => adminKey('audit', 'players');

/** One page of the log, newest first (the server orders it). Empty filters are left out of the request. */
export async function fetchAuditPage(filter: AuditFilter, offset: number): Promise<AuditPage> {
  const query: Record<string, string> = { limit: String(AUDIT_PAGE_SIZE), offset: String(offset) };
  if (filter.matchId) query.matchId = filter.matchId;
  if (filter.playerId) query.playerId = filter.playerId;
  if (filter.kind) query.kind = filter.kind;
  const res = await api.api.admin.audit.$get({ query });
  const body = await res.json();
  // A non-2xx answer was already thrown as RpcError by the RPC client (lib/rpc.ts).
  return { entries: body.entries, total: body.total, limit: body.limit, offset: body.offset };
}

/**
 * The matches for the match filter. Reads the console's matches list (real names, nicknames and results, REG-008
 * item 6) page by page, up to its total.
 */
export async function fetchMatchOptions(): Promise<AuditMatchOption[]> {
  const options: AuditMatchOption[] = [];
  let offset = 0;
  for (;;) {
    const res = await api.api.admin.play.matches.$get({
      query: { limit: '100', offset: String(offset) },
    });
    const body = await res.json();
    if (!('matches' in body)) throw new RpcError(res.status, body.code, body.field);
    for (const match of body.matches) {
      const a = match.playerA ? playerNameText(match.playerA) : '—';
      const b = match.playerB ? playerNameText(match.playerB) : '—';
      options.push({ id: match.id, label: `${match.divisionName}: ${a} – ${b}` });
    }
    offset += body.matches.length;
    if (body.matches.length === 0 || offset >= body.total) return options;
  }
}

/** Every player, for the player filter and the names in the rows (the admin list, with all statuses). */
export async function fetchPlayerOptions(): Promise<AdminPlayer[]> {
  return fetchPlayers({});
}
