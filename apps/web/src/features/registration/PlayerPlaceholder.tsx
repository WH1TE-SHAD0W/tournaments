import { useTournamentId } from '@/lib/tournament-path';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from 'lucide-react';
import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import {
  clearStoredPersonalLink,
  getStoredPersonalToken,
  useStoredPersonalLink,
} from '@/lib/personal-link';
import { PlayerPage } from '@/features/player/PlayerPage';
import type { PlayerPageData } from '@/features/player/player-model';
import { BrandLogo } from '@/components/BrandLogo';
import { ThemeToggle } from '@/components/ThemeToggle';

/**
 * What the server said about one address token. `valid` opens the player page (DSH-006) with that answer;
 * `not-valid` is the neutral 404 (REG-003 item 4); `unavailable` is any other failure, which never says the link
 * is wrong.
 */
type Answer = 'valid' | 'not-valid' | 'unavailable';
type AnswerState = { token: string; attempt: number; result: Answer; page?: PlayerPageData; at?: number };

/**
 * `/player`. The address token is asked of `GET /api/player` (only that request carries it). A stored link is
 * opened by the address (the redirect below), so a stored link and an address link go through one path. A stored
 * link is forgotten only when the server answered 404 with the code NOT_FOUND for that very token; a proxy's 404
 * (an HTML page, no code) and any other failure keep it.
 */
export function PlayerPlaceholder({ searchToken }: { searchToken?: string }) {
  const { t } = useTranslation('player');
  const { t: tc } = useTranslation('common');
  const navigate = useNavigate();
  const tournamentId = useTournamentId();
  const { token: storedToken } = useStoredPersonalLink();
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<AnswerState | null>(null);
  // The page found the link gone (a later refetch): the neutral page, and the stored link is forgotten.
  const handleGone = useCallback(() => {
    if (getStoredPersonalToken() === searchToken) clearStoredPersonalLink();
    setAnswer({ token: searchToken ?? '', attempt, result: 'not-valid' });
  }, [searchToken, attempt]);

  useEffect(() => {
    if (!searchToken && storedToken) {
      void navigate({
        to: '/t/$tournamentId/player',
        params: { tournamentId },
        search: { token: storedToken },
        replace: true,
      });
    }
  }, [navigate, searchToken, storedToken, tournamentId]);

  useEffect(() => {
    if (!searchToken) return;
    const token = searchToken;
    const attemptNo = attempt;
    const controller = new AbortController();
    api.api.player
      .$get({ query: { token } }, { init: { signal: controller.signal } })
      .then(async (res) => {
        const page = (await res.json()) as PlayerPageData;
        if (!controller.signal.aborted) setAnswer({ token, attempt: attemptNo, result: 'valid', page, at: Date.now() });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof RpcError && error.status === 404 && error.code === 'NOT_FOUND') {
          // Only this very token is forgotten: a stored link the server no longer knows must not loop back.
          if (getStoredPersonalToken() === token) clearStoredPersonalLink();
          setAnswer({ token, attempt: attemptNo, result: 'not-valid' });
          return;
        }
        setAnswer({ token, attempt: attemptNo, result: 'unavailable' });
      });
    return () => controller.abort();
  }, [searchToken, attempt]);

  const loading = (
    <div className="p-6 text-foreground">
      <h1 className="text-2xl font-bold">{tc('routes.player.title')}</h1>
      <p className="text-muted-foreground mt-2" role="status">{tc('routes.player.loading')}</p>
    </div>
  );

  if (!searchToken) {
    // A stored link is about to be opened by the redirect above; with none stored, say that a link is needed.
    return storedToken ? loading : (
      <Notice key="need-link" heading={t('needLinkTitle')}>
        <p className="text-sm text-muted-foreground">{t('needLinkText')}</p>
      </Notice>
    );
  }

  const shown = answer && answer.token === searchToken && answer.attempt === attempt ? answer : null;
  const current = shown?.result ?? null;
  if (current === null) return loading;

  if (current === 'valid' && shown?.page) {
    return (
      <PlayerPage
        key="player-page"
        token={searchToken}
        initialData={shown.page}
        initialUpdatedAt={shown.at ?? 0}
        onGone={handleGone}
      />
    );
  }
  if (current === 'valid') return loading;

  if (current === 'not-valid') {
    return (
      <Notice key="not-valid" heading={t('notValidTitle')}>
        <p className="text-sm text-muted-foreground">{t('notValidText')}</p>
      </Notice>
    );
  }

  return (
    <Notice key="unavailable" heading={t('unavailableTitle')}>
      <p className="text-sm text-muted-foreground">{t('unavailableText')}</p>
      <button
        type="button"
        className="min-h-11 w-full py-3 px-4 rounded-lg bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 hover:bg-primary/90 transition-colors"
        onClick={() => setAttempt((n) => n + 1)}
      >
        <span>{t('retryBtn')}</span> <ArrowRight className="w-5 h-5" />
      </button>
    </Notice>
  );
}

/**
 * A neutral card in the style of the registration pages' closed panel. Its heading takes focus when it is shown;
 * each kind of notice has its own key, so a change of text moves the focus to the new heading again. Above it is the
 * player page's header with the brand (not a link: the page has none, REG-003)
 * and the light/dark toggle (PLT-012 item 5).
 */
function Notice({ heading, children }: { heading: string; children: ReactNode }) {
  const { t } = useTranslation('player');
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <main className="player-flow-shell min-h-screen bg-background text-foreground flex flex-col items-center">
      <header className="player-flow-header">
        <div className="brand">
          <BrandLogo className="brand-mark" />
          <span>{t('page.brandName')}<span className="brand-period">{t('page.brandPeriod')}</span></span>
        </div>
        <ThemeToggle />
      </header>
      <section className="registration-blocked my-auto bg-card p-8 rounded-2xl border shadow-sm flex flex-col gap-4 w-[calc(100%-2rem)] max-w-md">
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold focus:outline-none">{heading}</h1>
        {children}
      </section>
    </main>
  );
}
