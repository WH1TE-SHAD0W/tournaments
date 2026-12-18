// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { AdminConsole } from '../console/AdminConsole';
import { SectionHelp } from '../console/SectionHelp';
import { PLATFORM_SECTIONS, TOURNAMENT_SECTIONS } from '../console/sections';

const TID = '7c1f0b8e-2d4a-4e33-9a51-0f6b2c8d9e10';
const ADMIN_SECTIONS = [
  ...TOURNAMENT_SECTIONS.map((s) => ({ id: s.id as string, path: `/admin/t/${TID}/${s.id}` })),
  ...PLATFORM_SECTIONS.map((s) => ({ id: s.id as string, path: s.path as string })),
];
import skAdmin from '@/locales/sk/admin.json';

let mockPath = `/admin/t/${TID}/players`;
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: mockPath }),
  Outlet: () => null,
  Link: ({ children, to, ...rest }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

function renderConsole() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) =>
      String(input).endsWith('/tournament')
        ? new Response(JSON.stringify({ name: 'Vianočný turnaj Senec', venue: 'Senec', date: '2026-12-29', status: 'Draft' }), { status: 200 })
        : new Response('null', { status: 404 }),
    ),
  );
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AdminConsole />
    </QueryClientProvider>,
  );
}

const sections = skAdmin.console.sections as Record<string, { title: string; help?: string }>;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  mockPath = `/admin/t/${TID}/players`;
});

describe('ADM-014: section help messages', () => {
  it('ADM-014 AC1 AC5: every console section has a Slovak help text in the locale file', () => {
    for (const s of ADMIN_SECTIONS) {
      expect(sections[s.id].help, s.id).toMatch(/\S{3,}/);
    }
  });

  it.each(ADMIN_SECTIONS.map((s) => [s.id, s.path]))('ADM-014 AC1 AC4: the %s heading has a named help button described by its text', (id, path) => {
    mockPath = path;
    window.history.replaceState(null, '', path);
    renderConsole();
    const button = screen.getByRole('button', { name: `Nápoveda: ${sections[id].title}` });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAccessibleDescription(sections[id].help!);
  });

  it('ADM-014 AC2: mouse hover and keyboard focus show the text; leaving, blur and Escape hide it', () => {
    render(<SectionHelp label="Nápoveda: Hráči" text="Pomocný text" />);
    const button = screen.getByRole('button', { name: 'Nápoveda: Hráči' });
    const bubble = screen.getByRole('tooltip', { hidden: true });
    expect(bubble).not.toBeVisible();
    fireEvent.pointerEnter(button, { pointerType: 'mouse' });
    expect(bubble).toBeVisible();
    expect(button).toHaveAttribute('aria-expanded', 'true');
    fireEvent.pointerLeave(button, { pointerType: 'mouse' });
    expect(bubble).not.toBeVisible();
    fireEvent.focus(button);
    expect(bubble).toBeVisible();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(bubble).not.toBeVisible();
    fireEvent.focus(button);
    fireEvent.blur(button);
    expect(bubble).not.toBeVisible();
  });

  it('ADM-014 AC3: a tap opens the text, a second tap or a tap outside closes it; a touch is not a hover', () => {
    render(
      <>
        <SectionHelp label="Nápoveda: Hráči" text="Pomocný text" />
        <p>mimo</p>
      </>,
    );
    const button = screen.getByRole('button', { name: 'Nápoveda: Hráči' });
    const bubble = screen.getByRole('tooltip', { hidden: true });
    const tap = () => {
      fireEvent.pointerEnter(button, { pointerType: 'touch' });
      fireEvent.pointerDown(button, { pointerType: 'touch' });
      fireEvent.focus(button);
      fireEvent.click(button);
    };
    tap();
    expect(bubble).toBeVisible();
    fireEvent.click(button);
    expect(bubble).not.toBeVisible();
    tap();
    expect(bubble).toBeVisible();
    fireEvent.pointerDown(screen.getByText('mimo'));
    expect(bubble).not.toBeVisible();
  });

  it('ADM-014 AC5: a section without a help text shows no button and no raw key', () => {
    const bundle = i18n.getResourceBundle('sk', 'admin');
    const saved = bundle.console.sections.audit.help;
    delete bundle.console.sections.audit.help;
    try {
      mockPath = `/admin/t/${TID}/audit`;
      renderConsole();
      expect(screen.queryByRole('button', { name: /Nápoveda/ })).toBeNull();
      expect(screen.queryByText(/console\.sections/)).toBeNull();
    } finally {
      bundle.console.sections.audit.help = saved;
    }
  });

  it('ADM-014 AC4: the button is a 44 px target', () => {
    const css = readFileSync(resolve(__dirname, '../console/console.css'), 'utf8');
    expect(css).toMatch(/\.admin-help-button \{[^}]*width: 44px; height: 44px;/);
  });
});
