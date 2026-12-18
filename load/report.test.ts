import { describe, expect, it } from 'vitest';
import {
  DeliveryTracker,
  LIV_008_LIMIT_MS,
  buildReport,
  formatReport,
  percentile,
  scoreKey,
  type LoadCounts,
} from './report.js';

// Pure arithmetic of the load test's report (LIV-008, LIV-010 item 1); the run itself needs a server and is the
// owner's job on staging (#407). Times are plain numbers from one monotonic clock.

const counts = (over: Partial<LoadCounts> = {}): LoadCounts => ({
  label: 'test',
  startedAt: '2026-12-18T10:00:00.000Z',
  durationSeconds: 100,
  referees: 10,
  viewers: {
    planned: 250,
    tv: 25,
    phone: 225,
    connectFailures: 0,
    unexpectedCloses: 0,
    hides: 0,
    httpErrors: 0,
  },
  taps: { sent: 200, applied: 200, failed: 0, failedByStatus: {} },
  actions: { starts: 10, startsRefused: 0, setsConfirmed: 5, matchesFinished: 2, failed: 0 },
  generatorLagP99Ms: 20,
  ...over,
});

/** A tracker with one tap per delay, each seen by one screen. */
function trackerWithDelays(delays: number[]): DeliveryTracker {
  const t = new DeliveryTracker();
  delays.forEach((d, i) => {
    const key = scoreKey('m1', 0, [i, 0]);
    t.recordTap({ key, sentAt: 1000 * i, table: 't1', expected: ['v1'] });
    t.recordArrival('v1', key, 1000 * i + d);
  });
  return t;
}

describe('percentile', () => {
  it('LIV-008: the 95th percentile is the nearest-rank value of 100 delays', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1); // 1..100
    expect(percentile(values, 95)).toBe(95);
    expect(percentile(values, 50)).toBe(50);
    expect(percentile(values, 100)).toBe(100);
  });

  it('LIV-008: the order of the delays does not matter and the list is not changed', () => {
    const values = [30, 10, 20];
    expect(percentile(values, 95)).toBe(30);
    expect(percentile(values, 34)).toBe(20);
    expect(values).toEqual([30, 10, 20]);
  });

  it('LIV-008: no delays give no percentile; a bad p is refused', () => {
    expect(percentile([], 95)).toBeNull();
    expect(() => percentile([1], 0)).toThrow(RangeError);
    expect(() => percentile([1], 101)).toThrow(RangeError);
  });

  it('LIV-008: a missed delivery (Infinity) sorts after every delay', () => {
    expect(percentile([5, Infinity, 7], 95)).toBe(Infinity);
    expect(percentile([5, Infinity, 7], 60)).toBe(7);
  });
});

describe('DeliveryTracker', () => {
  it('LIV-008: the delay runs from the tap request to the arrival at each subscribed screen', () => {
    const t = new DeliveryTracker();
    const key = scoreKey('m1', 1, [3, 2]);
    t.recordTap({ key, sentAt: 100, table: 't1', expected: ['v1', 'v2'] });
    t.recordArrival('v1', key, 150);
    t.recordArrival('v2', key, 400);
    t.recordArrival('v2', key, 900); // a second copy to the same screen does not count
    t.recordArrival('v3', key, 120); // a screen that did not follow the table when the tap was sent
    const r = t.result();
    expect(r.delays).toEqual([50, 300]);
    expect(r.missed).toBe(0);
    expect(r.measuredTaps).toBe(1);
    expect(r.slowestPerTap).toEqual([300]);
  });

  it('LIV-008: an event that arrives before the tap is recorded still pairs with it', () => {
    const t = new DeliveryTracker();
    const key = scoreKey('m1', 0, [1, 0]);
    t.recordArrival('v1', key, 130);
    t.recordTap({ key, sentAt: 100, table: 't1', expected: ['v1'] });
    expect(t.result().delays).toEqual([30]);
  });

  it('LIV-008: a screen that stayed connected and never got the event is a missed delivery', () => {
    const t = new DeliveryTracker();
    t.recordTap({ key: scoreKey('m1', 0, [1, 0]), sentAt: 100, table: 't1', expected: ['v1'] });
    const r = t.result();
    expect(r.missed).toBe(1);
    expect(r.slowestPerTap).toEqual([Infinity]);
  });

  it('LIV-008: a phone that hid its tab after the tap is not counted, one that hid before it and came back is', () => {
    const t = new DeliveryTracker();
    t.recordLeave('v1', 50); // left and came back before the tap
    t.recordLeave('v2', 150); // left after the tap was sent
    t.recordTap({
      key: scoreKey('m1', 0, [1, 0]),
      sentAt: 100,
      table: 't1',
      expected: ['v1', 'v2'],
    });
    const r = t.result();
    expect(r.missed).toBe(1);
    expect(r.excluded).toBe(1);
  });

  it('LIV-008: a tap with no subscribed screen is not measured', () => {
    const t = new DeliveryTracker();
    t.recordTap({ key: scoreKey('m1', 0, [1, 0]), sentAt: 100, table: 't1', expected: [] });
    expect(t.result().measuredTaps).toBe(0);
  });

  it('LIV-008: the same score in another set or match is another event', () => {
    expect(scoreKey('m1', 0, [3, 2])).not.toBe(scoreKey('m1', 1, [3, 2]));
    expect(scoreKey('m1', 0, [3, 2])).not.toBe(scoreKey('m2', 0, [3, 2]));
    expect(scoreKey('m1', 0, [3, 2])).not.toBe(scoreKey('m1', 0, [2, 3]));
  });
});

