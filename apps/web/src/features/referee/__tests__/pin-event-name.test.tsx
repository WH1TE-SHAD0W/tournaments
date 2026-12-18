// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { RefereePinScreen } from '../pin';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <a href="/" className={className}>
      {children}
    </a>
  ),
}));

/** The public tournament endpoint (PLT-002) answering a synthetic tournament, or failing. */
function fakeTournament(ok: boolean) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (ok && url.endsWith('/api/public/tournament')) {
        return new Response(
          JSON.stringify({ name: 'Zimný turnaj Žilina', date: '2026-12-29', venue: 'Žilina' }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        );
      }
      return new Response(JSON.stringify({ code: 'INTERNAL_ERROR' }), { status: 500 });
    }),
  );
}

function renderPin() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RefereePinScreen />
    </QueryClientProvider>,
  );
}

describe('I18N-001 AC1: the referee PIN page names the tournament, not the prototype', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("I18N-001 AC1: the header and the card show the tournament's name from the public endpoint, never the mock name", async () => {
    fakeTournament(true);
    renderPin();
    expect(await screen.findByText(/ZIMNÝ TURNAJ ŽILINA • Rozhodca/)).toBeInTheDocument();
    expect(screen.getByText(/ZIMNÝ TURNAJ ŽILINA • ROZHODCOVSKÝ PULT/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/RIVERSIDE|OPEN/);
  });

  it('I18N-001 AC1: until the name answers, or if it never does, the labels stand alone in Slovak', async () => {
    fakeTournament(false);
    renderPin();
    expect(await screen.findByText('Prihlásenie rozhodcu')).toBeInTheDocument();
    const header = document.querySelector('.ref-header-event');
    expect(header?.textContent?.trim()).toBe('Rozhodca');
    expect(document.querySelector('.ref-card-overline')?.textContent?.trim()).toBe(
      'ROZHODCOVSKÝ PULT',
    );
    expect(document.body.textContent).not.toMatch(/RIVERSIDE/);
  });
});
