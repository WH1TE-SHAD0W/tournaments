// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { SetupScreen } from '../SetupScreen';

// ADM-004 item 11 and BUF-001 item 7 (#1264): the two PIN panels side by side, "Zmeniť PIN" with the warning as a popup.
// Synthetic values only: the fake keeps the flags and the version, as the real answer does.
interface Stored { name: string; venue: string; date: string; status: 'Draft'; refereePinSet: boolean; buffetPinSet: boolean; version: string }

function fakeServer(stored: Stored) {
  const patches: Array<Record<string, unknown>> = [];
  let counter = 1;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(raw, 'http://localhost').pathname;
      if (path !== '/api/admin/tournament') return json(404, {});
      if ((init?.method ?? 'GET').toUpperCase() === 'GET') return json(200, stored);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      patches.push(body);
      counter += 1;
      if (typeof body.buffetPin === 'string') stored.buffetPinSet = true;
      if (typeof body.refereePin === 'string') stored.refereePinSet = true;
      stored.version = `v${counter}`;
      return json(200, stored);
    }),
  );
  return { patches };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SetupScreen />
    </QueryClientProvider>,
  );
}

const stored = (refereePinSet: boolean, buffetPinSet: boolean): Stored => ({
  name: 'Rally — Slovenský pohár', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet, buffetPinSet, version: 'v1',
});

const KINDS = [
  { id: 'ADM-004', item: 'AC11', field: /SPOLOČNÝ PIN ROZHODCOV/, save: 'Uložiť PIN', change: 'Zmeniť PIN', reveal: 'Zobraziť aktuálny PIN', warning: /Zmena PIN-u odhlási všetkých rozhodcov naraz/, set: (on: boolean) => stored(on, false), confirm: 'Áno, zmeniť PIN' },
  { id: 'BUF-001', item: 'AC7', field: /SPOLOČNÝ PIN BUFETU/, save: 'Uložiť PIN bufetu', change: 'Zmeniť PIN bufetu', reveal: 'Zobraziť aktuálny PIN bufetu', warning: /Zmena PIN-u odhlási celú obsluhu bufetu naraz/, set: (on: boolean) => stored(false, on), confirm: 'Áno, zmeniť PIN bufetu' },
] as const;

/** The panel (section) that holds a field, so each kind is checked inside its own panel. */
const panelOf = (field: HTMLElement) => field.closest('section') as HTMLElement;

