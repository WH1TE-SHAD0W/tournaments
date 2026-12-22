/**
 * What comes over the socket (LIV-002, hub protocol in `apps/server/src/modules/live/hub.ts`).
 * The browser never imports server modules at runtime and `zod` is not a dependency of the web app,
 * so the shapes are declared here and every incoming frame is checked by hand before it is used;
 * anything else is ignored. A test keeps `LiveEvent` equal to the server's type.
 */

export type LiveScoreEvent = {
  kind: 'score';
  /** LIV-002 item 5: the tournament the table belongs to. */
  tournament: string;
  table: string;
  seq: number;
  match: string;
  sets: [number, number];
  points: [number, number];
  server: 'A' | 'B';
  setIndex: number;
  timeoutEndsAt: string | null;
};

export type LiveRefreshEvent = {
  kind: 'refresh';
  /** LIV-002 item 5: the tournament the table belongs to. */
  tournament: string;
  table: string;
  seq: number;
  what: 'match' | 'queue' | 'table' | 'standings' | 'bracket' | 'stage';
};

export type LiveEvent = LiveScoreEvent | LiveRefreshEvent;

export type ServerMessage =
  | { type: 'subscribed'; table: string }
  | { type: 'unsubscribed'; table: string }
  | { type: 'event'; event: LiveEvent }
  | { type: 'resync' }
  /** LIV-011: the player's own servings (hub `subscribe-player`). */
  | { type: 'subscribed-player' }
  | { type: 'serving'; tournament: string; latestServingAt: string | null }
  | { type: 'error'; code: string; table?: string; player?: true };

/** The error codes of the hub (`HUB_ERROR_CODES` in `apps/server/src/modules/live/hub.ts`). */
export type HubErrorCode =
  | 'BAD_MESSAGE'
  | 'MESSAGE_TOO_LARGE'
  | 'UNKNOWN_ACTION'
  | 'INVALID_TABLE'
  | 'TOO_MANY_SUBSCRIPTIONS'
  | 'RATE_LIMITED'
  | 'UNAVAILABLE'
  | 'INVALID_PLAYER';

const REFRESH_WHAT = ['match', 'queue', 'table', 'standings', 'bracket', 'stage'] as const;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isPair = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && isInt(v[0]) && isInt(v[1]);

export function parseLiveEvent(raw: unknown): LiveEvent | null {
  if (!isRec(raw) || !isStr(raw.tournament) || !isStr(raw.table) || !isInt(raw.seq)) return null;
  if (raw.kind === 'refresh') {
    // An unknown `what` (a newer server) is treated as `stage`: the widest reload, never a silent drop.
    const what = REFRESH_WHAT.find((w) => w === raw.what) ?? 'stage';
    return { kind: 'refresh', tournament: raw.tournament, table: raw.table, seq: raw.seq, what };
  }
  if (
    raw.kind === 'score' &&
    isStr(raw.match) &&
    isPair(raw.sets) &&
    isPair(raw.points) &&
    (raw.server === 'A' || raw.server === 'B') &&
    isInt(raw.setIndex) &&
    (raw.timeoutEndsAt === null || isStr(raw.timeoutEndsAt))
  ) {
    return {
      kind: 'score',
      tournament: raw.tournament,
      table: raw.table,
      seq: raw.seq,
      match: raw.match,
      sets: [raw.sets[0], raw.sets[1]],
      points: [raw.points[0], raw.points[1]],
      server: raw.server,
      setIndex: raw.setIndex,
      timeoutEndsAt: raw.timeoutEndsAt,
    };
  }
  return null;
}

/** Parses one text frame; `null` for anything that is not a message of the protocol. */
export function parseServerMessage(data: unknown): ServerMessage | null {
  if (!isStr(data)) return null;
  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isRec(json)) return null;
  switch (json.type) {
    case 'subscribed':
    case 'unsubscribed':
      return isStr(json.table) ? { type: json.type, table: json.table } : null;
    case 'event': {
      const event = parseLiveEvent(json.event);
      return event ? { type: 'event', event } : null;
    }
    case 'resync':
      return { type: 'resync' };
    case 'subscribed-player':
      return { type: 'subscribed-player' };
    case 'serving':
      return isStr(json.tournament) && (json.latestServingAt === null || isStr(json.latestServingAt))
        ? { type: 'serving', tournament: json.tournament, latestServingAt: json.latestServingAt }
        : null;
    case 'error': {
      // LIV-011: an answer to `subscribe-player` names no table
      if (isStr(json.code) && (json.code === 'INVALID_PLAYER' || json.player === true)) {
        return { type: 'error', code: json.code, player: true };
      }
      // the frame names its table only when the id was well formed (the hub's rule)
      if (!isStr(json.code)) return null;
      // an unknown code is still an answer: the client treats it like a refusal of its table
      return isStr(json.table)
        ? { type: 'error', code: json.code, table: json.table }
        : { type: 'error', code: json.code };
    }
    default:
      return null;
  }
}

/**
 * The server accepts these ids (hub `tableIdSchema`, 1 to 57 characters); the channel is named `table_<id>` and a
 * Postgres identifier holds 63 characters, so at most 57 are sent. Anything else is never sent.
 */
export const TABLE_ID_PATTERN = /^[A-Za-z0-9_-]{1,57}$/;

/** The score part of a table's entry, as carried by a score event. */
export interface LiveScore {
  match: string;
  sets: [number, number];
  points: [number, number];
  server: 'A' | 'B';
  setIndex: number;
  timeoutEndsAt: string | null;
}

/**
 * The cache entry of one table (`liveKeys.table(id)`): the state as of sequence number `seq`. A score
 * event replaces `score` and `seq`; the snapshot loader (the table snapshot route, #209) may return
 * more fields, which are kept. `score` is null while the table has no match in play.
 */
export interface LiveTableEntry {
  seq: number;
  score: LiveScore | null;
}

export function scoreOf(event: LiveScoreEvent): LiveScore {
  return {
    match: event.match,
    sets: event.sets,
    points: event.points,
    server: event.server,
    setIndex: event.setIndex,
    timeoutEndsAt: event.timeoutEndsAt,
  };
}
