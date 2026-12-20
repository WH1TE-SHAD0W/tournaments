/**
 * LIV-010 item 1 and LIV-008: the load test. From one process it runs
 *
 * - viewers, like the TV and the phones (LIV-004): each loads the public pages it would show
 *   (`/api/public/tournament`, `/api/public/tables`, a table's snapshot), opens the public WebSocket `/ws` and
 *   subscribes. A TV follows every table and reloads the tables after a refresh event; a phone follows one or two
 *   tables, reloads its table's snapshot after a refresh event, and now and then hides its tab (closes the socket)
 *   and comes back (subscribes again and reloads), as LIV-004 item 2 asks of a phone;
 * - referees, like the phones at the tables (SCO-*): one shared PIN sign-in, then each referee takes the match its
 *   table has called (or the head of a free table's queue), starts it and taps points at a steady pace, confirming
 *   sets and finishing matches as the prompts come, through the real referee endpoints only.
 *
 * For each applied tap it records when the request was sent and which screens followed the table at that moment,
 * and for each screen when the score event arrived (`DeliveryTracker`), then reports the delay percentiles and the
 * failed taps with pass or fail (`report.ts`).
 *
 * Privacy: it prints and writes ids and counts only, never the address, the PIN, the cookie or a name.
 */
import { randomUUID } from 'node:crypto';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { isSetFinished, setsNeededToWin } from '../packages/rules/src/index.js';
import { DeliveryTracker, buildReport, scoreKey, type LoadReport } from './report.js';

export interface RunOptions {
  /** The app's address without `/api`, e.g. `http://localhost:3000`. */
  baseUrl: string;
  /** The shared referee PIN; only ever sent in the sign-in body. */
  pin: string;
  viewers: number;
  /** Share of the viewers that behave like the TV (all tables); the rest are phones. */
  tvShare: number;
  referees: number;
  /** How long the referees tap, in seconds (LIV-010: 15 minutes). */
  durationSeconds: number;
  /** Taps per second of all referees together (LIV-010: about 1 to 3). */
  tapsPerSecond: number;
  /** Viewers connect spread over this many seconds before the referees start. */
  rampUpSeconds: number;
  /** A phone hides its tab on average once in this many seconds (0: never). */
  hideEverySeconds: number;
  /** How long to wait for the last events after the referees stop (ms). */
  graceMs: number;
  /** A name for the run in the report (no host). */
  label: string;
  /**
   * The tournament to load (#1328). Set: every call uses its scoped addresses (`/api/public/t/<id>/…`,
   * `/api/referee/t/<id>/…`, `/ws?tournament=<id>`, LIV-004 item 4). Unset: the unscoped addresses.
   */
  tournamentId?: string;
  log?: (line: string) => void;
  signal?: { stopped: boolean };
}

export const RUN_DEFAULTS = {
  viewers: 250,
  tvShare: 0.1,
  referees: 10,
  durationSeconds: 15 * 60,
  tapsPerSecond: 2,
  rampUpSeconds: 30,
  hideEverySeconds: 180,
  graceMs: 10_000,
  label: 'LIV-010',
} as const;

const MAX_ATTEMPTS = 5;

const sleep = (ms: number) =>
  ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve();
const between = (min: number, max: number) => min + Math.random() * (max - min);

interface LiveEvent {
  kind: 'score' | 'refresh';
  table: string;
  seq: number;
  match?: string;
  points?: [number, number];
  setIndex?: number;
}

interface Reply {
  status: number;
  body: unknown;
  cookies: string[];
}

/** The referee list (SCO-002): only the fields used here. */
interface ListMatch {
  id: string;
  version: number;
  status: 'scheduled' | 'called' | 'in_play';
  bestOf: number;
  queuePosition: number | null;
  lock: 'none' | 'own' | 'other' | 'expired';
  score: {
    pointsA: number;
    pointsB: number;
    lastTapSeq: number | null;
    games: { pointsA: number; pointsB: number }[];
  } | null;
}
interface MatchList {
  tables: { id: string; status: 'free' | 'in_play' | 'out_of_service'; matches: ListMatch[] }[];
  rest: ListMatch[];
}
interface ServerMatchState {
  version: number;
  status: string;
  bestOf: number;
  live: { pointsA: number; pointsB: number; lastTapSeq: number } | null;
  games: { pointsA: number; pointsB: number }[];
}

/** What a referee keeps about the match it plays. Taps, confirms and the finish share one sequence (LIV-003). */
interface Play {
  version: number;
  seq: number;
  points: [number, number];
  sets: [number, number];
  bestOf: number;
  inPlay: boolean;
}

