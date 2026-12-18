/**
 * LIV-008 / LIV-010: what the load test measured and whether it passed. Pure functions only (no clock, no I/O), so
 * the unit tests in `report.test.ts` pin the arithmetic.
 *
 * A *delivery* is one score event arriving at one subscribed screen. Its delay runs from the moment the referee's tap
 * request was sent to the moment the screen received the event (LIV-008: "within 2 seconds of the tap's request").
 * A screen that was subscribed to the table when the tap was sent and never got the event is a *missed* delivery; it
 * counts as slower than any limit, so it can only make the 95th percentile worse.
 */

/** LIV-008 item 1: 95% of score events reach a subscribed screen within 2 seconds of the tap's request. */
export const LIV_008_PERCENTILE = 95;
export const LIV_008_LIMIT_MS = 2000;

/**
 * The p-th percentile by the nearest-rank method: the smallest value with at least p% of the values at or below it.
 * `Infinity` entries (missed deliveries) sort last. Returns null for an empty list.
 */
export function percentile(values: readonly number[], p: number): number | null {
  if (!(p > 0 && p <= 100)) throw new RangeError('percentile: p must be in (0, 100]');
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.max(0, rank - 1)]!;
}

/** The key that ties a tap's answer to its score event: the match, the set and the score after the point. */
export function scoreKey(
  match: string,
  setIndex: number,
  points: readonly [number, number],
): string {
  return `${match}|${setIndex}|${points[0]}|${points[1]}`;
}

interface TrackedTap {
  key: string;
  sentAt: number;
  table: string;
  /** The screens subscribed to the table when the tap was sent. */
  expected: string[];
}

export interface DeliveryResult {
  /** Delay of every delivery that arrived, in ms. */
  delays: number[];
  /** Deliveries that never arrived although the screen stayed connected. */
  missed: number;
  /** Deliveries not counted because the screen closed on purpose (a hidden phone tab) before the event came. */
  excluded: number;
  /** Taps measured (applied taps that had at least one subscribed screen). */
  measuredTaps: number;
  /** For each measured tap, the delay of its slowest screen (Infinity when one missed it). */
  slowestPerTap: number[];
}

/**
 * Collects the send times of applied taps and the arrival times of score events, and pairs them at the end.
 * Times are numbers from one monotonic clock (the runner uses `performance.now()`).
 */
export class DeliveryTracker {
  private readonly taps: TrackedTap[] = [];
  /** key -> screen -> first arrival time. Events may arrive before the tap's HTTP answer, so arrivals are kept by key. */
  private readonly arrivals = new Map<string, Map<string, number>>();
  /** screen -> times it closed its socket on purpose. */
  private readonly leaves = new Map<string, number[]>();

  /** A tap the server applied: `sentAt` is when its request was sent, `expected` the screens subscribed then. */
  recordTap(tap: TrackedTap): void {
    this.taps.push(tap);
  }

  /** A score event reached a screen. Only the first arrival per screen counts. */
  recordArrival(screen: string, key: string, at: number): void {
    let byScreen = this.arrivals.get(key);
    if (!byScreen) {
      byScreen = new Map();
      this.arrivals.set(key, byScreen);
    }
    if (!byScreen.has(screen)) byScreen.set(screen, at);
  }

  /** A screen closed its socket on purpose (a phone whose tab was hidden, LIV-004 item 2). */
  recordLeave(screen: string, at: number): void {
    const list = this.leaves.get(screen) ?? [];
    list.push(at);
    this.leaves.set(screen, list);
  }

  result(): DeliveryResult {
    const out: DeliveryResult = {
      delays: [],
      missed: 0,
      excluded: 0,
      measuredTaps: 0,
      slowestPerTap: [],
    };
    for (const tap of this.taps) {
      const byScreen = this.arrivals.get(tap.key);
      let counted = 0;
      let slowest = -Infinity;
      for (const screen of tap.expected) {
        const at = byScreen?.get(screen);
        if (at !== undefined) {
          const delay = Math.max(0, at - tap.sentAt);
          out.delays.push(delay);
          slowest = Math.max(slowest, delay);
          counted++;
        } else if ((this.leaves.get(screen) ?? []).some((t) => t >= tap.sentAt)) {
          out.excluded++;
        } else {
          out.missed++;
          slowest = Infinity;
          counted++;
        }
      }
      if (counted > 0) {
        out.measuredTaps++;
        out.slowestPerTap.push(slowest);
      }
    }
    return out;
  }
}

export interface LoadCounts {
  label: string;
  /** ISO time the referees started (not a host, never a name). */
  startedAt: string;
  durationSeconds: number;
  referees: number;
  viewers: {
    planned: number;
    tv: number;
    phone: number;
    connectFailures: number;
    unexpectedCloses: number;
    hides: number;
    httpErrors: number;
  };
  taps: { sent: number; applied: number; failed: number; failedByStatus: Record<string, number> };
  actions: {
    starts: number;
    startsRefused: number;
    setsConfirmed: number;
    matchesFinished: number;
    failed: number;
  };
  /** p99 delay of the load generator's own event loop (ms): a large value means the generator, not the app, was slow. */
  generatorLagP99Ms: number | null;
}

