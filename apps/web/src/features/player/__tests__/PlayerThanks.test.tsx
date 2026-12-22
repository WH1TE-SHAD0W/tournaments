// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/lib/i18n';
import { PlayerPage, PLAYER_BUFFET_POLL_MS, PLAYER_DOWN_POLL_MS, PLAYER_POLL_MS } from '../PlayerPage';
import { THANKS_MS } from '../useServingThanks';
import type { PlayerPageData } from '../player-model';

// SPN-010 and SPN-009 item 4: the thank-you in the QR card's place, and the page's pace. Real Slovak texts.

const playerGet = vi.fn();
const sponsorsGet = vi.fn();
const connection = vi.hoisted(() => ({ connected: true, wanted: true, since: 0 }));
vi.mock('@/lib/live', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/live')>()),
  useLiveTables: () => undefined,
  useLiveConnection: () => connection,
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

const at = (minute: number) => `2026-12-29T12:${String(minute).padStart(2, '0')}:00.000Z`;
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
const serve = (latest: string | null) => playerGet.mockImplementation(async () => ({ status: 200, json: async () => page(latest) }));
const qr = () => screen.queryByRole('region', { name: 'Tvoj QR kód' });
const thanks = () => screen.queryByRole('region', { name: 'Ďakujeme, že si prišiel!' });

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

beforeEach(async () => {
  await i18n.changeLanguage('sk');
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  vi.useFakeTimers();
  vi.clearAllMocks();
  connection.connected = true;
  window.history.replaceState(null, '', '/t/t1/player');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('SPN-010: the thank-you after a serving', () => {
  it('SPN-010 AC1, AC2, AC7: a serving replaces the QR card with every catering sponsor, its text and logo, and no other sponsor', async () => {
    await open(null, [
      sponsor('m', { name: 'Kováčska dielňa', category: 'main', cateringItem: null }),
      sponsor('c1', { logoUrl: '/api/public/t/t1/sponsors/c1/logo?v=abc', thankYouText: 'Dobrú chuť!' }),
      sponsor('c2', { name: 'Mäsiarstvo Horný', cateringItem: 'Klobása' }),
    ]);
    expect(qr()).toBeTruthy();
    serve(at(1));
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(qr()).toBeNull();
    const card = within(thanks()!);
    expect(card.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Hot dog dodal Pekáreň KováčDobrú chuť!', 'Klobása dodal Mäsiarstvo Horný']);
    expect(card.getByRole('presentation').getAttribute('src')).toBe('/api/public/t/t1/sponsors/c1/logo?v=abc');
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe('Ďakujeme, že si prišiel!');
  });

  it('SPN-010 AC3: the QR card returns after 2 minutes; a later serving thanks again', async () => {
    await open(null);
    serve(at(1));
    await advance(PLAYER_BUFFET_POLL_MS);
    await advance(THANKS_MS - 1_000);
    expect(thanks()).toBeTruthy();
    await advance(1_000);
    expect(thanks()).toBeNull();
    expect(qr()).toBeTruthy();
    serve(at(9));
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(thanks()).toBeTruthy();
  });

  it('SPN-010 AC3: "Zobraziť QR" brings the QR card back at once, focused, and the same serving does not thank again', async () => {
    await open(null);
    serve(at(1));
    await advance(PLAYER_BUFFET_POLL_MS);
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť QR' }));
    expect(qr()).toBeTruthy();
    expect(document.activeElement?.contains(qr())).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    await advance(3 * PLAYER_BUFFET_POLL_MS);
    expect(thanks()).toBeNull();
    serve(at(2));
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(thanks()).toBeTruthy();
  });

  it('SPN-010 AC3: when the time runs out the focus moves to the QR card only if the button had it', async () => {
    for (const focused of [true, false]) {
      await open(null);
      serve(at(1));
      await advance(PLAYER_BUFFET_POLL_MS);
      if (focused) screen.getByRole('button', { name: 'Zobraziť QR' }).focus();
      await advance(THANKS_MS);
      expect(qr()).toBeTruthy();
      expect(document.activeElement?.className.includes('player-buffet-card') ?? false).toBe(focused);
      cleanup();
    }
  });

  it('SPN-010 AC1: a serving that comes before the sponsors are read thanks once they are', async () => {
    await open(null, 'fails');
    serve(at(1));
    await advance(PLAYER_POLL_MS);
    expect(qr()).toBeTruthy();
    sponsorsGet.mockImplementation(async () => ({ ok: true, json: async () => ({ sponsors: [sponsor('c1')] }) }));
    await advance(PLAYER_POLL_MS);
    expect(thanks()).toBeTruthy();
  });

  it('SPN-010 AC3: a phone that slept through the 2 minutes shows the QR card when it wakes', async () => {
    await open(null);
    serve(at(1));
    await advance(PLAYER_BUFFET_POLL_MS);
    vi.setSystemTime(Date.now() + THANKS_MS);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(qr()).toBeTruthy();
  });

  it('SPN-010 AC5: with no catering sponsor, or when the sponsors cannot be read, the QR card stays', async () => {
    for (const sponsors of [[], [sponsor('m', { category: 'main' })], 'fails'] as const) {
      await open(null, sponsors as unknown[] | 'fails');
      serve(at(1));
      await advance(PLAYER_POLL_MS);
      expect(playerGet).toHaveBeenCalled();
      expect(qr()).toBeTruthy();
      expect(thanks()).toBeNull();
      cleanup();
      playerGet.mockClear();
    }
  });

  it('SPN-010 AC6: an old serving never thanks; a new one during the thank-you starts the 2 minutes again', async () => {
    await open(at(1));
    await advance(2 * PLAYER_BUFFET_POLL_MS);
    expect(thanks()).toBeNull();
    serve(at(2));
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(thanks()).toBeTruthy();
    await advance(THANKS_MS / 2);
    serve(at(4));
    await advance(PLAYER_BUFFET_POLL_MS);
    // Past the first serving's 2 minutes, inside the second's.
    await advance(THANKS_MS - PLAYER_BUFFET_POLL_MS);
    expect(thanks()).toBeTruthy();
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(thanks()).toBeNull();
  });

  it('SPN-010 AC6: an undone serving brings the QR card back with the next answer, also when an older one remains', async () => {
    for (const before of [null, at(1)]) {
      await open(before);
      serve(at(2));
      await advance(PLAYER_BUFFET_POLL_MS);
      expect(thanks()).toBeTruthy();
      serve(before);
      await advance(PLAYER_BUFFET_POLL_MS);
      expect(thanks()).toBeNull();
      expect(qr()).toBeTruthy();
      cleanup();
    }
  });
});

describe('SPN-009 AC4: how often the page asks', () => {
  const asks = async (ms: number) => {
    playerGet.mockClear();
    await advance(ms);
    return playerGet.mock.calls.length;
  };

  it('SPN-009 AC4: every 5 s while the card is on screen, also as the thank-you; every 30 s once it is scrolled away', async () => {
    await open(null, undefined, false);
    expect(await asks(PLAYER_POLL_MS - 1_000)).toBe(0);
    scroll(true);
    expect(await asks(3 * PLAYER_BUFFET_POLL_MS)).toBe(3);
    serve(at(1));
    await advance(PLAYER_BUFFET_POLL_MS);
    expect(thanks()).toBeTruthy();
    expect(await asks(2 * PLAYER_BUFFET_POLL_MS)).toBe(2);
    scroll(false);
    expect(await asks(PLAYER_POLL_MS)).toBe(1);
  });

  it('SPN-009 AC4: without a catering sponsor the usual pace stays, and the 3 s of a lost connection is kept', async () => {
    await open(null, []);
    expect(await asks(PLAYER_POLL_MS)).toBe(1);
    cleanup();
    connection.connected = false;
    await open(null);
    expect(await asks(2 * PLAYER_DOWN_POLL_MS)).toBe(2);
  });
});
