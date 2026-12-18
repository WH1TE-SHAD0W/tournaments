/**
 * PLT-011 item 2: the rehearsal auto-player. It plays matches the way referees do, through the real HTTP endpoints
 * only (never the database): it signs in with the shared PIN, takes the match a table has called (or the head of its
 * queue), starts it, taps every point, confirms each finished set and finishes the match. The TV, the standings and
 * the bracket then move exactly as on the event day.
 *
 * Several "referees" (one device id each) play the tables in parallel. Every point is drawn from a seeded RNG that is
 * keyed by the match (division, group, round, both names; hashed, never printed), so the same seed on the same seeded
 * tournament plays the same scores whatever order the tables happen to run in.
 *
 * Safety (PLT-011 AC3): through the guard of the seed script (#151, #1007) it runs only against localhost or with
 * `ALLOW_SEED=1` (never with `NODE_ENV=production`), unless `--allow-prod` is
 * given. It never prints the PIN, the session cookie or player data; progress lines carry match ids only.
 *
 * Usage (see docs/workflow.md):
 *   REFEREE_PIN=… pnpm auto-play -- --base-url http://localhost:3000 --seed 7 --tap-delay-ms 300
 */
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createSeededRng, isSetFinished, setsNeededToWin, type Rng } from '@tournaments/rules';
import { ensureNotProduction } from '../lib/prod-guard.js';

export interface AutoPlayOptions {
  /** Where the app runs, e.g. `http://localhost:3000` (no trailing `/api`). */
  baseUrl: string;
  /** The shared referee PIN (from `REFEREE_PIN`); only ever sent in the sign-in body. */
  pin: string;
  /** RNG seed: the same seed on the same tournament plays the same scores. */
  seed: number;
  /** Pause between two taps of one match (ms). */
  tapDelayMs?: number;
  /** Pause after a match before the referee takes the next one (ms). */
  matchDelayMs?: number;
  /** Pause before reading the match list again when nothing can be started (ms). */
  pollMs?: number;
  /** How many referees (devices) play in parallel. */
  referees?: number;
  /** Stop after this many finished matches (all referees together). */
  maxMatches?: number;
  /** Keep waiting for new matches (e.g. a bracket confirmed later) instead of stopping when the list is empty. */
  follow?: boolean;
  /** Stop when nothing could be started or tapped for this long (ms); ignored with `follow`. */
  idleExitMs?: number;
  /** The typed referee name stored on each match (no person's name). */
  refereeName?: string;
  /** Prefix of the device ids; stable across runs so that a rerun resumes its own live matches. */
  devicePrefix?: string;
  /** Allow a production target (PLT-011 AC3). */
  allowProd?: boolean;
  /** Progress output; gets ids and counts only. */
  log?: (line: string) => void;
  /** Injected for tests. */
  fetch?: typeof fetch;
  /** Set to true from outside (Ctrl+C) to stop after the current request. */
  signal?: { stopped: boolean };
}

export interface AutoPlaySummary {
  seed: number;
  matchesFinished: number;
  setsConfirmed: number;
  taps: number;
  /** Starts the server refused (a player busy at another table, a lock taken meanwhile). */
  startsRefused: number;
  /** Matches given up after a conflict (taken over by another device, corrected by an admin). */
  matchesAbandoned: number;
}

/** What the server tells the referee about one match in its list (SCO-002); only the fields used here. */
interface ListMatch {
  id: string;
  version: number;
  status: 'scheduled' | 'called' | 'in_play';
  stage: string;
  bestOf: number;
  round: number;
  queuePosition: number | null;
  divisionName: string;
  groupName: string | null;
  playerA: { id: string; name: string };
  playerB: { id: string; name: string };
  lock: 'none' | 'own' | 'other' | 'expired';
  score: {
    pointsA: number;
    pointsB: number;
    lastTapSeq: number | null;
    games: { index: number; pointsA: number; pointsB: number }[];
  } | null;
}

interface MatchList {
  tables: { id: string; label: string; status: 'free' | 'in_play' | 'out_of_service'; matches: ListMatch[] }[];
  rest: ListMatch[];
}

/** The referee-safe match state in a start reply and in every 409 body (RefereeMatchState). */
interface ServerMatchState {
  id: string;
  version: number;
  status: string;
  bestOf: number;
  live: { pointsA: number; pointsB: number; lastTapSeq: number } | null;
  games: { index: number; pointsA: number; pointsB: number }[];
}

