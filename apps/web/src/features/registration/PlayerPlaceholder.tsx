import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from 'lucide-react';
import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import {
  clearStoredPersonalLink,
  getStoredPersonalToken,
  useStoredPersonalLink,
} from '@/lib/personal-link';

/**
 * What the server said about one address token. `valid` is the placeholder for a working link (the player
 * view, DSH-006, is not built yet); `not-valid` is the neutral 404 (REG-003 item 4); `unavailable` is any other
 * failure, which never says the link is wrong.
 */
type Answer = 'valid' | 'not-valid' | 'unavailable';

/**
 * `/player`. The address token is asked of `GET /api/player` (only that request carries it). A stored link is
 * opened by the address (the redirect below), so a stored link and an address link go through one path. A stored
 * link is forgotten only when the server answered 404 for that very token; any other failure keeps it.
 */
export function PlayerPlaceholder({ searchToken }: { searchToken?: string }) {
  const { t } = useTranslation('player');
  const { t: tc } = useTranslation('common');
  const navigate = useNavigate();
  const { token: storedToken } = useStoredPersonalLink();
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ token: string; attempt: number; result: Answer } | null>(null);

  useEffect(() => {
    if (!searchToken && storedToken) {
      void navigate({
        to: '/player',
        search: { token: storedToken },
        replace: true,
      });
    }
  }, [navigate, searchToken, storedToken]);

  useEffect(() => {
    if (!searchToken) return;
    const token = searchToken;
    const attemptNo = attempt;
    const controller = new AbortController();
    api.api.player
      .$get({ query: { token } }, { init: { signal: controller.signal } })
      .then(() => {
        if (!controller.signal.aborted) setAnswer({ token, attempt: attemptNo, result: 'valid' });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof RpcError && error.status === 404) {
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
    return storedToken ? loading : <Notice heading={t('needLinkTitle')}>
      <p className="text-sm text-muted-foreground">{t('needLinkText')}</p>
      <RegisterHint />
    </Notice>;
  }

  const current = answer && answer.token === searchToken && answer.attempt === attempt ? answer.result : null;
  if (current === null || current === 'valid') return loading;

  if (current === 'not-valid') {
    return (
      <Notice heading={t('notValidTitle')}>
        <p className="text-sm text-muted-foreground">{t('notValidText')}</p>
        <RegisterHint />
      </Notice>
    );
  }

  return (
    <Notice heading={t('unavailableTitle')}>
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

/** The registration pointer: the page never claims registration is open; the registration page itself says so. */
function RegisterHint() {
  const { t } = useTranslation('player');
  return (
    <>
      <p className="text-sm text-muted-foreground">{t('registerText')}</p>
      <Link
        className="min-h-11 py-3 px-4 rounded-lg border font-semibold flex items-center justify-center gap-2 hover:bg-muted/50 transition-colors text-sm"
        to="/register"
      >
        {t('registerLink')}
      </Link>
    </>
  );
}

/** A neutral card in the style of the registration pages' closed panel; its heading takes focus when shown. */
function Notice({ heading, children }: { heading: string; children: ReactNode }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <main className="player-flow-shell min-h-screen bg-background text-foreground flex items-center justify-center p-4 md:p-8">
      <section role="status" className="registration-blocked bg-card p-8 rounded-2xl border shadow-sm flex flex-col gap-4 w-full max-w-md">
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold focus:outline-none">{heading}</h1>
        {children}
      </section>
    </main>
  );
}
