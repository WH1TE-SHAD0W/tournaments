// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { StartPage } from '../StartPage';
import '@/lib/i18n';

const apiMock = vi.fn();
vi.mock('@/lib/api', () => ({
  api: new Proxy({}, { get: () => { apiMock(); return new Proxy({}, { get: () => apiMock }); } }),
}));

// The header's organiser session check (DSH-014 item 3) answers "signed out".
vi.mock('../../admin/auth-api', () => ({ hasSession: async () => false, signOut: async () => true }));

const scrolls: { index: string | undefined; behavior: ScrollBehavior | undefined }[] = [];
let reducedMotion = false;

beforeEach(() => {
  scrolls.length = 0;
  reducedMotion = false;
  apiMock.mockReset();
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element, options?: boolean | ScrollIntoViewOptions) {
    scrolls.push({ index: (this as HTMLElement).dataset.section, behavior: typeof options === 'object' ? options.behavior : undefined });
  };
  window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
    media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => cleanup());

function renderStart() {
  const root = createRootRoute({ component: () => <Outlet /> });
  const routes = ['/', '/turnaje', '/navod', '/admin/sign-in'].map((path) =>
    createRoute({ getParentRoute: () => root, path, component: path === '/' ? StartPage : () => <p>{path}</p> }));
  const router = createRouter({ routeTree: root.addChildren(routes), history: createMemoryHistory({ initialEntries: ['/'] }) });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

const SECTION_TITLES = [
  'Turnaje v stolnom tenise na jednom mieste',
  'Prihlásenie cez QR kód',
  'Skóre ťuknutím',
  'Naživo všade',
  'Od skupín po finále',
  'Celý deň pod kontrolou',
  'Pozrite sa, ako to funguje',
];

const currentDot = () => screen.getAllByRole('button', { name: /^Sekcia \d zo 7/ }).findIndex((b) => b.getAttribute('aria-current') === 'step');

describe('DSH-013 the start page showcase', () => {
  it('DSH-013 AC1: the showcase is / itself, a stack of sections, with no new route and no endpoint called', async () => {
    const router = renderStart();
    const showcase = await screen.findByRole('region', { name: 'Čo Choppa robí' });
    expect(showcase.querySelectorAll(':scope > section')).toHaveLength(7);
    expect(router.state.location.pathname).toBe('/');
    expect(apiMock).not.toHaveBeenCalled();
  });

  it('DSH-013 AC2: the seven sections come in order: hero, QR, tap-to-score, live, groups to bracket, run the day, closing', async () => {
    renderStart();
    const showcase = await screen.findByRole('region', { name: 'Čo Choppa robí' });
    const sections = [...showcase.querySelectorAll(':scope > section')];
    expect(sections.map((s) => s.querySelector('h1, h2')?.textContent)).toEqual(SECTION_TITLES);
    expect(within(sections[0] as HTMLElement).getByRole('link', { name: 'Zoznam turnajov' }).getAttribute('href')).toBe('/turnaje');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(SECTION_TITLES[0]);
    expect((sections[0] as HTMLElement).querySelector('.showcase-brand')?.textContent).toBe('CHOPPA.');
    expect((sections[0] as HTMLElement).querySelector('.showcase-brand .brand-mark')).toBeTruthy();
  });

  it('DSH-013 AC3: previous and next buttons and the arrow keys move between sections, and the indicator follows', async () => {
    renderStart();
    await screen.findByRole('region', { name: 'Čo Choppa robí' });
    expect(currentDot()).toBe(0);
    expect((screen.getByRole('button', { name: 'Predchádzajúca sekcia' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Ďalšia sekcia' }));
    expect(currentDot()).toBe(1);
    act(() => { fireEvent.keyDown(window, { key: 'ArrowRight' }); });
    expect(currentDot()).toBe(2);
    act(() => { fireEvent.keyDown(window, { key: 'ArrowDown' }); });
    expect(currentDot()).toBe(3);
    act(() => { fireEvent.keyDown(window, { key: 'ArrowLeft' }); });
    expect(currentDot()).toBe(2);
    act(() => { fireEvent.keyDown(window, { key: 'ArrowUp' }); });
    expect(currentDot()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Predchádzajúca sekcia' }));
    expect(currentDot()).toBe(0);
    expect(scrolls.map((s) => s.index)).toEqual(['1', '2', '3', '2', '1', '0']);
    fireEvent.click(screen.getByRole('button', { name: 'Sekcia 7 zo 7: Pozrite sa, ako to funguje' }));
    expect(currentDot()).toBe(6);
    expect((screen.getByRole('button', { name: 'Ďalšia sekcia' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('7 / 7')).toBeTruthy();
  });

  it('DSH-013 AC3: stepping past either end scrolls nothing and keeps the indicator', async () => {
    renderStart();
    await screen.findByRole('region', { name: 'Čo Choppa robí' });
    act(() => { fireEvent.keyDown(window, { key: 'ArrowUp' }); });
    expect(currentDot()).toBe(0);
    expect(scrolls).toEqual([]);
  });

  it('DSH-013 AC4: the arrow keys move the keyboard focus to the section they show', async () => {
    renderStart();
    await screen.findByRole('region', { name: 'Čo Choppa robí' });
    act(() => { fireEvent.keyDown(window, { key: 'ArrowRight' }); });
    expect(document.activeElement?.getAttribute('aria-labelledby')).toBe('showcase-register');
  });

  it('DSH-013 AC3: an arrow key another control already handled is left alone', async () => {
    renderStart();
    await screen.findByRole('region', { name: 'Čo Choppa robí' });
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true });
    event.preventDefault();
    act(() => { window.dispatchEvent(event); });
    expect(currentDot()).toBe(0);
  });

  it('DSH-013 AC3: arrow keys with a modifier are left to the browser', async () => {
    renderStart();
    await screen.findByRole('region', { name: 'Čo Choppa robí' });
    act(() => { fireEvent.keyDown(window, { key: 'ArrowDown', altKey: true }); });
    expect(currentDot()).toBe(0);
  });

  it('DSH-013 AC4: the buttons and the indicator are keyboard buttons with Slovak labels for screen readers', async () => {
    renderStart();
    const nav = await screen.findByRole('navigation', { name: 'Prechádzanie sekcií' });
    const buttons = within(nav).getAllByRole('button');
    expect(buttons).toHaveLength(9);
    for (const button of buttons) {
      expect(button.tagName).toBe('BUTTON');
      expect(button.getAttribute('aria-label')).toBeTruthy();
    }
    expect(within(nav).getAllByRole('button', { name: /^Sekcia \d zo 7: / }).map((b) => b.getAttribute('aria-label')?.split(': ')[1])).toEqual(SECTION_TITLES);
  });

  it('DSH-013 AC4: with prefers-reduced-motion the page moves without the smooth scroll', async () => {
    renderStart();
    await screen.findByRole('region', { name: 'Čo Choppa robí' });
    fireEvent.click(screen.getByRole('button', { name: 'Ďalšia sekcia' }));
    expect(scrolls.at(-1)?.behavior).toBe('smooth');
    reducedMotion = true;
    fireEvent.click(screen.getByRole('button', { name: 'Ďalšia sekcia' }));
    expect(scrolls.at(-1)?.behavior).toBe('auto');
    const css = readFileSync(resolve(__dirname, '../start.css'), 'utf8');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.showcase \{ scroll-behavior: auto; \}/);
  });

  it('DSH-013 AC5: the closing section links to /turnaje, /navod and /admin/sign-in, with no registration button', async () => {
    renderStart();
    const closing = (await screen.findByRole('heading', { level: 2, name: 'Pozrite sa, ako to funguje' })).closest('section') as HTMLElement;
    const links = within(closing).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/turnaje', '/navod', '/admin/sign-in']);
    expect(within(closing).getByRole('link', { name: 'Pre organizátorov' })).toBeTruthy();
    const all = screen.getAllByRole('link').map((a) => a.getAttribute('href') ?? '');
    expect(all.some((href) => /regist/.test(href))).toBe(false);
    expect(screen.queryByText(/[Rr]egistrovať|Prihlásiť sa na turnaj/)).toBeNull();
  });

  it('DSH-013 AC6: the pictures use only the synthetic names of docs/05-slovak.md and never age or sex', async () => {
    renderStart();
    const showcase = await screen.findByRole('region', { name: 'Čo Choppa robí' });
    const doc = readFileSync(resolve(__dirname, '../../../../../../docs/05-slovak.md'), 'utf8');
    const sample = (doc.match(/Slovak names \(for example ([^)]*)\)/)?.[1] ?? '').split(', ');
    expect(sample.length).toBeGreaterThan(5);
    const text = showcase.textContent ?? '';
    const shown = sample.filter((name) => text.includes(name));
    expect(shown.length).toBeGreaterThanOrEqual(5);
    expect(text).not.toMatch(/\d+\s*(rokov|roky|r\.)|\bvek\b|pohlavie|\bmuž\b|\bžena\b/i);
    expect(text).not.toMatch(/WTT/);
  });
});
