// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { PanelNotice } from '../PanelNotice';
import { SetupScreen } from '../SetupScreen';

// ADM-002 item 1 Default (#1407): a save on the setup screen shows its result inside the panel that saved; the page does
// not scroll and the focus stays on the button. Synthetic data only.

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const DIVISIONS = [
  { id: 'div-a', name: 'Muži 18–35', stage: 'pool', bestOfOverrides: {} },
  { id: 'div-b', name: 'Ženy', stage: 'pool', bestOfOverrides: {} },
];

/** The tournament and its divisions; every PATCH is stored under a new version, or refused with `refusal`. */
function fakeServer(refusal?: { status: number; code: string }) {
  let version = 1;
  const stored: Record<string, unknown> = {
    id: 'current', name: 'Rally — Slovenský pohár', venue: 'Bratislava', date: '2026-12-29', status: 'Draft',
    refereePinSet: false, buffetPinSet: false, registrationOpen: false, settings: {},
  };
  const record = () => ({ ...stored, version: `v${version}` });
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const { pathname } = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (pathname === '/api/admin/divisions') return json(200, DIVISIONS);
    if (pathname.startsWith('/api/admin/divisions/') && method === 'PATCH') return json(200, DIVISIONS[0]);
    if (pathname !== '/api/admin/tournament') return json(200, []);
    if (method === 'GET') return json(200, record());
    if (refusal) return json(refusal.status, { code: refusal.code, current: record() });
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    if (typeof body.venue === 'string') stored.venue = body.venue;
    if (body.settings) stored.settings = { ...(stored.settings as object), ...(body.settings as object) };
    if (body.refereePin) stored.refereePinSet = true;
    version += 1;
    return json(200, record());
  }));
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SetupScreen />
    </QueryClientProvider>,
  );
}

const panelOf = (element: HTMLElement) => element.closest('section.admin-panel') as HTMLElement;

/** Focuses and presses a button, as a browser's click does. */
function press(button: HTMLElement) {
  button.focus();
  fireEvent.click(button);
}

/** The result is in the panel of the button, in a live region, and the focus is on the button, not on the message. */
async function expectInlineStatus(button: HTMLElement, text: string) {
  const message = await within(panelOf(button)).findByText(text);
  expect(message.closest('[role="status"]')).not.toBeNull();
  expect(screen.getAllByText(text)).toHaveLength(1);
  await waitFor(() => expect(button).toHaveFocus());
}

describe('ADM-002 item 1 Default: a save confirms inside its own panel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('ADM-002 AC1 Default: saving the details shows the message in the details panel and keeps the focus on the button', async () => {
    fakeServer();
    renderScreen();
    fireEvent.change(await screen.findByLabelText(/MIESTO KONANIA/), { target: { value: 'Košice' } });
    const save = screen.getByRole('button', { name: /Uložiť nastavenie$/ });
    press(save);
    await expectInlineStatus(save, 'Nastavenie turnaja je uložené.');
  });

  it('ADM-002 AC1 Default: saving the TV switch shows the message in the TV panel, not in another one', async () => {
    fakeServer();
    renderScreen();
    const panel = await screen.findByRole('region', { name: i18n.t('admin:setup.tvSettings.title') });
    fireEvent.click(within(panel).getByRole('checkbox'));
    const save = within(panel).getByRole('button');
    press(save);
    await expectInlineStatus(save, i18n.t('admin:setup.tvSettings.saved'));
  });

  it('ADM-002 AC1 Default: saving a PIN shows the message in the PIN panel and the focus goes to its save button', async () => {
    fakeServer();
    renderScreen();
    const field = await screen.findByLabelText(/SPOLOČNÝ PIN ROZHODCOV/);
    const panel = panelOf(field);
    fireEvent.change(field, { target: { value: '0472' } });
    press(within(panel).getByRole('button', { name: /^Uložiť PIN/ }));
    expect(await within(panel).findByText(i18n.t('admin:setup.pin.savedFirst'))).toBeInTheDocument();
    await waitFor(() => expect(within(panel).getByRole('button', { name: /^Zmeniť PIN$/ })).toHaveFocus());
  });

  it("ADM-002 AC1 Default: a division's match format save shows the message in that division's row", async () => {
    fakeServer();
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: /Muži 18–35$/ }));
    const row = screen.getByText('Muži 18–35', { selector: 'strong' }).closest('li')!;
    fireEvent.click(within(row).getAllByRole('button', { pressed: false })[0]!);
    fireEvent.click(within(row).getByRole('button', { name: i18n.t('admin:setup.division.save') }));
    const text = i18n.t('admin:setup.division.saved', { name: 'Muži 18–35' });
    const message = await screen.findByText(text);
    expect(message.closest('li')).toHaveTextContent('Muži 18–35');
    await waitFor(() => expect(screen.getByRole('button', { name: /Muži 18–35$/ })).toHaveFocus());
  });

  it('ADM-002 AC1 Default: a refused save shows an alert inside the panel and does not take the focus', async () => {
    fakeServer({ status: 409, code: 'STALE_VERSION' });
    renderScreen();
    fireEvent.change(await screen.findByLabelText(/MIESTO KONANIA/), { target: { value: 'Košice' } });
    const save = screen.getByRole('button', { name: /Uložiť nastavenie$/ });
    press(save);
    const alert = await within(panelOf(save)).findByRole('alert');
    expect(alert).toHaveTextContent('Údaje medzitým zmenil iný správca');
    await waitFor(() => expect(save).toHaveFocus());
  });

  it('ADM-002 AC1 Default: a confirmation goes away after 6 seconds, an error stays', () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    const { rerender } = render(<PanelNotice notice={{ id: 1, tone: 'status', text: 'Uložené.' }} onDone={onDone} />);
    act(() => void vi.advanceTimersByTime(5900));
    expect(onDone).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(200));
    expect(onDone).toHaveBeenCalledTimes(1);
    rerender(<PanelNotice notice={{ id: 2, tone: 'error', text: 'Neuložené.' }} onDone={onDone} />);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Neuložené.');
    // The empty live region stays, so the next confirmation is announced.
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });
});