/** What the auto-player keeps about the match it is playing. */
interface PlayState {
  version: number;
  /** The last sequence number used (taps, confirms and the finish share one sequence, LIV-003). */
  seq: number;
  pointsA: number;
  pointsB: number;
  setsA: number;
  setsB: number;
  bestOf: 3 | 5 | 7;
  inPlay: boolean;
}

interface Reply {
  status: number;
  body: unknown;
  /** `name=value` of each cookie the server set (only the sign-in sets one). */
  cookies: string[];
}

const DEFAULTS = {
  tapDelayMs: 400,
  matchDelayMs: 2000,
  pollMs: 2000,
  referees: 2,
  idleExitMs: 60_000,
  refereeName: 'Auto rozhodca',
  devicePrefix: 'auto-play',
} as const;

const MAX_ATTEMPTS = 6;

const sleep = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

/** FNV-1a: turns the match key into a 32-bit number for the per-match RNG. */
function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The RNG of one match: depends only on the seed and what identifies the match in a seeded tournament. */
export function matchRng(seed: number, m: Pick<ListMatch, 'stage' | 'divisionName' | 'groupName' | 'round' | 'playerA' | 'playerB'>): Rng {
  const key = [m.stage, m.divisionName, m.groupName ?? '', m.round, m.playerA.name, m.playerB.name].join('\u0000');
  return createSeededRng((hash32(key) ^ Math.imul(seed >>> 0, 0x9e3779b1)) >>> 0);
}

function toBestOf(n: number): 3 | 5 | 7 {
  return n === 5 || n === 7 ? n : 3;
}

function setsFromGames(games: { pointsA: number; pointsB: number }[]): [number, number] {
  let a = 0;
  let b = 0;
  for (const g of games) {
    if (g.pointsA > g.pointsB) a++;
    else if (g.pointsB > g.pointsA) b++;
  }
  return [a, b];
}

function stateFromServer(m: ServerMatchState): PlayState {
  const [setsA, setsB] = setsFromGames(m.games);
  return {
    version: m.version,
    seq: m.live?.lastTapSeq ?? 0,
    pointsA: m.live?.pointsA ?? 0,
    pointsB: m.live?.pointsB ?? 0,
    setsA,
    setsB,
    bestOf: toBestOf(m.bestOf),
    inPlay: m.status === 'in_play',
  };
}

function stateFromList(m: ListMatch): PlayState | null {
  if (!m.score || m.score.lastTapSeq === null) return null;
  const [setsA, setsB] = setsFromGames(m.score.games);
  return {
    version: m.version,
    seq: m.score.lastTapSeq,
    pointsA: m.score.pointsA,
    pointsB: m.score.pointsB,
    setsA,
    setsB,
    bestOf: toBestOf(m.bestOf),
    inPlay: m.status === 'in_play',
  };
}

/** The next step a referee would take on this score: finish a won match, confirm a finished set, or tap. */
function nextStep(s: PlayState): 'finish' | 'confirm-set' | 'tap' {
  const needed = setsNeededToWin(s.bestOf);
  if (s.setsA >= needed || s.setsB >= needed) return 'finish';
  if (isSetFinished(s.pointsA, s.pointsB)) return 'confirm-set';
  return 'tap';
}

function shortId(id: string): string {
  return id.slice(0, 8);
}

/**
 * Plays every match it can reach and returns the counts. Throws when the target is production without
 * `allowProd` (before any request) or when the PIN is refused.
 */
