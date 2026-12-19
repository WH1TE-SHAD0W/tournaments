// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@/lib/i18n';
import { RpcError } from '@/lib/rpc';
import { BuffetScanner, SCAN_INTERVAL_MS } from '../BuffetScanner';

const ID = '4f1c2b9e-7d3a-4c55-9a10-2b6f8e0d1a77';

const mocks = vi.hoisted(() => ({ frames: [] as Array<string | null>, lookup: vi.fn(), kind: 'native' as 'native' | 'jsqr' }));
vi.mock('../qr-decode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../qr-decode')>()),
  createFrameDecoder: async () => ({ kind: mocks.kind, decode: async () => mocks.frames.shift() ?? null }),
}));
vi.mock('../buffet-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../buffet-api')>()),
  fetchBuffetPlayer: (...args: unknown[]) => mocks.lookup(...args),
}));

let stopped = 0;
let requested: MediaStreamConstraints | undefined;
function camera(answer: 'ok' | 'denied' | 'none') {
  stopped = 0;
  const stream = { getTracks: () => [{ stop: () => (stopped += 1) }] } as unknown as MediaStream;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: answer === 'none' ? undefined : {
      getUserMedia: vi.fn(async (constraints: MediaStreamConstraints) => {
        requested = constraints;
        if (answer === 'denied') throw new DOMException('Permission denied', 'NotAllowedError');
        return stream;
      }),
    },
  });
}

beforeEach(() => {
  mocks.frames.length = 0;
  mocks.lookup.mockReset();
  Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: () => Promise.resolve() });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderScanner(over: Partial<Parameters<typeof BuffetScanner>[0]> = {}) {
  const props = { tournamentId: 't-bufet', onFound: vi.fn(), onUnavailable: vi.fn(), onClose: vi.fn(), onSessionEnded: vi.fn(), ...over };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BuffetScanner {...props} />
    </QueryClientProvider>,
  );
  return props;
}

const frames = async (n: number) => {
  for (let i = 0; i < n; i += 1) await act(async () => vi.advanceTimersByTimeAsync(SCAN_INTERVAL_MS));
};

describe('BUF-009: the buffet scans the player\'s QR code', () => {
  it('BUF-009 AC1: the back camera opens; a decoded player id is looked up and opens that player\'s popup', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    camera('ok');
    mocks.lookup.mockResolvedValue({ id: ID, name: 'Mária Kováčová', received: false, receivedAt: null });
    const props = renderScanner();
    expect(await screen.findByText('Namier kameru na QR kód z karty hráča.')).toBeTruthy();
    expect(requested).toEqual({ video: { facingMode: 'environment' }, audio: false });
    mocks.frames.push(null, ID);
    await frames(3);
    await waitFor(() => expect(props.onFound).toHaveBeenCalledWith(ID));
    expect(mocks.lookup).toHaveBeenCalledWith('t-bufet', ID);
    // BUF-009 item 5: the camera stops once the code is read.
    expect(stopped).toBe(1);
  });

  it('BUF-009 AC2: text that is not an id, or an id that is not a player of this tournament, says "unknown code" and confirms nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    camera('ok');
    mocks.lookup.mockRejectedValue(new RpcError(404, 'NOT_FOUND'));
    const props = renderScanner();
    await screen.findByText('Namier kameru na QR kód z karty hráča.');
    mocks.frames.push('https://example.test/nie-je-to-hrac');
    await frames(2);
    expect((await screen.findByRole('alert')).textContent).toBe('Neznámy kód. Tento QR kód nepatrí hráčovi tohto turnaja.');
    expect(mocks.lookup).not.toHaveBeenCalled();
    mocks.frames.push('11111111-1111-4111-8111-111111111111');
    await frames(2);
    await waitFor(() => expect(mocks.lookup).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('alert').textContent).toMatch(/Neznámy kód/);
    expect(props.onFound).not.toHaveBeenCalled();
  });

  it.each(['denied', 'none'] as const)('BUF-009 AC3: with the camera %s the page shows the search instead', async (answer) => {
    camera(answer);
    const props = renderScanner();
    await waitFor(() => expect(props.onUnavailable).toHaveBeenCalledTimes(1));
    expect(props.onFound).not.toHaveBeenCalled();
  });

  it('BUF-009 AC5: closing the scanner stops the camera', async () => {
    camera('ok');
    const props = renderScanner();
    await screen.findByText('Namier kameru na QR kód z karty hráča.');
    fireEvent.click(screen.getByRole('button', { name: 'Zavrieť skener' }));
    expect(props.onClose).toHaveBeenCalled();
    cleanup();
    expect(stopped).toBe(1);
  });

  it('BUF-009 AC1: a session that ended while scanning goes back to the PIN screen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    camera('ok');
    mocks.lookup.mockRejectedValue(new RpcError(401, 'UNAUTHORIZED'));
    const props = renderScanner();
    await screen.findByText('Namier kameru na QR kód z karty hráča.');
    mocks.frames.push(ID);
    await frames(2);
    await waitFor(() => expect(props.onSessionEnded).toHaveBeenCalled());
  });
});
