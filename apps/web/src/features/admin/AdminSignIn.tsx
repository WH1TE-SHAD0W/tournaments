import './sign-in.css';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useRouter } from '@tanstack/react-router';
import { ArrowRight, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AuthShell } from './AuthShell';
import { busyText, rateLimitText } from './rate-limit-text';
import { queryClient } from '@/queryClient';
import { safeAdminPath } from './session';
import { clearAdminData } from './admin-api';
import { readSession, signInWithEmail, signOut, type SignInResult } from './auth-api';

type ErrorState = Exclude<SignInResult, { kind: 'ok' }> | { kind: 'empty' } | { kind: 'sign-out' };

/** Admin sign-in with email and password (ADM-001 item 1). */
export function AdminSignIn({
  passwordChanged = false,
  sessionEnded = false,
  next,
}: {
  passwordChanged?: boolean;
  sessionEnded?: boolean;
  /** Page to return to after signing in; checked again here, only `/admin` paths pass. */
  next?: string;
}) {
  const { t } = useTranslation('admin');
  const navigate = useNavigate();
  const router = useRouter();
  const target = safeAdminPath(next) ?? '/admin';
  const goToTarget = () => {
    if (target === '/admin') void navigate({ to: '/admin' });
    else router.history.push(target);
  };
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ErrorState | null>(null);
  const [pending, setPending] = useState(false);
  const [session, setSession] = useState<'checking' | 'signed-in' | 'signed-out'>('checking');
  const [signedInAs, setSignedInAs] = useState<string | null>(null);
  const sending = useRef(false);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    void readSession().then((found) => {
      if (!alive) return;
      setSignedInAs(found.user);
      setSession(found.active ? 'signed-in' : 'signed-out');
    });
    return () => {
      alive = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    if (email.trim() === '' || password === '') {
      setError({ kind: 'empty' });
      return;
    }
    sending.current = true;
    setPending(true);
    setError(null);
    const result = await signInWithEmail(email.trim(), password);
    sending.current = false;
    setPending(false);
    if (result.kind === 'ok') {
      setPassword('');
      // Drop any leftover guard answer so the console starts from a fresh check.
      // and nothing the previous admin on this device had cached.
      clearAdminData(queryClient);
      goToTarget();
      return;
    }
    if (result.kind === 'invalid') {
      setPassword('');
      passwordRef.current?.focus();
    }
    setError(result);
  }

  async function handleSignOut() {
    setPending(true);
    const done = await signOut();
    setPending(false);
    if (done) {
      clearAdminData(queryClient);
      setSignedInAs(null);
      setSession('signed-out');
      setError(null);
    } else {
      setError({ kind: 'sign-out' });
    }
  }

  function errorText(state: ErrorState): string {
    switch (state.kind) {
      case 'empty':
        return t('signIn.error.empty');
      case 'invalid':
        return t('signIn.error.invalid');
      case 'not-verified':
        return t('signIn.error.notVerified');
      case 'network':
        return t('signIn.error.network');
      case 'sign-out':
        return t('signIn.error.signOut');
      case 'rate-limited':
        return rateLimitText(t, state.retryAfterSeconds);
      case 'busy':
        return busyText(t, state.retryAfterSeconds);
      default:
        return t('signIn.error.general');
    }
  }

  // Only an empty or a refused entry marks the fields; a lost connection or a rate limit is not their fault.
  const invalid = error !== null && (error.kind === 'empty' || error.kind === 'invalid');

  return (
    <AuthShell
      kicker={t('signIn.kicker')}
      title={t('signIn.title')}
      subtitle={t('signIn.subtitle')}
      note={t('signIn.note')}
    >
        {session === 'checking' ? (
          <div className="admin-signin-card" role="status">
            <p className="admin-signin-lead">{t('signIn.checking')}</p>
          </div>
        ) : session === 'signed-in' ? (
          <div className="admin-signin-card">
            <h2>{t('signIn.alreadyTitle')}</h2>
            {signedInAs && <p className="admin-signin-lead">{t('signIn.alreadyAs', { user: signedInAs })}</p>}
            <p className="admin-signin-lead">{t('signIn.alreadyText')}</p>
            <a
              className="admin-signin-submit"
              href={target}
              onClick={(e) => {
                e.preventDefault();
                goToTarget();
              }}
            >
              {t('signIn.continue')} <ArrowRight aria-hidden="true" />
            </a>
            <button
              type="button"
              className="admin-signin-secondary"
              onClick={() => void handleSignOut()}
              disabled={pending}
            >
              {t('signIn.signOut')}
            </button>
            <p className="admin-signin-error" role="alert" hidden={error === null}>
              {error ? errorText(error) : ''}
            </p>
          </div>
        ) : (
          <form className="admin-signin-card" onSubmit={(e) => void handleSubmit(e)} noValidate>
            <h2>{t('signIn.heading')}</h2>
            <p className="admin-signin-lead">{t('signIn.description')}</p>
            {sessionEnded && (
              <p className="admin-signin-notice admin-signin-notice-plain" role="status">
                {t('signIn.sessionEnded')}
              </p>
            )}
            {passwordChanged && (
              <p className="admin-signin-notice" role="status">
                <Check aria-hidden="true" />
                {t('signIn.passwordChanged')}
              </p>
            )}

            <label className="admin-signin-label" htmlFor="admin-email">
              {t('signIn.email.label')}
            </label>
            <input
              id="admin-email"
              name="email"
              className="admin-signin-input"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError(null);
              }}
              aria-invalid={invalid}
              aria-describedby="admin-signin-error"
            />

            <label className="admin-signin-label" htmlFor="admin-password">
              {t('signIn.password.label')}
            </label>
            <input
              id="admin-password"
              ref={passwordRef}
              name="password"
              className="admin-signin-input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError(null);
              }}
              aria-invalid={invalid}
              aria-describedby="admin-signin-error"
            />

            <p id="admin-signin-error" className="admin-signin-error" role="alert">
              {error ? errorText(error) : ''}
            </p>

            {error?.kind === 'not-verified' && (
              <Link className="admin-signin-link" to="/admin/verify-email">
                {t('signIn.verifyAgain')}
              </Link>
            )}

            <button className="admin-signin-submit" type="submit" disabled={pending}>
              {pending ? t('signIn.submitting') : t('signIn.submit')} <ArrowRight aria-hidden="true" />
            </button>
            <Link className="admin-signin-link" to="/admin/forgot-password">
              {t('signIn.forgot')}
            </Link>
          </form>
        )}
    </AuthShell>
  );
}
