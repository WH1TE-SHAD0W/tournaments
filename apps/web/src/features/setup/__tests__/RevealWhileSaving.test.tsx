// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { SetupScreen } from '../SetupScreen';

// ADM-004 item 5, BUF-001 item 2 (#1222): "Show current PIN" never ends in nothing while the tournament version moves.
// Synthetic values only. Both the save and the PIN read can be held, so the test decides which answers first.
interface Stored { name: string; venue: string; date: string; status: 'Draft'; refereePinSet: boolean; buffetPinSet: boolean; version: string }

const OLD_PIN = '11112222';
const NEW_PIN = '33334444';

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

function fakeServer(holdReads = 0, { loseSaveAnswer = false } = {}) {
  const stored: Stored = { name: 'Rally — Slovenský pohár', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet: true, buffetPinSet: true, version: 'v1' };
  let pin = OLD_PIN;
  const save = gate();
  const read = gate();
  const refetch = gate();
  let saved = false;
  const reveals: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(raw, 'http://localhost').pathname;
      if (path === '/api/admin/tournament/pin' || path === '/api/admin/tournament/buffet-pin') {
        // The server reads the PIN when the request arrives, whenever the answer is delivered.
        const answer = pin;
        reveals.push(answer);
        if (reveals.length <= holdReads) await read.opened;
        return json({ pin: answer });
      }
      if (path !== '/api/admin/tournament') return new Response('{}', { status: 404 });
      if ((init?.method ?? 'GET').toUpperCase() === 'GET') {
        if (saved && loseSaveAnswer) await refetch.opened;
        return json(stored);
      }
      await save.opened;
      pin = NEW_PIN;
      stored.version = 'v2';
      saved = true;
      if (loseSaveAnswer) throw new TypeError('connection lost');
      return json(stored);
    }),
  );
  return { reveals, finishSave: save.open, finishRead: read.open, finishRefetch: refetch.open };
}

/** Lets a released answer reach the component. */
const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

const PANELS = [
  { id: 'ADM-004 AC5', field: /SPOLOČNÝ PIN ROZHODCOV/, change: 'Zmeniť PIN', confirm: 'Áno, zmeniť PIN', reveal: 'Zobraziť aktuálny PIN', conceal: 'Skryť aktuálny PIN' },
  { id: 'BUF-001 AC2', field: /SPOLOČNÝ PIN BUFETU/, change: 'Zmeniť PIN bufetu', confirm: 'Áno, zmeniť PIN bufetu', reveal: 'Zobraziť aktuálny PIN bufetu', conceal: 'Skryť aktuálny PIN bufetu' },
];

async function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SetupScreen />
    </QueryClientProvider>,
  );
  await screen.findByText(/^PIN je nastavený/);
}

const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

function startChange(panel: (typeof PANELS)[number]) {
  fireEvent.change(screen.getByLabelText(panel.field), { target: { value: NEW_PIN } });
  fireEvent.click(button(panel.change));
  fireEvent.click(button(panel.confirm));
}

describe('"Show current PIN" while the tournament is being saved', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  for (const panel of PANELS) {
    it(`${panel.id}: the button waits while the PIN change is saving, and then shows the new PIN`, async () => {
      const { reveals, finishSave } = fakeServer();
      await renderScreen();
      startChange(panel);
      await waitFor(() => expect(button(panel.reveal)).toBeDisabled());
      fireEvent.click(button(panel.reveal));
      finishSave();
      await waitFor(() => expect(button(panel.reveal)).toBeEnabled());
      expect(reveals).toEqual([]);
      fireEvent.click(button(panel.reveal));
      expect(await screen.findByText(NEW_PIN)).toBeInTheDocument();
    });

    it(`${panel.id}: a PIN read still on its way when the change is saved is read again, so the new PIN is shown`, async () => {
      const { reveals, finishSave, finishRead } = fakeServer(1);
      await renderScreen();
      fireEvent.click(button(panel.reveal));
      await waitFor(() => expect(reveals).toEqual([OLD_PIN]));
      startChange(panel);
      finishSave();
      expect(await screen.findByText(NEW_PIN)).toBeInTheDocument();
      finishRead();
      await flush();
      expect(screen.getByText(NEW_PIN)).toBeInTheDocument();
      expect(reveals).toEqual([OLD_PIN, NEW_PIN]);
      expect(screen.queryByText(OLD_PIN)).toBeNull();
    });

    it(`${panel.id}: a PIN read answered while the change is saving is not shown; the new PIN follows the save`, async () => {
      const { reveals, finishSave, finishRead } = fakeServer(1);
      await renderScreen();
      fireEvent.click(button(panel.reveal));
      await waitFor(() => expect(reveals).toEqual([OLD_PIN]));
      startChange(panel);
      finishRead();
      await flush();
      expect(screen.queryByText(OLD_PIN)).toBeNull();
      finishSave();
      expect(await screen.findByText(NEW_PIN)).toBeInTheDocument();
      expect(button(panel.conceal)).toBeEnabled();
    });

    it(`${panel.id}: after a lost save answer the PIN read waits for the fresh record, so the PIN does not vanish`, async () => {
      const { reveals, finishSave, finishRefetch } = fakeServer(0, { loseSaveAnswer: true });
      await renderScreen();
      startChange(panel);
      finishSave();
      await screen.findByText(/Spojenie zlyhalo a nevieme/);
      fireEvent.click(button(panel.reveal));
      await flush();
      expect(screen.queryByText(NEW_PIN)).toBeNull();
      finishRefetch();
      expect(await screen.findByText(NEW_PIN)).toBeInTheDocument();
      await flush();
      expect(screen.getByText(NEW_PIN)).toBeInTheDocument();
      expect(reveals.at(-1)).toBe(NEW_PIN);
    });

    it(`${panel.id}: the button waits while the tournament details are saving`, async () => {
      const { reveals, finishSave } = fakeServer();
      await renderScreen();
      fireEvent.change(screen.getByDisplayValue('Bratislava'), { target: { value: 'Trnava' } });
      fireEvent.submit(screen.getByDisplayValue('Trnava').closest('form')!);
      await waitFor(() => expect(button(panel.reveal)).toBeDisabled());
      expect(reveals).toEqual([]);
      finishSave();
      await waitFor(() => expect(button(panel.reveal)).toBeEnabled());
      fireEvent.click(button(panel.reveal));
      expect(await screen.findByText(NEW_PIN)).toBeInTheDocument();
    });
  }
});