export async function runAutoPlay(options: AutoPlayOptions): Promise<AutoPlaySummary> {
  // PLT-011 AC3: the guard of the seed script (#151), on the target address, before anything is sent.
  ensureNotProduction('auto-play', options.baseUrl, { allowProd: options.allowProd });

  const base = options.baseUrl.replace(/\/+$/, '');
  const doFetch = options.fetch ?? fetch;
  const log = options.log ?? ((line: string) => console.log(line));
  const signal = options.signal ?? { stopped: false };
  const tapDelayMs = options.tapDelayMs ?? DEFAULTS.tapDelayMs;
  const matchDelayMs = options.matchDelayMs ?? DEFAULTS.matchDelayMs;
  const pollMs = options.pollMs ?? DEFAULTS.pollMs;
  const refereeCount = Math.max(1, Math.min(20, options.referees ?? DEFAULTS.referees));
  const idleExitMs = options.idleExitMs ?? DEFAULTS.idleExitMs;
  const refereeName = options.refereeName ?? DEFAULTS.refereeName;
  const devicePrefix = options.devicePrefix ?? DEFAULTS.devicePrefix;

  const summary: AutoPlaySummary = { seed: options.seed, matchesFinished: 0, setsConfirmed: 0, taps: 0, startsRefused: 0, matchesAbandoned: 0 };
  const claimed = new Set<string>();
  let lastProgress = Date.now();
  const progress = () => {
    lastProgress = Date.now();
  };

  /** One HTTP call; retries a lost connection, 503 and 429 with the same request id (the server answers a repeat once). */
  async function call(method: 'GET' | 'POST', path: string, headers: Record<string, string>, body?: unknown): Promise<Reply> {
    const requestId = method === 'POST' ? randomUUID() : undefined;
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(`${base}/api${path}`, {
          method,
          headers: {
            ...headers,
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(requestId ? { 'x-request-id': requestId } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (err) {
        if (attempt >= MAX_ATTEMPTS) throw new Error(`auto-play: could not reach ${base} (${(err as Error).name})`, { cause: err });
        await sleep(500 * attempt);
        continue;
      }
      if ((res.status === 503 || res.status === 429) && attempt < MAX_ATTEMPTS) {
        await res.arrayBuffer().catch(() => undefined);
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 30) * 1000 : 500 * attempt);
        continue;
      }
      const text = await res.text();
      let parsed: unknown;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      if (method === 'GET' && res.status >= 500 && attempt < MAX_ATTEMPTS) {
        await sleep(500 * attempt);
        continue;
      }
      const cookies = res.headers.getSetCookie().map((c) => c.split(';')[0]!.trim()).filter(Boolean);
      return { status: res.status, body: parsed, cookies };
    }
  }

  // SCO-001: one session for every referee of this run (the session is not tied to a device).
  const firstDevice = `${devicePrefix}-1`;
  const signin = await call('POST', '/referee/signin', { 'x-device-id': firstDevice }, { pin: options.pin });
  if (signin.status !== 200) {
    // The status only: the body is an error code, and the PIN is never repeated.
    throw new Error(`auto-play: referee sign-in refused (HTTP ${signin.status})`);
  }
  const cookie = signin.cookies.join('; ');
  if (!cookie) throw new Error('auto-play: referee sign-in gave no session cookie');
  log(`auto-play: signed in; seed ${options.seed}, ${refereeCount} referee(s)`);

  const limitReached = () => options.maxMatches !== undefined && summary.matchesFinished >= options.maxMatches;

  async function referee(n: number): Promise<void> {
    const deviceId = `${devicePrefix}-${n}`;
    const headers = { cookie, 'x-device-id': deviceId };
    const post = (matchId: string, action: string, body: Record<string, unknown>) =>
      call('POST', `/referee/matches/${encodeURIComponent(matchId)}/${action}`, headers, { ...body, deviceId });

    /** Plays one match from `state` to its finish. Returns true when this referee finished it. */
    async function play(match: ListMatch, state: PlayState): Promise<boolean> {
      const rng = matchRng(options.seed, match);
      // How likely player A wins a point in this match: from 0.3 to 0.7, so some matches are close and some are not.
      const strengthA = 0.3 + rng.next() * 0.4;
      let s = state;
      let conflicts = 0;
      while (s.inPlay && !signal.stopped) {
        const step = nextStep(s);
        const seq = s.seq + 1;
        let reply: Reply;
        if (step === 'tap') {
          await sleep(tapDelayMs);
          const player = rng.next() < strengthA ? 'A' : 'B';
          reply = await post(match.id, 'tap', { version: s.version, seq, player });
          if (reply.status === 200) {
            const r = (reply.body as { tap: { seq: number; version: number; points: [number, number]; sets: [number, number] } }).tap;
            s = { ...s, seq: r.seq, version: r.version, pointsA: r.points[0], pointsB: r.points[1], setsA: r.sets[0], setsB: r.sets[1] };
            summary.taps++;
            progress();
            continue;
          }
        } else if (step === 'confirm-set') {
          reply = await post(match.id, 'confirm-set', { version: s.version, seq });
          if (reply.status === 200) {
            const r = (reply.body as { confirm: { seq: number; version: number; sets: [number, number]; next: { points: [number, number] } | null } }).confirm;
            s = { ...s, seq: r.seq, version: r.version, setsA: r.sets[0], setsB: r.sets[1], pointsA: r.next?.points[0] ?? 0, pointsB: r.next?.points[1] ?? 0 };
            summary.setsConfirmed++;
            progress();
            continue;
          }
        } else {
          reply = await post(match.id, 'finish', { version: s.version, seq });
          if (reply.status === 200) {
            const r = (reply.body as { finish: { sets: [number, number] } }).finish;
            summary.matchesFinished++;
            progress();
            log(`auto-play: referee ${n} finished match ${shortId(match.id)} ${r.sets[0]}:${r.sets[1]}`);
            return true;
          }
        }
        // A 409 carries the match as the server has it (PLT-001 AC3): carry on from there, unless the match is
        // no longer ours (taken over, corrected, finished by an admin).
        const conflict = reply.body as { code?: string; match?: ServerMatchState } | null;
        if (reply.status === 409 && conflict?.match && conflict.code !== 'MATCH_LOCKED' && conflicts < 5) {
          conflicts++;
          s = stateFromServer(conflict.match);
          continue;
        }
        summary.matchesAbandoned++;
        log(`auto-play: referee ${n} left match ${shortId(match.id)} after HTTP ${reply.status}${conflict?.code ? ` ${conflict.code}` : ''}`);
        return false;
      }
      return false;
    }

    while (!signal.stopped && !limitReached()) {
      const listReply = await call('GET', '/referee/matches', headers);
      if (listReply.status === 401) throw new Error('auto-play: the referee session ended (HTTP 401); was the PIN changed?');
      if (listReply.status !== 200) throw new Error(`auto-play: reading the match list failed (HTTP ${listReply.status})`);
      const list = listReply.body as MatchList;
      const all = [...list.tables.flatMap((t) => t.matches), ...list.rest];

      // 1. A live match this device already holds (a rerun after Ctrl+C): resume it from the server's sequence.
      const own = all.find((m) => m.status === 'in_play' && m.lock === 'own' && !claimed.has(m.id));
      if (own) {
        const state = stateFromList(own);
        if (state) {
          claimed.add(own.id);
          try {
            log(`auto-play: referee ${n} resumes match ${shortId(own.id)}`);
            await play(own, state);
          } finally {
            claimed.delete(own.id);
          }
          await sleep(matchDelayMs);
          continue;
        }
      }

      // 2. Like a referee at a free table: the match the table has called, or else the head of its queue.
      let pick: ListMatch | undefined;
      for (const table of list.tables) {
        if (table.status !== 'free') continue;
        const waiting = table.matches.filter((m) => m.status === 'called' || m.status === 'scheduled');
        const head =
          waiting.find((m) => m.status === 'called') ??
          [...waiting].sort((a, b) => (a.queuePosition ?? Infinity) - (b.queuePosition ?? Infinity))[0];
        if (head && !claimed.has(head.id)) {
          pick = head;
          break;
        }
      }

      if (pick) {
        claimed.add(pick.id);
        try {
          const rng = matchRng(options.seed, pick);
          const firstServer = rng.next() < 0.5 ? 'A' : 'B';
          const started = await post(pick.id, 'start', { version: pick.version, refereeName, firstServer });
          if (started.status === 200) {
            progress();
            log(`auto-play: referee ${n} started match ${shortId(pick.id)}`);
            await play(pick, stateFromServer((started.body as { match: ServerMatchState }).match));
            await sleep(matchDelayMs);
          } else {
            // A player busy at another table, or another referee was quicker: read the list again later.
            summary.startsRefused++;
            await sleep(pollMs);
          }
        } finally {
          claimed.delete(pick.id);
        }
        continue;
      }

      const anythingLeft = all.length > 0;
      if (!options.follow && (!anythingLeft || Date.now() - lastProgress > idleExitMs)) return;
      await sleep(pollMs);
    }
  }

  await Promise.all(Array.from({ length: refereeCount }, (_, i) => referee(i + 1)));
  log(
    `auto-play: done; ${summary.matchesFinished} match(es) finished, ${summary.setsConfirmed} set(s), ${summary.taps} tap(s), ` +
      `${summary.startsRefused} start(s) refused, ${summary.matchesAbandoned} match(es) left`,
  );
  return summary;
}

export interface ParsedArgs {
  options: Omit<AutoPlayOptions, 'pin'>;
  help: boolean;
}

function numberArg(name: string, raw: string | undefined): number {
  const n = Number(raw);
  if (raw === undefined || raw.trim() === '' || !Number.isFinite(n) || n < 0) throw new Error(`auto-play: ${name} needs a number of 0 or more`);
  return n;
}

/** Reads the command line. The PIN is never an argument (shell history, process lists): only `REFEREE_PIN`. */
export function parseAutoPlayArgs(argv: string[], env: Record<string, string | undefined> = process.env): ParsedArgs {
  const options: Omit<AutoPlayOptions, 'pin'> = {
    baseUrl: env.AUTO_PLAY_BASE_URL ?? 'http://localhost:3000',
    seed: Math.floor(Math.random() * 2 ** 31),
  };
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const [flag, inline] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    const value = () => inline ?? argv[++i];
    switch (flag) {
      case '--':
        break;
      case '--help':
      case '-h':
        help = true;
        break;
      case '--base-url':
        options.baseUrl = value() ?? '';
        break;
      case '--seed':
        options.seed = Math.floor(numberArg(flag, value()));
        break;
      case '--tap-delay-ms':
        options.tapDelayMs = numberArg(flag, value());
        break;
      case '--match-delay-ms':
        options.matchDelayMs = numberArg(flag, value());
        break;
      case '--poll-ms':
        options.pollMs = numberArg(flag, value());
        break;
      case '--referees':
        options.referees = Math.max(1, Math.floor(numberArg(flag, value())));
        break;
      case '--max-matches':
        options.maxMatches = Math.floor(numberArg(flag, value()));
        break;
      case '--idle-exit-ms':
        options.idleExitMs = numberArg(flag, value());
        break;
      case '--follow':
        options.follow = true;
        break;
      case '--allow-prod':
        options.allowProd = true;
        break;
      case '--pin':
        throw new Error('auto-play: give the PIN in REFEREE_PIN, never as an argument');
      default:
        throw new Error(`auto-play: unknown option ${flag}`);
    }
  }
  if (!/^https?:\/\/[^/]+/.test(options.baseUrl)) throw new Error('auto-play: --base-url must be an http(s) address');
  return { options, help };
}