function setsFromGames(games: { pointsA: number; pointsB: number }[]): [number, number] {
  return [
    games.filter((g) => g.pointsA > g.pointsB).length,
    games.filter((g) => g.pointsB > g.pointsA).length,
  ];
}

function fromServer(m: ServerMatchState): Play {
  return {
    version: m.version,
    seq: m.live?.lastTapSeq ?? 0,
    points: [m.live?.pointsA ?? 0, m.live?.pointsB ?? 0],
    sets: setsFromGames(m.games),
    bestOf: m.bestOf,
    inPlay: m.status === 'in_play',
  };
}

/** The next step a referee takes on this score; the rules package decides (ADR 0005). */
function nextStep(s: Play): 'finish' | 'confirm-set' | 'tap' {
  const needed = setsNeededToWin(s.bestOf === 5 || s.bestOf === 7 ? s.bestOf : 3);
  if (s.sets[0] >= needed || s.sets[1] >= needed) return 'finish';
  if (isSetFinished(s.points[0], s.points[1])) return 'confirm-set';
  return 'tap';
}

/** The API path prefixes and the WebSocket address for one tournament, or the unscoped ones (#1328). */
export function loadAddresses(baseUrl: string, tournamentId?: string) {
  const base = baseUrl.replace(/\/+$/, '');
  const scope = tournamentId ? `/t/${encodeURIComponent(tournamentId)}` : '';
  const ws = `${base.replace(/^http/, 'ws')}/ws`;
  return {
    base,
    publicPrefix: `/public${scope}`,
    refereePrefix: `/referee${scope}`,
    wsUrl: tournamentId ? `${ws}?tournament=${encodeURIComponent(tournamentId)}` : ws,
  };
}

