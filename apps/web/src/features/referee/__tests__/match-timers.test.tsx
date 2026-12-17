// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MatchTimers } from '../match-timers';
import { recordServerTime, resetServerClock, serverClockOffset, serverNow, formatElapsed } from '../server-clock';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

// The server's real time, and a phone clock that is five minutes fast.
const SERVER_NOW = Date.parse('2026-12-29T10:00:00.000Z');
const PHONE_SKEW_MS = 5 * 60_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  resetServerClock();
  vi.setSystemTime(SERVER_NOW + PHONE_SKEW_MS);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetServerClock();
});

describe('SCO-014 AC2: the timers use the server clock, not the phone clock alone', () => {
  it('SCO-014 AC2: the offset is taken from the server time in the answer, at the middle of the request', () => {
    // The request went out 2 s before the server's clock and came back 2 s later: the server was at SERVER_NOW.
    const sent = SERVER_NOW + PHONE_SKEW_MS - 2000;
    const received = SERVER_NOW + PHONE_SKEW_MS + 2000;
    recordServerTime(new Date(SERVER_NOW).toISOString(), sent, received);
    expect(serverClockOffset()).toBe(-PHONE_SKEW_MS);
    expect(serverNow()).toBe(SERVER_NOW);
  });

  it('SCO-014 AC2: the set timer runs from the server stamp of the set start, with the phone five minutes fast', () => {
    recordServerTime(new Date(SERVER_NOW).toISOString(), SERVER_NOW + PHONE_SKEW_MS, SERVER_NOW + PHONE_SKEW_MS);
    const setStart = new Date(SERVER_NOW - 65_000).toISOString();
    render(<MatchTimers setStartedAt={setStart} matchStartedAt={null} />);
    // Without the offset the phone clock would show 06:05; the server clock says 01:05.
    expect(screen.getByTestId('set-timer').textContent).toBe('01:05');
  });

  it('SCO-014 AC2: the timer moves on every second, from the server clock', () => {
    recordServerTime(new Date(SERVER_NOW).toISOString(), SERVER_NOW + PHONE_SKEW_MS, SERVER_NOW + PHONE_SKEW_MS);
    render(<MatchTimers setStartedAt={new Date(SERVER_NOW - 60_000).toISOString()} matchStartedAt={null} />);
    expect(screen.getByTestId('set-timer').textContent).toBe('01:00');
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByTestId('set-timer').textContent).toBe('01:03');
  });

  it('SCO-014 AC2: the match total runs from the first set start to now', () => {
    recordServerTime(new Date(SERVER_NOW).toISOString(), SERVER_NOW + PHONE_SKEW_MS, SERVER_NOW + PHONE_SKEW_MS);
    render(
      <MatchTimers
        setStartedAt={new Date(SERVER_NOW - 2 * 60_000).toISOString()}
        matchStartedAt={new Date(SERVER_NOW - 14 * 60_000 - 30_000).toISOString()}
      />,
    );
    expect(screen.getByTestId('match-timer').textContent).toBe('14:30');
  });

  it('SCO-014 AC2: no stamp shows a dash, not a made-up time', () => {
    render(<MatchTimers setStartedAt={null} matchStartedAt={null} />);
    expect(screen.getByTestId('set-timer').textContent).toBe('—');
    expect(screen.getByTestId('match-timer').textContent).toBe('—');
  });

  it('SCO-014 AC2: formatElapsed shows mm:ss and h:mm:ss from one hour on', () => {
    expect(formatElapsed(0)).toBe('00:00');
    expect(formatElapsed(59_999)).toBe('00:59');
    expect(formatElapsed(3_600_000)).toBe('1:00:00');
    expect(formatElapsed(-5000)).toBe('00:00');
  });
});
