// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/lib/i18n';
import { PlayerPage, PLAYER_BUFFET_POLL_MS, PLAYER_DOWN_POLL_MS, PLAYER_POLL_MS } from '../PlayerPage';
import { THANKS_MS, useServingThanks } from '../useServingThanks';
import { resetPlayerClock } from '../player-clock';
import type { PlayerPageData } from '../player-model';

// SPN-010 and SPN-009 item 4: the thank-you popup over the page, and the page's pace. Real Slovak texts.

const playerGet = vi.fn();
const sponsorsGet = vi.fn();
const connection = vi.hoisted(() => ({ connected: true, wanted: true, since: 0 }));
/** LIV-011: plays the socket's player subscription; `subscribed` is whether the server has confirmed it. */
const live = vi.hoisted(() => ({
  subscribed: false,
  token: null as string | null,
  handlers: null as null | { onServing: (at: string | null) => void; onSubscribed: () => void },
}));
vi.mock('@/lib/live', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/live')>()),
  useLiveTables: () => undefined,
  useLiveConnection: () => connection,
  useLivePlayer: (token: string | null, handlers: NonNullable<typeof live.handlers>) => {
    live.token = token;
    live.handlers = handlers;
    return live.subscribed;
  },
}));
// The header's links need a router; they are not part of this.
vi.mock('../../tournament-site/SignInLinks', () => ({ SignInLinks: () => null }));
vi.mock('@/lib/api', () => ({
  api: {
    api: {
      player: { $get: (...args: unknown[]) => playerGet(...args) },
      public: { t: { ':tournamentId': { sponsors: { $get: (...args: unknown[]) => sponsorsGet(...args) } } } },
    },
  },
}));

