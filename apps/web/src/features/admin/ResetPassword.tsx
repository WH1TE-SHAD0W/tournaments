import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, resetPassword } from './auth-api';
import { AuthShell } from './AuthShell';
import { focusHeading } from './focus';
import { rateLimitText } from './rate-limit-text';

/**
 * Sets a new password from the emailed link (ADM-001 item 1). The link brings ?token=... (or ?error=INVALID_TOKEN);
 * the token is read once, taken out of the address and history at once, and kept only in memory.
 */
/** Reads the link's query once, as plain text (the router would turn a numeric-looking token into a number). */
function readLink(): { token: string; error: string } {
  const q = new URLSearchParams(window.location.search);
  return { token: q.get('token') ?? '', error: q.get('error') ?? '' };
}

export function ResetPassword() {
  const { t } = useTranslation('admin');
  const navigate = useNavigate();
  // Read once on first render; later renders (after the address is cleaned) keep this value.
  const [link] = useState(readLink);
  const token = link.token;
  const [linkBad, setLinkBad] = useState(Boolean(link.error) || !link.token);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);

  useEffect(() => {
    if (window.location.search !== '') {
      void navigate({ to: '/admin/reset-password', search: {}, replace: true });
    }
  }, [navigate]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const refuse = (message: string) => {
      setError(message);
      setFieldError(true);
      firstRef.current?.focus();
    };
    if (password.length < MIN_PASSWORD_LENGTH) return refuse(t('reset.error.tooShort', { count: MIN_PASSWORD_LENGTH }));
    if (password.length > MAX_PASSWORD_LENGTH) return refuse(t('reset.error.tooLong', { count: MAX_PASSWORD_LENGTH }));
    if (password !== repeat) return refuse(t('reset.error.mismatch'));
    sending.current = true;
    setPending(true);
    setError('');
    setFieldError(false);
    const result = await resetPassword(token, password);
    sending.current = false;
    setPending(false);
    switch (result.kind) {
      case 'ok':
        setPassword('');
        setRepeat('');
        void navigate({ to: '/admin/sign-in', search: { reset: true } });
        return;
      case 'invalid-token':
        setLinkBad(true);
        return;
      case 'too-short':
        return refuse(t('reset.error.tooShort', { count: MIN_PASSWORD_LENGTH }));
      case 'too-long':
        return refuse(t('reset.error.tooLong', { count: MAX_PASSWORD_LENGTH }));
      case 'rate-limited':
        return setError(rateLimitText(t, result.retryAfterSeconds));
      case 'network':
        // The request may have reached the server before the connection failed.
        return setError(t('reset.error.network'));
      default:
        return setError(t('reset.error.general'));
    }
  }

  return (
    <AuthShell kicker={t('reset.kicker')} title={t('reset.title')} subtitle={t('reset.subtitle')}>
      {linkBad ? (
        <div className="admin-signin-card">
          <h2 tabIndex={-1} ref={focusHeading}>
            {t('reset.badLinkTitle')}
          </h2>
          <p className="admin-signin-lead" role="alert">
            {t('reset.badLinkText')}
          </p>
          <Link className="admin-signin-submit" to="/admin/forgot-password">
            {t('reset.askAgain')} <ArrowRight aria-hidden="true" />
          </Link>
          <Link className="admin-signin-link" to="/admin/sign-in">
            {t('forgot.back')}
          </Link>
        </div>
      ) : (
        <form className="admin-signin-card" onSubmit={(e) => void handleSubmit(e)} noValidate>
          <h2>{t('reset.heading')}</h2>
          <p className="admin-signin-lead">{t('reset.description', { min: MIN_PASSWORD_LENGTH })}</p>
          <label className="admin-signin-label" htmlFor="admin-new-password">
            {t('reset.password.label')}
          </label>
          <input
            id="admin-new-password"
            ref={firstRef}
            name="new-password"
            className="admin-signin-input"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setError('');
              setFieldError(false);
            }}
            aria-invalid={fieldError}
            aria-describedby="admin-reset-error"
          />
          <label className="admin-signin-label" htmlFor="admin-repeat-password">
            {t('reset.repeat.label')}
          </label>
          <input
            id="admin-repeat-password"
            name="repeat-password"
            className="admin-signin-input"
            type="password"
            autoComplete="new-password"
            value={repeat}
            onChange={(e) => {
              setRepeat(e.target.value);
              setError('');
              setFieldError(false);
            }}
            aria-invalid={fieldError}
            aria-describedby="admin-reset-error"
          />
          <p id="admin-reset-error" className="admin-signin-error" role="alert">
            {error}
          </p>
          <button className="admin-signin-submit" type="submit" disabled={pending}>
            {pending ? t('reset.submitting') : t('reset.submit')} <ArrowRight aria-hidden="true" />
          </button>
        </form>
      )}
    </AuthShell>
  );
}
