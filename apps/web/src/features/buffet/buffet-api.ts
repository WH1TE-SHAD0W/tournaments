import { api } from '@/lib/api';
import { getDeviceId } from '@/lib/device';
import { clearPinSession, markPinSession } from '@/lib/pin-session-marker';

/**
 * One row of the buffet table (BUF-004 item 1, BUF-007 item 2): the id, full name, nickname and the servings only.
 * `receivedTimes` holds every serving's time, oldest first; `receivedAt` is the latest one, or null.
 */
export interface BuffetPlayer {
  id: string;
  name: string;
  /** REG-008 item 6: null or absent when the player has none. */
  nickname?: string | null;
  received: boolean;
  receivedAt: string | null;
  receivedTimes: string[];
}

export const buffetKeys = {
  all: (tournamentId: string) => ['buffet', tournamentId] as const,
  session: (tournamentId: string) => ['buffet', tournamentId, 'session'] as const,
  players: (tournamentId: string, q: string) => ['buffet', tournamentId, 'players', q] as const,
};

const route = () => api.api.buffet.t[':tournamentId'];
/**
 * The server checks these routes with `validateRequest`, which does not pass its input types on to the client, so the
 * typed client is given the `json` / `query` part through this cast; the client still sends them as usual.
 */
type ParamOnly = { param: { tournamentId: string } };
const withInput = (input: ParamOnly & { json?: unknown; query?: Record<string, string> }) => input as ParamOnly;
const deviceHeaders = () => ({ 'X-Device-Id': getDeviceId() });

/** BUF-002: who is signed in to this tournament's buffet (the typed name), or a `401` RpcError without a session. */
export async function fetchBuffetSession(tournamentId: string): Promise<{ name: string }> {
  const res = await route().session.$get({ param: { tournamentId } });
  const body = (await res.json()) as { name: string };
  return { name: body.name };
}

/** BUF-002 item 1: the PIN plus the typed name; a wrong PIN is a `401`, too many a `429` (RpcError). */
export async function signInBuffet(tournamentId: string, input: { pin: string; name: string }): Promise<void> {
  await route().signin.$post(withInput({ param: { tournamentId }, json: input }), { headers: deviceHeaders() });
  // DSH-012 item 8: this browser now holds a buffet session of this tournament (it replaces a referee one, BUF-011).
  markPinSession(tournamentId, 'buffet');
}

/** Ends this browser's buffet session. A failure throws and leaves the session and its note as they were. */
export async function signOutBuffet(tournamentId: string): Promise<void> {
  const res = await route().signout.$post({ param: { tournamentId } });
  // A page of the venue's Wi-Fi may answer 200 too: only the server's own answer is a sign-out (DSH-015 item 5).
  if ((await res.json()).success !== true) throw new Error('sign-out not confirmed');
  clearPinSession(tournamentId, 'buffet');
}

/** BUF-004: every listed player with all serving times, Slovak order; `q` is matched ignoring diacritics on the server. */
export async function fetchBuffetPlayers(tournamentId: string, q: string, signal?: AbortSignal): Promise<BuffetPlayer[]> {
  const res = await route().players.$get(withInput({ param: { tournamentId }, query: q ? { q } : {} }), { init: { signal } });
  return ((await res.json()) as { players: BuffetPlayer[] }).players;
}

/** BUF-007 item 1: one player of this tournament (a `404` RpcError for any other id). */
export async function fetchBuffetPlayer(tournamentId: string, playerId: string): Promise<BuffetPlayer> {
  const res = await route().players[':playerId'].$get({ param: { tournamentId, playerId } });
  return ((await res.json()) as { player: BuffetPlayer }).player;
}

/** BUF-005: confirm another serving (the client adds the request id; a repeat of it answers the first result). */
export async function confirmBuffetPlayer(tournamentId: string, playerId: string): Promise<BuffetPlayer> {
  const res = await route().players[':playerId'].$post({ param: { tournamentId, playerId } }, { headers: deviceHeaders() });
  return ((await res.json()) as { player: BuffetPlayer }).player;
}

/** BUF-006: undo the latest serving, after the page asked "are you sure". */
export async function undoBuffetPlayer(tournamentId: string, playerId: string): Promise<BuffetPlayer> {
  const res = await route().players[':playerId'].$delete({ param: { tournamentId, playerId } }, { headers: deviceHeaders() });
  return ((await res.json()) as { player: BuffetPlayer }).player;
}

/** The time a player received food, `hh:mm` in Slovak local time (BUF-005 items 1 and 3). */
export function receivedTime(iso: string | null): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('sk-SK', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}

/** Every serving's time as `hh:mm`, oldest first, joined for one line (BUF-004 item 1, BUF-005 item 1). */
export function receivedTimesText(times: readonly string[]): string {
  return times.map((iso) => receivedTime(iso)).join(', ');
}

/** BUF-004 item 2: the table's order, `Intl.Collator('sk')` on the name (the server sends the same order). */
const collator = new Intl.Collator('sk');
export function sortBuffetPlayers(list: readonly BuffetPlayer[]): BuffetPlayer[] {
  return [...list].sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id));
}