export interface LoadReport extends LoadCounts {
  deliveries: {
    measuredTaps: number;
    arrived: number;
    missed: number;
    excluded: number;
    p50Ms: number | null;
    p95Ms: number | null;
    p99Ms: number | null;
    maxMs: number | null;
    withinLimitShare: number | null;
    slowestScreenP95Ms: number | null;
  };
  tapsPerSecond: number;
  checks: { name: string; passed: boolean; detail: string }[];
  passed: boolean;
}

const round = (n: number | null) => (n === null || !Number.isFinite(n) ? n : Math.round(n));

/** Builds the report and decides pass or fail against LIV-008 and LIV-010 item 1. */
export function buildReport(counts: LoadCounts, deliveries: DeliveryResult): LoadReport {
  const all = [...deliveries.delays, ...Array<number>(deliveries.missed).fill(Infinity)];
  const p95 = percentile(all, LIV_008_PERCENTILE);
  const within =
    all.length === 0 ? null : all.filter((d) => d <= LIV_008_LIMIT_MS).length / all.length;
  const checks = [
    {
      name: 'LIV-010: taps were sent',
      passed: counts.taps.sent > 0,
      detail: `${counts.taps.sent} taps sent`,
    },
    {
      name: 'LIV-010: no failed taps',
      passed: counts.taps.failed === 0,
      detail: `${counts.taps.failed} failed of ${counts.taps.sent}`,
    },
    {
      name: `LIV-008: ${LIV_008_PERCENTILE}% of score events reach a subscribed screen within ${LIV_008_LIMIT_MS} ms`,
      passed: p95 !== null && p95 <= LIV_008_LIMIT_MS,
      detail:
        p95 === null
          ? 'no deliveries measured'
          : `p${LIV_008_PERCENTILE} ${Number.isFinite(p95) ? `${Math.round(p95)} ms` : 'missed'} over ${all.length} deliveries`,
    },
  ];
  return {
    ...counts,
    deliveries: {
      measuredTaps: deliveries.measuredTaps,
      arrived: deliveries.delays.length,
      missed: deliveries.missed,
      excluded: deliveries.excluded,
      p50Ms: round(percentile(all, 50)),
      p95Ms: round(p95),
      p99Ms: round(percentile(all, 99)),
      maxMs: round(all.length === 0 ? null : Math.max(...all)),
      withinLimitShare: within,
      slowestScreenP95Ms: round(percentile(deliveries.slowestPerTap, LIV_008_PERCENTILE)),
    },
    tapsPerSecond:
      counts.durationSeconds > 0
        ? Math.round((counts.taps.sent / counts.durationSeconds) * 100) / 100
        : 0,
    checks,
    passed: checks.every((c) => c.passed),
  };
}

const ms = (n: number | null) => (n === null ? '–' : Number.isFinite(n) ? `${n} ms` : 'missed');

/** The report as Markdown: what `load/results/` keeps (LIV-010 item 2). Ids and counts only. */
export function formatReport(r: LoadReport): string {
  const statuses = Object.entries(r.taps.failedByStatus)
    .map(([s, n]) => `${s}: ${n}`)
    .join(', ');
  const lines = [
    `# Load test result: ${r.label}`,
    '',
    `**${r.passed ? 'PASS' : 'FAIL'}** · started ${r.startedAt} · ${r.durationSeconds} s · ${r.referees} referees · ` +
      `${r.viewers.planned} viewers (${r.viewers.tv} TV, ${r.viewers.phone} phone)`,
    '',
    '| Check | Result | Detail |',
    '|---|---|---|',
    ...r.checks.map((c) => `| ${c.name} | ${c.passed ? 'pass' : 'FAIL'} | ${c.detail} |`),
    '',
    '## Taps (LIV-010)',
    `- sent ${r.taps.sent} (${r.tapsPerSecond} per second), applied ${r.taps.applied}, failed ${r.taps.failed}${statuses ? ` (${statuses})` : ''}`,
    `- matches started ${r.actions.starts} (${r.actions.startsRefused} starts refused and retried), sets confirmed ${r.actions.setsConfirmed}, ` +
      `matches finished ${r.actions.matchesFinished}, other actions failed ${r.actions.failed}`,
    '',
    '## Tap to screen (LIV-008)',
    `- deliveries: ${r.deliveries.arrived} arrived, ${r.deliveries.missed} missed, ${r.deliveries.excluded} not counted (screen hidden on purpose), ` +
      `over ${r.deliveries.measuredTaps} taps`,
    `- p50 ${ms(r.deliveries.p50Ms)} · p95 ${ms(r.deliveries.p95Ms)} · p99 ${ms(r.deliveries.p99Ms)} · max ${ms(r.deliveries.maxMs)}`,
    `- within ${LIV_008_LIMIT_MS} ms: ${r.deliveries.withinLimitShare === null ? '–' : `${(r.deliveries.withinLimitShare * 100).toFixed(2)} %`}` +
      ` · p95 of each tap's slowest screen: ${ms(r.deliveries.slowestScreenP95Ms)}`,
    '',
    '## Viewers',
    `- connect failures ${r.viewers.connectFailures}, unexpected closes ${r.viewers.unexpectedCloses}, hidden-tab reconnects ${r.viewers.hides}, ` +
      `failed page loads ${r.viewers.httpErrors}`,
    `- load generator event-loop lag p99: ${ms(r.generatorLagP99Ms)}`,
    '',
  ];
  return lines.join('\n');
}