const HELP = `Auto-play matches through the real referee endpoints (PLT-011 item 2).

  REFEREE_PIN=<pin> pnpm auto-play -- [options]

  --base-url <url>        the app (default AUTO_PLAY_BASE_URL or http://localhost:3000)
  --seed <n>              RNG seed; the same seed replays the same scores (default: random, printed)
  --tap-delay-ms <ms>     pause between taps (default ${DEFAULTS.tapDelayMs})
  --match-delay-ms <ms>   pause between matches (default ${DEFAULTS.matchDelayMs})
  --poll-ms <ms>          pause before reading the list again (default ${DEFAULTS.pollMs})
  --referees <n>          referees playing in parallel (default ${DEFAULTS.referees})
  --max-matches <n>       stop after n finished matches
  --follow                keep waiting for new matches (bracket); stop with Ctrl+C
  --idle-exit-ms <ms>     stop when nothing moved for this long (default ${DEFAULTS.idleExitMs})
  --allow-prod            allow a production target (refused without it)`;

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let parsed: ParsedArgs;
  try {
    parsed = parseAutoPlayArgs(process.argv.slice(2));
  } catch (err) {
    console.error((err as Error).message);
    process.exit(2);
  }
  if (parsed.help) {
    console.log(HELP);
    process.exit(0);
  }
  const pin = process.env.REFEREE_PIN;
  if (!pin) {
    console.error('auto-play: REFEREE_PIN is not set');
    process.exit(2);
  }
  const signal = { stopped: false };
  process.on('SIGINT', () => {
    if (signal.stopped) process.exit(130);
    signal.stopped = true;
    console.log('auto-play: stopping after the current request (Ctrl+C again to quit now)');
  });
  runAutoPlay({ ...parsed.options, pin, signal })
    .then(() => process.exit(0))
    .catch((err: unknown) => {
      // Our own messages and the production guard's hold statuses and codes only; anything else is reduced to its name.
      const own = err instanceof Error && (err.message.startsWith('auto-play:') || err.message.startsWith('PLT-011 AC3:'));
      console.error(own ? (err as Error).message : `auto-play failed: ${(err as Error)?.name ?? 'Error'}`);
      process.exit(1);
    });
}