describe('buildReport', () => {
  it(`LIV-008: passes when the 95th percentile is exactly ${LIV_008_LIMIT_MS} ms`, () => {
    // 94 deliveries at 100 ms and 6 at the limit: the 95th of 100 sorted values is the limit itself.
    const atLimit = buildReport(
      counts(),
      trackerWithDelays([...Array(94).fill(100), ...Array(6).fill(LIV_008_LIMIT_MS)]).result(),
    );
    expect(atLimit.deliveries.p95Ms).toBe(LIV_008_LIMIT_MS);
    expect(atLimit.passed).toBe(true);
  });

  it('LIV-008: fails when the 95th percentile is one millisecond over the limit', () => {
    const over = buildReport(
      counts(),
      trackerWithDelays([...Array(94).fill(100), ...Array(6).fill(LIV_008_LIMIT_MS + 1)]).result(),
    );
    expect(over.deliveries.p95Ms).toBe(LIV_008_LIMIT_MS + 1);
    expect(over.passed).toBe(false);
    expect(over.checks.find((c) => c.name.startsWith('LIV-008'))?.passed).toBe(false);
  });

  it('LIV-008: missed deliveries count against the percentile', () => {
    const t = trackerWithDelays(Array(94).fill(100));
    for (let i = 0; i < 6; i++)
      t.recordTap({ key: scoreKey('m9', 0, [i, 0]), sentAt: 0, table: 't1', expected: ['v1'] });
    const r = buildReport(counts(), t.result());
    expect(r.deliveries.missed).toBe(6);
    expect(r.deliveries.p95Ms).toBe(Infinity);
    expect(r.passed).toBe(false);
    expect(formatReport(r)).toContain('p95 missed');
  });

  it('LIV-008: no measured deliveries is a fail, not a pass', () => {
    const r = buildReport(counts(), new DeliveryTracker().result());
    expect(r.deliveries.p95Ms).toBeNull();
    expect(r.passed).toBe(false);
  });

  it('LIV-010: one failed tap fails the run and is reported by status', () => {
    const r = buildReport(
      counts({ taps: { sent: 200, applied: 199, failed: 1, failedByStatus: { 'HTTP 409': 1 } } }),
      trackerWithDelays([10]).result(),
    );
    expect(r.passed).toBe(false);
    expect(r.checks.find((c) => c.name === 'LIV-010: no failed taps')?.passed).toBe(false);
    expect(formatReport(r)).toContain('failed 1 (HTTP 409: 1)');
  });

  it('LIV-010: a run with no failed taps and fast deliveries passes, and the report holds counts only', () => {
    const r = buildReport(counts(), trackerWithDelays([10, 20, 30]).result());
    expect(r.passed).toBe(true);
    expect(r.tapsPerSecond).toBe(2);
    const text = formatReport(r);
    expect(text).toContain('**PASS**');
    expect(text).not.toMatch(/https?:\/\//);
  });
});
