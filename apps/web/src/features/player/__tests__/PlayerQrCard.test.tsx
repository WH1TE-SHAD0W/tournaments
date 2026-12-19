// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QRCodeSVG } from 'qrcode.react';
import { PlayerQrCard } from '../PlayerQrCard';
import { qrPayloadOf } from '../player-model';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const PLAYER_ID = '4f1c2b9e-7d3a-4c55-9a10-2b6f8e0d1a77';
const TOKEN = 'test-token-not-real-qr-0001';

/** The modules of a QR as drawn: the dark path of the SVG. Same path ⇔ same encoded payload (same level and size). */
function modulesOf(svg: Element | string): string {
  const html = typeof svg === 'string' ? svg : svg.outerHTML;
  const paths = [...html.matchAll(/<path[^>]* d="([^"]+)"/g)].map((m) => m[1]);
  // qrcode.react draws the background first, then the dark modules.
  return paths[paths.length - 1] ?? '';
}

function reference(value: string): string {
  return modulesOf(
    renderToStaticMarkup(<QRCodeSVG value={value} size={240} level="M" includeMargin bgColor="#FFFFFF" fgColor="#0B0B10" />),
  );
}

afterEach(cleanup);

describe('PlayerQrCard (BUF-008)', () => {
  it('BUF-008 AC2: the QR payload equals the player id exactly, never a URL, name or token', () => {
    expect(qrPayloadOf({ id: PLAYER_ID })).toBe(PLAYER_ID);
    render(<PlayerQrCard playerId={PLAYER_ID} />);
    const drawn = modulesOf(screen.getByTestId('player-qr'));
    expect(drawn).not.toBe('');
    // The drawn code is the encoding of the bare id ...
    expect(drawn).toBe(reference(PLAYER_ID));
    // ... and not of anything that also carries the token, a link or the name.
    for (const other of [TOKEN, `${PLAYER_ID}${TOKEN}`, `${PLAYER_ID}?token=${TOKEN}`, `https://example.test/t/x/player?token=${TOKEN}`, `${PLAYER_ID} Jakub Kováč`]) {
      expect(drawn).not.toBe(reference(other));
    }
    expect(document.body.innerHTML).not.toContain(TOKEN);
  });

  it('BUF-008 AC1: the card is titled "Tvoj QR kód", is large enough to scan and asks to raise the brightness', () => {
    render(<PlayerQrCard playerId={PLAYER_ID} />);
    expect(screen.getByRole('heading', { name: 'qr.heading' })).toBeTruthy();
    const svg = screen.getByTestId('player-qr');
    expect(Number(svg.getAttribute('width'))).toBeGreaterThanOrEqual(200);
    expect(screen.getByRole('img', { name: 'qr.imageLabel' })).toBe(svg);
    expect(screen.getByText('qr.brightness')).toBeTruthy();
  });

  it('BUF-008 AC4: without an id no code is drawn and the card shows an error state', () => {
    for (const id of [undefined, null, '', '   ']) {
      expect(qrPayloadOf({ id })).toBeNull();
      render(<PlayerQrCard playerId={id} />);
      expect(screen.queryByTestId('player-qr')).toBeNull();
      expect(screen.getByRole('status').textContent).toBe('qr.unavailable');
      cleanup();
    }
  });
});