// jsdom has no IntersectionObserver: each test says whether the card is on screen.
let scroll: (onScreen: boolean) => void = () => undefined;
class FakeObserver {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(element: Element) {
    expect(element.className).toContain('player-buffet-card');
    scroll = (isIntersecting) => act(() => this.callback([{ isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
  }
  disconnect() {}
}

const NOW = Date.parse('2026-12-29T12:00:00.000Z');
/** A serving `s` seconds before the phone's clock now. */
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const page = (latestServingAt: string | null): PlayerPageData => ({
  player: { id: 'p-jakub', name: 'Jakub Kováč', withdrawn: false },
  ineligible: false, latestServingAt, division: null, group: null, matches: [], nextMatch: null, called: null,
});
const sponsor = (id: string, over: Record<string, unknown> = {}) => ({
  id, name: 'Pekáreň Kováč', category: 'catering', publicText: null, websiteUrl: null, logoUrl: null, cateringItem: 'Hot dog', thankYouText: null, ...over,
});

const SETTLE_MS = 20;
/** Moves the clock, then lets the answers that came at its last moment reach the page (the query client hands them over on a timer of its own). */
const advance = async (ms: number) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await act(async () => { await vi.advanceTimersByTimeAsync(SETTLE_MS); });
};
/** The next answers carry `latest`; `serverDate` (ms) is the answer's `Date` header, as the server's clock reads it. */
const serve = (latest: string | null, serverDate?: () => number) =>
  playerGet.mockImplementation(async () => ({
    status: 200,
    headers: new Headers(serverDate ? { date: new Date(serverDate()).toUTCString() } : {}),
    json: async () => page(latest),
  }));
const qr = () => screen.queryByRole('region', { name: 'Tvoj QR kód' });
const popup = () => screen.queryByRole('dialog', { name: 'Ďakujeme za účasť!' });

async function open(first: string | null, sponsors: unknown[] | 'fails' = [sponsor('c1')], onScreen = true) {
  sponsorsGet.mockImplementation(async () => (sponsors === 'fails' ? { ok: false } : { ok: true, json: async () => ({ sponsors }) }));
  serve(first);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PlayerPage token="test-token-not-real-page-0002" initialData={page(first)} initialUpdatedAt={Date.now()} onGone={vi.fn()} />
    </QueryClientProvider>,
  );
  scroll(onScreen);
  await advance(0);
}

/** Opens the page with no serving, then lets the next check (in 5 s) bring one that is `age` seconds old by then. */
async function servedAt(age: number, sponsors?: unknown[] | 'fails') {
  await open(null, sponsors);
  serve(new Date(Date.now() + PLAYER_BUFFET_POLL_MS - age * 1000).toISOString());
  await advance(PLAYER_BUFFET_POLL_MS);
}

beforeEach(async () => {
  await i18n.changeLanguage('sk');
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  resetPlayerClock();
  connection.connected = true;
  live.subscribed = false;
  live.handlers = null;
  window.history.replaceState(null, '', '/t/t1/player');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetPlayerClock();
  window.history.replaceState(null, '', '/');
});

describe('SPN-010: the thank-you popup after a serving', () => {
  it('SPN-010 AC1, AC2, AC7: a serving opens a popup over the page with every catering sponsor, its text and logo, and the hint; the QR card stays', async () => {
    await servedAt(1, [
      sponsor('m', { name: 'Kováčska dielňa', category: 'main', cateringItem: null }),
      sponsor('c1', { logoUrl: '/api/public/t/t1/sponsors/c1/logo?v=abc', thankYouText: 'Dobrú chuť!' }),
      sponsor('c2', { name: 'Mäsiarstvo Horný', cateringItem: 'Klobása' }),
    ]);
    const dialog = popup();
    expect(dialog).toBeTruthy();
    expect(dialog!.getAttribute('aria-modal')).toBe('true');
    const box = within(dialog!);
    expect(box.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Jedlo zabezpečuje Pekáreň KováčDobrú chuť!', 'Jedlo zabezpečuje Mäsiarstvo Horný']);
    expect(box.getByRole('presentation').getAttribute('src')).toBe('/api/public/t/t1/sponsors/c1/logo?v=abc');
    expect(box.getByText('Ťukni kamkoľvek a okno sa zavrie.')).toBeTruthy();
    // The catering item and other sponsors are not named.
    expect(dialog!.textContent).not.toContain('Hot dog');
    expect(dialog!.textContent).not.toContain('Kováčska dielňa');
    // The QR card is never replaced.
    expect(qr()).toBeTruthy();
  });

  it('SPN-010 AC3: a tap on the popup, a tap on the dimmed page and Escape each close it; the same serving does not open it again', async () => {
    for (const how of ['popup', 'backdrop', 'escape'] as const) {
      await servedAt(1);
      const dialog = popup()!;
      if (how === 'popup') fireEvent.click(within(dialog).getByText('Ďakujeme za účasť!'));
      if (how === 'backdrop') fireEvent.click(dialog.parentElement!);
      if (how === 'escape') fireEvent.keyDown(document, { key: 'Escape' });
      expect(popup()).toBeNull();
      expect(qr()).toBeTruthy();
      await advance(3 * PLAYER_BUFFET_POLL_MS);
      expect(popup()).toBeNull();
      cleanup();
    }
  });

  it('SPN-010 AC7: a drag that scrolls the list is not a tap and does not close the popup; a short tap still does', async () => {
    await servedAt(1);
    const list = within(popup()!).getByRole('list');
    fireEvent.pointerDown(list, { clientX: 100, clientY: 400 });
    fireEvent.click(list, { clientX: 100, clientY: 250 });
    expect(popup()).toBeTruthy();
    fireEvent.pointerDown(list, { clientX: 100, clientY: 400 });
    fireEvent.click(list, { clientX: 104, clientY: 404 });
    expect(popup()).toBeNull();
  });

  it('SPN-010 AC3: it closes by itself once the serving is more than 2 minutes old; a later serving opens it again', async () => {
    await servedAt(5);
    expect(popup()).toBeTruthy();
    // Opened 5 s after the serving: it stays until the serving is 120 s old, then closes.
    await advance(THANKS_MS - 5_000 - PLAYER_BUFFET_POLL_MS);
    expect(popup()).toBeTruthy();
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(popup()).toBeNull();
    serve(ago(0));
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(popup()).toBeTruthy();
  });

  it('SPN-010 AC3: a phone that slept past the 2 minutes closes the popup when it wakes', async () => {
    await servedAt(1);
    vi.setSystemTime(Date.now() + THANKS_MS);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(popup()).toBeNull();
    expect(qr()).toBeTruthy();
  });

  it('SPN-010 AC5: with no catering sponsor, or when the sponsors cannot be read, the popup still opens without sponsor lines', async () => {
    for (const sponsors of [[], [sponsor('m', { category: 'main' })], 'fails'] as const) {
      await servedAt(1, sponsors as unknown[] | 'fails');
      const dialog = popup();
      expect(dialog).toBeTruthy();
      expect(within(dialog!).queryAllByRole('listitem')).toHaveLength(0);
      expect(within(dialog!).getByText('Ťukni kamkoľvek a okno sa zavrie.')).toBeTruthy();
      cleanup();
    }
  });

  it('SPN-010 AC6: a serving the page found on opening never opens it; a new one while it is open counts its 2 minutes from the new serving', async () => {
    await open(ago(1));
    await advance(2 * PLAYER_BUFFET_POLL_MS);
    expect(popup()).toBeNull();
    serve(ago(0));
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(popup()).toBeTruthy();
    await advance(THANKS_MS / 2);
    serve(ago(0));
    await advance(PLAYER_BUFFET_POLL_MS);
    // Past the first serving's 2 minutes, inside the second's.
    await advance(THANKS_MS / 2);
    expect(popup()).toBeTruthy();
    await advance(THANKS_MS / 2);
    expect(popup()).toBeNull();
  });

  it('SPN-010 AC6: an undone serving closes the popup with the next answer, also when an older one remains', async () => {
    for (const before of [null, 'older'] as const) {
      const older = before ? ago(600) : null;
      await open(older);
      serve(ago(0));
      await advance(PLAYER_BUFFET_POLL_MS);
      expect(popup()).toBeTruthy();
      serve(older);
      await advance(PLAYER_BUFFET_POLL_MS);
      expect(popup()).toBeNull();
      expect(qr()).toBeTruthy();
      cleanup();
    }
  });

  it('SPN-010 AC7: focus moves into the popup and goes back where it was when it closes', async () => {
    await open(null);
    const before = document.createElement('button');
    document.body.appendChild(before);
    before.focus();
    serve(ago(0));
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(document.activeElement).toBe(popup());
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(popup());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(before);
    before.remove();
  });

  it('SPN-010 AC8: on the page, a serving 119 s old opens the popup; one 121 s old does not, and later answers with it open nothing', async () => {
    await servedAt(119);
    expect(popup()).toBeTruthy();
    cleanup();
    await servedAt(121);
    expect(popup()).toBeNull();
    await advance(3 * PLAYER_BUFFET_POLL_MS);
    expect(popup()).toBeNull();
    expect(qr()).toBeTruthy();
  });

  it('SPN-010 AC8: with an injected clock, a serving 119 s or exactly 120 s old opens; 121 s does not, and still counts as seen', () => {
    const served = '2026-12-29T12:00:00.000Z';
    for (const [age, opens] of [[119, true], [120, true], [121, false]] as const) {
      const now = () => Date.parse(served) + age * 1000;
      const hook = renderHook(({ latest }) => useServingThanks(latest, now), { initialProps: { latest: null as string | null } });
      hook.rerender({ latest: served });
      expect(hook.result.current.thanking).toBe(opens);
      hook.unmount();
    }
  });

  it("SPN-010 AC8: the age is counted on the server's clock from the answer's Date header, not the phone's", async () => {
    // The phone's clock is 10 minutes ahead of the server's.
    const AHEAD = 10 * 60_000;
    const server = () => Date.now() - AHEAD;
    await open(null);
    serve(null, server);
    await advance(PLAYER_BUFFET_POLL_MS);
    // A serving 30 s old on the server's clock: 10.5 minutes old on the phone's, yet it opens.
    serve(new Date(server() - 30_000).toISOString(), server);
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(popup()).toBeTruthy();
    cleanup();
    resetPlayerClock();
    // The phone's clock is 10 minutes behind: a serving 5 minutes old on the server looks new to the phone, but opens nothing.
    const behind = () => Date.now() + AHEAD;
    await open(null);
    serve(null, behind);
    await advance(PLAYER_BUFFET_POLL_MS);
    serve(new Date(behind() - 5 * 60_000).toISOString(), behind);
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(popup()).toBeNull();
  });
});

describe('SPN-009 AC4: how often the page asks', () => {
  const asks = async (ms: number) => {
    playerGet.mockClear();
    await advance(ms);
    return playerGet.mock.calls.length;
  };

  it('SPN-009 AC4: every 5 s while the card is on screen, also while the popup is open; every 30 s once it is scrolled away', async () => {
    await open(null, undefined, false);
    expect(await asks(PLAYER_POLL_MS - 1_000)).toBe(0);
    scroll(true);
    expect(await asks(3 * PLAYER_BUFFET_POLL_MS)).toBe(3);
    serve(ago(0));
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(popup()).toBeTruthy();
    expect(await asks(2 * PLAYER_BUFFET_POLL_MS)).toBe(2);
    scroll(false);
    expect(await asks(PLAYER_POLL_MS)).toBe(1);
  });

  it('SPN-009 AC4: without a catering sponsor it still asks every 5 s, and the 3 s of a lost connection is kept', async () => {
    await open(null, []);
    expect(await asks(3 * PLAYER_BUFFET_POLL_MS)).toBe(3);
    cleanup();
    connection.connected = false;
    await open(null);
    expect(await asks(2 * PLAYER_DOWN_POLL_MS)).toBe(2);
  });
});

describe('LIV-011: the popup opens at once from the socket', () => {
  const asks = async (ms: number) => {
    playerGet.mockClear();
    await advance(ms);
    return playerGet.mock.calls.length;
  };
  /** The server's `serving` event for this page's player. */
  const pushed = async (latestServingAt: string | null) => {
    await act(async () => live.handlers!.onServing(latestServingAt));
    // the query client hands the new data to the page on a timer of its own; the clock moves by SETTLE_MS only
    await advance(0);
  };

  it('LIV-011 AC4, SPN-010 AC1: a serving event opens the popup without waiting for the next check; an undo event closes it', async () => {
    live.subscribed = true;
    await open(null);
    expect(live.token).toBe('test-token-not-real-page-0002');
    playerGet.mockClear();
    await pushed(ago(0));
    expect(popup()).toBeTruthy();
    expect(playerGet).not.toHaveBeenCalled();
    await pushed(null);
    expect(popup()).toBeNull();
  });

  it('LIV-011 AC4, SPN-010 AC8: an event for a serving more than 2 minutes old opens nothing', async () => {
    live.subscribed = true;
    await open(null);
    await pushed(ago(121));
    expect(popup()).toBeNull();
  });

  it('LIV-011 AC4: an answer that was on its way before the event cannot close the popup it opened', async () => {
    await open(null);
    let answer: (value: unknown) => void = () => undefined;
    playerGet.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await advance(PLAYER_BUFFET_POLL_MS);
    await pushed(ago(0));
    expect(popup()).toBeTruthy();
    await act(async () => answer({ status: 200, headers: new Headers(), json: async () => page(null) }));
    await advance(0);
    expect(popup()).toBeTruthy();
  });

  it('LIV-011 AC4: each confirmation of the subscription reads the answer once', async () => {
    live.subscribed = true;
    await open(null);
    playerGet.mockClear();
    await act(async () => live.handlers!.onSubscribed());
    await advance(0);
    expect(playerGet).toHaveBeenCalledTimes(1);
  });

  it('SPN-009 AC4, LIV-011 AC5: with the subscription confirmed the 5 s check stops; without it the 5 s check is the fallback', async () => {
    live.subscribed = true;
    await open(null);
    expect(await asks(3 * PLAYER_BUFFET_POLL_MS)).toBe(0);
    cleanup();
    live.subscribed = false;
    await open(null);
    expect(await asks(3 * PLAYER_BUFFET_POLL_MS)).toBe(3);
  });
});
