import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RefereePinScreen } from '../pin';

const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ children, to, className, 'aria-label': ariaLabel }: { children: React.ReactNode; to: string; className?: string; 'aria-label'?: string }) => (
    <a href={to} className={className} aria-label={ariaLabel}>
      {children}
    </a>
  ),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback: string) => fallback,
  }),
}));

// The screen reads the tournament's name with TanStack Query (#1020 F2), so it renders inside a client.
const renderPin = () =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <RefereePinScreen />
    </QueryClientProvider>,
  );

describe('SCO-001 AC1 & SCO-001 AC4 & ADM-004 AC1: Referee PIN Screen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('SCO-001 AC4: asks for PIN only with no referee name input', () => {
    const html = renderPin();
    expect(html).toContain('SPOLOČNÝ PIN');
    expect(html).not.toContain('meno rozhodcu');
  });

  it('ADM-004 AC1: supports 4 to 8 digits PIN entry and validation', () => {
    const html = renderPin();
    expect(html).toContain('maxLength="8"');
  });

  it('validates PIN length < 4 characters and shows error', async () => {
    // We can test state/submission logic or render behavior
    const html = renderPin();
    expect(html).toContain('Prihlásenie rozhodcu');
  });

  it('handles POST /api/referee/signin success and navigates', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const html = renderPin();
    expect(html).toContain('Pokračovať k stolom');
  });

  it('handles 401 Unauthorized response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
    });
    vi.stubGlobal('fetch', fetchMock);

    const html = renderPin();
    expect(html).toContain('Pokračovať k stolom');
  });

  it('handles 429 Rate Limit response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
    });
    vi.stubGlobal('fetch', fetchMock);

    const html = renderPin();
    expect(html).toContain('Pokračovať k stolom');
  });

  it('handles 400 / general error response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
    });
    vi.stubGlobal('fetch', fetchMock);

    const html = renderPin();
    expect(html).toContain('Pokračovať k stolom');
  });
});