export async function runLoad(options: RunOptions): Promise<LoadReport> {
  const { base, publicPrefix, refereePrefix, wsUrl } = loadAddresses(
    options.baseUrl,
    options.tournamentId,
  );
  const log = options.log ?? ((line: string) => console.log(line));
  const signal = options.signal ?? { stopped: false };
  const tracker = new DeliveryTracker();
  const lag = monitorEventLoopDelay({ resolution: 20 });
  lag.enable();

  const counts = {
    viewers: {
      planned: options.viewers,
      tv: 0,
      phone: 0,
      connectFailures: 0,
      unexpectedCloses: 0,
      hides: 0,
      httpErrors: 0,
    },
    taps: { sent: 0, applied: 0, failed: 0, failedByStatus: {} as Record<string, number> },
    actions: { starts: 0, startsRefused: 0, setsConfirmed: 0, matchesFinished: 0, failed: 0 },
  };
  let finished = false;

  // ---------------------------------------------------------------- HTTP
  /** One HTTP call; a lost connection, 503 and 429 are retried with the same request id (answered once, PLT-001). */
  async function call(
    method: 'GET' | 'POST',
    path: string,
    headers: Record<string, string> = {},
    body?: unknown,
  ): Promise<Reply> {
    const requestId = method === 'POST' ? randomUUID() : undefined;
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(`${base}/api${path}`, {
          method,
          headers: {
            ...headers,
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(requestId ? { 'x-request-id': requestId } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch {
        if (attempt >= MAX_ATTEMPTS) return { status: 0, body: null, cookies: [] };
        await sleep(300 * attempt);
        continue;
      }
      if ((res.status === 503 || res.status === 429) && attempt < MAX_ATTEMPTS) {
        await res.arrayBuffer().catch(() => undefined);
        await sleep(300 * attempt);
        continue;
      }
      const text = await res.text().catch(() => '');
      let parsed: unknown;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      const cookies = res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0]!.trim())
        .filter(Boolean);
      return { status: res.status, body: parsed, cookies };
    }
  }

  async function publicGet(path: string): Promise<unknown> {
    const r = await call('GET', `${publicPrefix}${path}`);
    if (r.status !== 200) {
      counts.viewers.httpErrors++;
      return null;
    }
    return r.body;
  }

  // ---------------------------------------------------------------- tables
  const tablesBody = await call('GET', `${publicPrefix}/tables`);
  if (tablesBody.status !== 200)
    throw new Error(`load: reading the public tables failed (HTTP ${tablesBody.status})`);
  const tableIds = ((tablesBody.body as { tables: { id: string; status: string }[] }).tables ?? [])
    .filter((t) => t.status !== 'out_of_service')
    .map((t) => t.id);
  if (tableIds.length === 0)
    throw new Error(
      'load: the tournament has no tables; run `pnpm load seed` or prepare one first',
    );

  // ---------------------------------------------------------------- viewers
  interface Viewer {
    id: string;
    kind: 'tv' | 'phone';
    tables: string[];
    ws: WebSocket | null;
    subscribed: Set<string>;
    hidden: boolean;
    reloadTimer: ReturnType<typeof setTimeout> | null;
  }
  const viewers: Viewer[] = [];

  function scheduleReload(v: Viewer, table: string | null) {
    if (v.reloadTimer || finished) return;
    // A screen reloads once for a burst of refresh events, after a short random delay (like the browser client).
    v.reloadTimer = setTimeout(
      () => {
        v.reloadTimer = null;
        if (finished) return;
        void publicGet(
          v.kind === 'tv' || table === null ? '/tables' : `/tables/${encodeURIComponent(table)}`,
        );
      },
      between(200, 1000),
    );
  }

  function connect(v: Viewer): Promise<void> {
    return new Promise((resolve) => {
      let opened = false;
      const ws = new WebSocket(wsUrl);
      v.ws = ws;
      v.subscribed.clear();
      ws.addEventListener('open', () => {
        opened = true;
        for (const t of v.tables) ws.send(JSON.stringify({ action: 'subscribe', table: t }));
        resolve();
      });
      ws.addEventListener('message', (msg) => {
        const at = performance.now();
        let frame: { type?: string; table?: string; code?: string; event?: LiveEvent };
        try {
          frame = JSON.parse(String(msg.data));
        } catch {
          return;
        }
        if (frame.type === 'event' && frame.event) {
          const e = frame.event;
          if (e.kind === 'score' && e.match && e.points && e.setIndex !== undefined) {
            tracker.recordArrival(v.id, scoreKey(e.match, e.setIndex, e.points), at);
          } else if (e.kind === 'refresh') {
            scheduleReload(v, e.table);
          }
        } else if (frame.type === 'subscribed' && frame.table) {
          v.subscribed.add(frame.table);
          // LIV-005: data is loaded after `subscribed`, so nothing is missed in between.
          if (v.kind === 'phone') void publicGet(`/tables/${encodeURIComponent(frame.table)}`);
          else if (v.subscribed.size === v.tables.length) void publicGet('/tables');
        } else if (frame.type === 'unsubscribed' && frame.table) {
          v.subscribed.delete(frame.table);
        } else if (frame.type === 'resync') {
          scheduleReload(v, v.tables[0] ?? null);
        } else if (frame.type === 'error' && frame.code === 'UNAVAILABLE' && frame.table) {
          const table = frame.table;
          setTimeout(
            () => {
              if (v.ws === ws && ws.readyState === WebSocket.OPEN)
                ws.send(JSON.stringify({ action: 'subscribe', table }));
            },
            between(1000, 3000),
          );
        }
      });
      ws.addEventListener('close', () => {
        if (v.ws !== ws) return;
        v.ws = null;
        v.subscribed.clear();
        if (!opened) {
          counts.viewers.connectFailures++;
          resolve();
        } else if (!v.hidden && !finished) {
          counts.viewers.unexpectedCloses++;
        }
        if (!v.hidden && !finished) {
          // Reconnect with a spread-out delay, like the browser client after 1006/1012.
          setTimeout(
            () => {
              if (!finished && !v.hidden && v.ws === null) void connect(v);
            },
            between(1000, 4000),
          );
        }
      });
      ws.addEventListener('error', () => {
        // `close` follows and decides.
      });
    });
  }

  async function startViewer(v: Viewer) {
    await publicGet('/tournament');
    if (v.kind === 'tv') await publicGet('/tables');
    await connect(v);
  }

  /** A phone hides its tab now and then: the socket closes, and on return it subscribes and reloads (LIV-004 item 2). */
  async function phoneLife(v: Viewer) {
    if (options.hideEverySeconds <= 0) return;
    while (!finished && !signal.stopped) {
      await sleep(between(0.5, 1.5) * options.hideEverySeconds * 1000);
      if (finished || signal.stopped || !v.ws) continue;
      v.hidden = true;
      counts.viewers.hides++;
      tracker.recordLeave(v.id, performance.now());
      const ws = v.ws;
      v.ws = null;
      v.subscribed.clear();
      ws.close(1000);
      await sleep(between(3000, 20_000));
      v.hidden = false;
      if (!finished) await connect(v);
    }
  }

  const tvCount = Math.round(options.viewers * options.tvShare);
  for (let i = 0; i < options.viewers; i++) {
    const kind = i < tvCount ? 'tv' : 'phone';
    const own = [...tableIds].sort(() => Math.random() - 0.5).slice(0, Math.random() < 0.5 ? 1 : 2);
    viewers.push({
      id: `v${i + 1}`,
      kind,
      tables: kind === 'tv' ? [...tableIds] : own,
      ws: null,
      subscribed: new Set(),
      hidden: false,
      reloadTimer: null,
    });
  }
  counts.viewers.tv = tvCount;
  counts.viewers.phone = options.viewers - tvCount;

  log(
    `load: ${tableIds.length} tables; connecting ${options.viewers} viewers (${tvCount} TV) over ${options.rampUpSeconds} s`,
  );
  const spacing = options.viewers > 0 ? (options.rampUpSeconds * 1000) / options.viewers : 0;
  const viewerStarts: Promise<void>[] = [];
  for (const v of viewers) {
    if (signal.stopped) break;
    viewerStarts.push(startViewer(v));
    await sleep(spacing);
  }
  await Promise.all(viewerStarts);
  const phoneLives = viewers.filter((v) => v.kind === 'phone').map((v) => phoneLife(v));
  const connected = viewers.filter((v) => v.ws?.readyState === WebSocket.OPEN).length;
  log(`load: ${connected} of ${options.viewers} viewers connected`);

  // ---------------------------------------------------------------- referees
  const signin = await call(
    'POST',
    `${refereePrefix}/signin`,
    { 'x-device-id': 'load-ref-1' },
    { pin: options.pin },
  );
  if (signin.status !== 200)
    throw new Error(`load: referee sign-in refused (HTTP ${signin.status})`);
  const cookie = signin.cookies.join('; ');
  if (!cookie) throw new Error('load: referee sign-in gave no session cookie');

  const startedAt = new Date();
  const t0 = performance.now();
  const deadline = t0 + options.durationSeconds * 1000;
  const claimed = new Set<string>();
  /** Mean pause between two taps of one referee, so all referees together tap `tapsPerSecond`. */
  const meanGapMs = (options.referees / options.tapsPerSecond) * 1000;
  log(
    `load: ${options.referees} referees tapping about ${options.tapsPerSecond} per second for ${options.durationSeconds} s`,
  );

  const progress = setInterval(() => {
    const s = Math.round((performance.now() - t0) / 1000);
    log(
      `load: ${s} s; taps ${counts.taps.sent} sent, ${counts.taps.failed} failed; matches finished ${counts.actions.matchesFinished}`,
    );
  }, 60_000);

  const failTap = (status: number) => {
    counts.taps.failed++;
    const k = status === 0 ? 'no answer' : `HTTP ${status}`;
    counts.taps.failedByStatus[k] = (counts.taps.failedByStatus[k] ?? 0) + 1;
  };

  async function referee(n: number) {
    const deviceId = `load-ref-${n}`;
    const headers = { cookie, 'x-device-id': deviceId };
    const post = (matchId: string, action: string, body: Record<string, unknown>) =>
      call('POST', `${refereePrefix}/matches/${encodeURIComponent(matchId)}/${action}`, headers, {
        ...body,
        deviceId,
      });
    const running = () => !signal.stopped && performance.now() < deadline;

    async function play(matchId: string, tableId: string, start: Play) {
      let s = start;
      let conflicts = 0;
      while (s.inPlay && running()) {
        const step = nextStep(s);
        if (step !== 'tap') {
          // The referee answers the prompt (SCO-006, SCO-007) after a moment: confirm the set, then finish a won match.
          await sleep(between(500, 1500));
          const r = await post(matchId, step, { version: s.version, seq: s.seq + 1 });
          if (r.status === 200 && step === 'finish') {
            counts.actions.matchesFinished++;
            return;
          }
          if (r.status === 200) {
            const c = (
              r.body as {
                confirm: {
                  seq: number;
                  version: number;
                  sets: [number, number];
                  next: { points: [number, number] } | null;
                };
              }
            ).confirm;
            counts.actions.setsConfirmed++;
            s = {
              ...s,
              seq: c.seq,
              version: c.version,
              sets: c.sets,
              points: c.next?.points ?? [0, 0],
            };
            continue;
          }
          counts.actions.failed++;
          const conflict = r.body as { code?: string; match?: ServerMatchState } | null;
          if (
            r.status === 409 &&
            conflict?.match &&
            conflict.code !== 'MATCH_LOCKED' &&
            ++conflicts <= 5
          ) {
            s = fromServer(conflict.match);
            continue;
          }
          return;
        }
        await sleep(between(0.5, 1.5) * meanGapMs);
        if (!running()) return;
        const sentAt = performance.now();
        // The screens that follow this table now are the ones that must get the event (LIV-008).
        const expected = viewers
          .filter((v) => v.subscribed.has(tableId) && v.ws?.readyState === WebSocket.OPEN)
          .map((v) => v.id);
        counts.taps.sent++;
        const reply = await post(matchId, 'tap', {
          version: s.version,
          seq: s.seq + 1,
          player: Math.random() < 0.5 ? 'A' : 'B',
        });
        if (reply.status !== 200) {
          failTap(reply.status);
          const conflict = reply.body as { code?: string; match?: ServerMatchState } | null;
          if (
            reply.status === 409 &&
            conflict?.match &&
            conflict.code !== 'MATCH_LOCKED' &&
            ++conflicts <= 5
          ) {
            s = fromServer(conflict.match);
            continue;
          }
          return;
        }
        const tap = (
          reply.body as {
            tap: {
              seq: number;
              version: number;
              currentSet: number;
              points: [number, number];
              sets: [number, number];
            };
          }
        ).tap;
        counts.taps.applied++;
        tracker.recordTap({
          key: scoreKey(matchId, tap.currentSet - 1, tap.points),
          sentAt,
          table: tableId,
          expected,
        });
        s = { ...s, seq: tap.seq, version: tap.version, points: tap.points, sets: tap.sets };
      }
    }

    while (running()) {
      const listReply = await call('GET', `${refereePrefix}/matches`, headers);
      if (listReply.status !== 200) {
        counts.actions.failed++;
        await sleep(2000);
        continue;
      }
      const list = listReply.body as MatchList;
      // 1. A match this device already holds (a rerun): resume it.
      let pick: { m: ListMatch; table: string } | undefined;
      for (const t of list.tables) {
        const own = t.matches.find(
          (m) => m.status === 'in_play' && m.lock === 'own' && !claimed.has(m.id),
        );
        if (own?.score?.lastTapSeq != null) {
          claimed.add(own.id);
          await play(own.id, t.id, {
            version: own.version,
            seq: own.score.lastTapSeq,
            points: [own.score.pointsA, own.score.pointsB],
            sets: setsFromGames(own.score.games),
            bestOf: own.bestOf,
            inPlay: true,
          });
          claimed.delete(own.id);
          pick = { m: own, table: t.id };
          break;
        }
      }
      if (pick) continue;
      // 2. Like a referee at a free table: the called match, else the head of the queue.
      for (const t of list.tables) {
        if (t.status !== 'free') continue;
        const waiting = t.matches.filter(
          (m) => (m.status === 'called' || m.status === 'scheduled') && !claimed.has(m.id),
        );
        const head =
          waiting.find((m) => m.status === 'called') ??
          [...waiting].sort(
            (a, b) => (a.queuePosition ?? Infinity) - (b.queuePosition ?? Infinity),
          )[0];
        if (head) {
          pick = { m: head, table: t.id };
          break;
        }
      }
      if (!pick) {
        await sleep(2000);
        continue;
      }
      claimed.add(pick.m.id);
      try {
        const started = await post(pick.m.id, 'start', {
          version: pick.m.version,
          refereeName: `Záťažový rozhodca ${n}`,
          firstServer: Math.random() < 0.5 ? 'A' : 'B',
        });
        if (started.status === 200) {
          counts.actions.starts++;
          const m = (started.body as { match: ServerMatchState }).match;
          await play(pick.m.id, pick.table, fromServer(m));
          await sleep(between(1000, 3000));
        } else {
          // A player busy at another table, or another referee was quicker.
          counts.actions.startsRefused++;
          await sleep(between(1000, 3000));
        }
      } finally {
        claimed.delete(pick.m.id);
      }
    }
  }

  await Promise.all(
    Array.from({ length: options.referees }, (_, i) => sleep(i * 300).then(() => referee(i + 1))),
  );
  clearInterval(progress);
  const durationSeconds = Math.round((performance.now() - t0) / 1000);
  log(
    `load: referees stopped after ${durationSeconds} s; waiting ${options.graceMs} ms for the last events`,
  );
  await sleep(options.graceMs);

  finished = true;
  for (const v of viewers) {
    if (v.reloadTimer) clearTimeout(v.reloadTimer);
    v.ws?.close(1000);
  }
  await Promise.race([Promise.all(phoneLives), sleep(500)]);
  lag.disable();

  return buildReport(
    {
      label: options.label,
      startedAt: startedAt.toISOString(),
      durationSeconds,
      referees: options.referees,
      viewers: counts.viewers,
      taps: counts.taps,
      actions: counts.actions,
      generatorLagP99Ms: Math.round(lag.percentile(99) / 1e6),
    },
    tracker.result(),
  );
}
