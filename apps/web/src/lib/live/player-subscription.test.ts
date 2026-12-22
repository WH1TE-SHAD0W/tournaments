import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { createLiveClient, LIVE_LIMITS, type LiveClient } from './client';
import { FakeSocket, fakeVisibility } from './test-support';

// LIV-011 items 2, 4 and 5 (#1457): the socket follows the player's own servings. Placeholder token only.

const TOKEN = 'example-not-a-secret';
let client: LiveClient;
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const last = () => FakeSocket.all[FakeSocket.all.length - 1]!;
const playerMessages = (ws: FakeSocket) => (ws.sent as unknown as Array<Record<string, unknown>>).filter((m) => m.type === 'subscribe-player');

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  client = createLiveClient({
    queryClient: new QueryClient(),
    url: 'ws://test.example/ws?tournament=current',
    createSocket: (u) => new FakeSocket(u),
    visibility: fakeVisibility(),
    random: () => 0.5,
  });
});
afterEach(() => {
  client.dispose();
  vi.useRealTimers();
});

async function following() {
  const onServing = vi.fn();
  const onSubscribed = vi.fn();
  const handle = client.followPlayer(TOKEN, { onServing, onSubscribed });
  await tick();
  const ws = last();
  ws.open();
  return { ws, handle, onServing, onSubscribed };
}

describe('LIV-011: the player page follows its own servings', () => {
  it('LIV-011 AC2: the socket opens for the player alone and sends the token in a message, never in the URL', async () => {
    const { ws } = await following();
    expect(ws.url).not.toContain(TOKEN);
    expect(playerMessages(ws)).toEqual([{ type: 'subscribe-player', token: TOKEN }]);
    expect(client.playerStatus()).toBe('off');
    ws.receive({ type: 'subscribed-player' });
    expect(client.playerStatus()).toBe('confirmed');
  });

  it('LIV-011 AC4: a serving event reaches the page as the latest serving; one before the confirmation is ignored', async () => {
    const { ws, onServing, onSubscribed } = await following();
    ws.receive({ type: 'serving', tournament: 'current', latestServingAt: '2026-12-29T12:00:00.000Z' });
    expect(onServing).not.toHaveBeenCalled();
    ws.receive({ type: 'subscribed-player' });
    expect(onSubscribed).toHaveBeenCalledTimes(1);
    ws.receive({ type: 'serving', tournament: 'current', latestServingAt: '2026-12-29T12:00:00.000Z' });
    ws.receive({ type: 'serving', tournament: 'current', latestServingAt: null });
    expect(onServing.mock.calls).toEqual([['2026-12-29T12:00:00.000Z'], [null]]);
  });

  it('LIV-011 AC2: after INVALID_PLAYER the page does not ask again on that socket, and the socket stays open', async () => {
    const { ws } = await following();
    ws.receive({ type: 'error', code: 'INVALID_PLAYER' });
    expect(client.playerStatus()).toBe('off');
    expect(ws.closedByClient).toBeNull();
    ws.receive({ type: 'resync' });
    await tick(LIVE_LIMITS.resyncSpreadMs + 1000);
    expect(playerMessages(ws)).toHaveLength(1);
    expect(last()).toBe(ws);
  });

  it('LIV-011 AC4: after a resync, and on a new socket after a reconnect, the page subscribes again and reads its answer once more', async () => {
    const { ws, onSubscribed } = await following();
    ws.receive({ type: 'subscribed-player' });
    ws.receive({ type: 'resync' });
    expect(client.playerStatus()).toBe('off');
    expect(playerMessages(ws)).toHaveLength(2);
    ws.receive({ type: 'subscribed-player' });
    expect(onSubscribed).toHaveBeenCalledTimes(2);

    ws.serverClose(1012);
    expect(client.playerStatus()).toBe('off');
    await tick(LIVE_LIMITS.reconnectMaxMs);
    const next = last();
    expect(next).not.toBe(ws);
    next.open();
    expect(playerMessages(next)).toEqual([{ type: 'subscribe-player', token: TOKEN }]);
    next.receive({ type: 'subscribed-player' });
    expect(onSubscribed).toHaveBeenCalledTimes(3);
    expect(client.playerStatus()).toBe('confirmed');
  });

  it('LIV-011 AC5: UNAVAILABLE leaves the subscription unconfirmed (the page keeps its 5 s check) and is asked again after a resync', async () => {
    const { ws } = await following();
    ws.receive({ type: 'error', code: 'UNAVAILABLE', player: true });
    expect(client.playerStatus()).toBe('off');
    expect(last()).toBe(ws);
    ws.receive({ type: 'resync' });
    expect(playerMessages(ws)).toHaveLength(2);
  });

  it('LIV-011 AC2: releasing the player closes a socket nothing else needs, and its events are ignored', async () => {
    const { ws, handle, onServing } = await following();
    ws.receive({ type: 'subscribed-player' });
    handle.release();
    await tick();
    expect(client.playerStatus()).toBe('off');
    ws.receive({ type: 'serving', tournament: 'current', latestServingAt: null });
    expect(onServing).not.toHaveBeenCalled();
    expect(ws.closedByClient).not.toBeNull();
  });

  it('LIV-011 AC2, AC3: releasing one player and following another on the same open socket asks for the new one; the old one\u2019s events do not reach it', async () => {
    const { ws, handle } = await following();
    ws.receive({ type: 'subscribed-player' });
    handle.release();
    const onServing = vi.fn();
    client.followPlayer('example-not-a-secret-2', { onServing, onSubscribed: vi.fn() });
    await tick();
    expect(last()).toBe(ws);
    expect(client.playerStatus()).toBe('off');
    expect(playerMessages(ws)).toEqual([
      { type: 'subscribe-player', token: TOKEN },
      { type: 'subscribe-player', token: 'example-not-a-secret-2' },
    ]);
    ws.receive({ type: 'serving', tournament: 'current', latestServingAt: null });
    expect(onServing).not.toHaveBeenCalled();
    ws.receive({ type: 'subscribed-player' });
    expect(client.playerStatus()).toBe('confirmed');
  });

  it('LIV-011 AC2: following the same player again after a release keeps the subscription the socket already has', async () => {
    const { ws, handle } = await following();
    ws.receive({ type: 'subscribed-player' });
    handle.release();
    client.followPlayer(TOKEN, { onServing: vi.fn(), onSubscribed: vi.fn() });
    await tick();
    expect(playerMessages(ws)).toHaveLength(1);
    expect(client.playerStatus()).toBe('confirmed');
  });

  it('LIV-011 AC3: an answer still due for the previous player does not confirm the new one', async () => {
    const { ws, handle } = await following();
    handle.release();
    const onServing = vi.fn();
    client.followPlayer('example-not-a-secret-2', { onServing, onSubscribed: vi.fn() });
    await tick();
    expect(playerMessages(ws)).toHaveLength(2);
    ws.receive({ type: 'subscribed-player' });
    expect(client.playerStatus()).toBe('off');
    ws.receive({ type: 'serving', tournament: 'current', latestServingAt: null });
    expect(onServing).not.toHaveBeenCalled();
    ws.receive({ type: 'subscribed-player' });
    expect(client.playerStatus()).toBe('confirmed');
  });
});