describe('ADM-004 item 11, BUF-001 item 7: the PIN panels on the setup screen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-004 AC11 (a), BUF-001 AC7: the two PIN panels share one row wrapper, referee first (the geometry is checked in e2e/admin-pin-panels.spec.ts)', async () => {
    fakeServer(stored(false, false));
    renderScreen();
    const referee = panelOf(await screen.findByLabelText(/SPOLOČNÝ PIN ROZHODCOV/));
    const buffet = panelOf(screen.getByLabelText(/SPOLOČNÝ PIN BUFETU/));
    const pair = referee.parentElement!;
    expect(pair).toHaveClass('admin-setup-pin-pair');
    expect(buffet.parentElement).toBe(pair);
    expect(Array.from(pair.children)).toEqual([referee, buffet]);
  });

  it('ADM-004 AC11 (b), BUF-001 AC7: the status line under each PIN heading carries the spaced class, in both states (the 23 px is measured in e2e)', async () => {
    fakeServer(stored(true, false));
    renderScreen();
    await screen.findByText('PIN je nastavený. Nový PIN ho nahradí.');
    expect(screen.getByText('PIN je nastavený. Nový PIN ho nahradí.')).toHaveClass('admin-setup-pin-status');
    expect(screen.getByText(/PIN bufetu zatiaľ nie je nastavený/)).toHaveClass('admin-setup-pin-status');
  });

  for (const kind of KINDS) {
    it(`${kind.id} ${kind.item} (c): "${kind.reveal}" shows only while a PIN is set`, async () => {
      fakeServer(kind.set(false));
      renderScreen();
      const panel = panelOf(await screen.findByLabelText(kind.field));
      expect(within(panel).queryByRole('button', { name: kind.reveal })).toBeNull();
      cleanup();
      fakeServer(kind.set(true));
      renderScreen();
      const setPanel = panelOf(await screen.findByLabelText(kind.field));
      expect(within(setPanel).getByRole('button', { name: kind.reveal })).toBeInTheDocument();
    });

    it(`${kind.id} ${kind.item} (d, e): with no PIN the button reads "${kind.save}" with no warning anywhere; with a PIN it reads "${kind.change}" and the warning is only its hidden popup`, async () => {
      fakeServer(kind.set(false));
      renderScreen();
      let panel = panelOf(await screen.findByLabelText(kind.field));
      expect(within(panel).getByRole('button', { name: kind.save })).toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: kind.change })).toBeNull();
      expect(within(panel).queryByText(kind.warning)).toBeNull();
      cleanup();
      fakeServer(kind.set(true));
      renderScreen();
      panel = panelOf(await screen.findByLabelText(kind.field));
      const button = within(panel).getByRole('button', { name: kind.change });
      expect(within(panel).queryByRole('button', { name: kind.save })).toBeNull();
      // No warning box: the text exists only as the button's popup, hidden until it opens.
      const tip = within(panel).getByText(kind.warning);
      expect(tip).toHaveAttribute('role', 'tooltip');
      expect(tip).not.toBeVisible();
      expect(tip).toHaveClass('admin-help-bubble');
      expect(button).toHaveAccessibleDescription(kind.warning);
      expect(within(panel).queryByText(kind.warning, { selector: '.admin-notice' })).toBeNull();
      // The other buttons stay as they were.
      expect(within(panel).getAllByRole('button').map((b) => b.textContent)).toEqual(
        expect.arrayContaining([expect.stringMatching(/^Zobraziť PIN/), expect.stringMatching(/^Vygenerovať PIN/)]),
      );
    });

    it(`${kind.id} ${kind.item} (e), Default: the popup opens on mouse hover and keyboard focus, and closes on leave, blur or Escape`, async () => {
      fakeServer(kind.set(true));
      renderScreen();
      const panel = panelOf(await screen.findByLabelText(kind.field));
      const button = within(panel).getByRole('button', { name: kind.change });
      const wrapper = button.parentElement!;
      const tip = within(panel).getByRole('tooltip', { hidden: true });
      fireEvent.pointerEnter(wrapper, { pointerType: 'mouse' });
      expect(tip).toBeVisible();
      fireEvent.pointerLeave(wrapper, { pointerType: 'mouse' });
      expect(tip).not.toBeVisible();
      fireEvent.focus(button);
      expect(tip).toBeVisible();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(tip).not.toBeVisible();
      fireEvent.blur(button);
      fireEvent.focus(button);
      expect(tip).toBeVisible();
      fireEvent.blur(button);
      expect(tip).not.toBeVisible();
    });

    it(`${kind.id} ${kind.item} Default: on touch the first tap shows the warning and sends nothing; the second tap leads to the confirmation question; a tap outside closes it`, async () => {
      const { patches } = fakeServer(kind.set(true));
      renderScreen();
      const field = await screen.findByLabelText(kind.field);
      const panel = panelOf(field);
      fireEvent.change(field, { target: { value: '0472' } });
      const button = within(panel).getByRole('button', { name: kind.change });
      const tip = within(panel).getByRole('tooltip', { hidden: true });
      const tap = () => {
        fireEvent.pointerDown(button, { pointerType: 'touch' });
        fireEvent.focus(button);
        fireEvent.click(button, { detail: 1 });
      };
      tap();
      expect(tip).toBeVisible();
      expect(within(panel).queryByRole('button', { name: kind.confirm })).toBeNull();
      // A tap outside closes it; the next tap is a first tap again.
      fireEvent.pointerDown(document.body, { pointerType: 'touch' });
      expect(tip).not.toBeVisible();
      tap();
      expect(tip).toBeVisible();
      tap();
      expect(await within(panel).findByRole('button', { name: kind.confirm })).toBeInTheDocument();
      expect(patches).toEqual([]);
    });

    it(`${kind.id} ${kind.item} Default: a mouse click on "${kind.change}" goes straight to the confirmation question, as before`, async () => {
      fakeServer(kind.set(true));
      renderScreen();
      const field = await screen.findByLabelText(kind.field);
      const panel = panelOf(field);
      fireEvent.change(field, { target: { value: '0472' } });
      const button = within(panel).getByRole('button', { name: kind.change });
      fireEvent.pointerDown(button, { pointerType: 'mouse' });
      fireEvent.click(button, { detail: 1 });
      expect(await within(panel).findByRole('button', { name: kind.confirm })).toBeInTheDocument();
    });

    it(`${kind.id} ${kind.item} Default: after "Zrušiť" the focus comes back with the popup open, so the next tap is the second tap`, async () => {
      fakeServer(kind.set(true));
      renderScreen();
      const field = await screen.findByLabelText(kind.field);
      const panel = panelOf(field);
      fireEvent.change(field, { target: { value: '0472' } });
      const tapOn = (el: HTMLElement) => {
        fireEvent.pointerDown(el, { pointerType: 'touch' });
        fireEvent.click(el, { detail: 1 });
      };
      tapOn(within(panel).getByRole('button', { name: kind.change }));
      tapOn(within(panel).getByRole('button', { name: kind.change }));
      fireEvent.click(await within(panel).findByRole('button', { name: 'Zrušiť' }));
      const again = await within(panel).findByRole('button', { name: kind.change });
      await vi.waitFor(() => expect(again).toHaveFocus());
      expect(within(panel).getByRole('tooltip')).toBeVisible();
      tapOn(again);
      expect(await within(panel).findByRole('button', { name: kind.confirm })).toBeInTheDocument();
    });

    it(`${kind.id} ${kind.item} Default: a touch that ends without a click (a scroll) leaves nothing behind; Enter (a click with no pointer) goes to the question`, async () => {
      fakeServer(kind.set(true));
      renderScreen();
      const field = await screen.findByLabelText(kind.field);
      const panel = panelOf(field);
      fireEvent.change(field, { target: { value: '0472' } });
      const button = within(panel).getByRole('button', { name: kind.change });
      fireEvent.pointerDown(button, { pointerType: 'touch' });
      fireEvent.pointerCancel(button, { pointerType: 'touch' });
      // Enter on the button or in the field: the browser's click carries no pointer (detail 0).
      fireEvent.click(button, { detail: 0 });
      expect(await within(panel).findByRole('button', { name: kind.confirm })).toBeInTheDocument();
    });
  }
});
