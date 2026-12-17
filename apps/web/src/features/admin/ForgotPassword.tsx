import { useRef, useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { requestPasswordReset } from './auth-api';
import { AuthShell } from './AuthShell';
import { focusHeading } from './focus';
import { rateLimitText } from './rate-limit-text';

/** Asks for a password reset link (ADM-001 item 1). The answer is the same for any address. */
export function ForgotPassword() {
  const { t } = useTranslation('admin');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  // Only an empty or refused entry marks the field; a lost connection or a rate limit is not its fault.
  const [fieldError, setFieldError] = useState(false);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const sending = useRef(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    if (email.trim() === '') {
      setError(t('forgot.error.empty'));
      setFieldError(true);
      return;
    }
    sending.current = true;
    setPending(true);
    setError('');
    setFieldError(false);
    const result = await requestPasswordReset(email.trim());
    sending.current = false;
    setPending(false);
    switch (result.kind) {
      case 'sent':
        setSent(true);
        break;
      case 'invalid-email':
        setError(t('forgot.error.invalid'));
        setFieldError(true);
        break;
      case 'rate-limited':
        setError(rateLimitText(t, result.retryAfterSeconds));
        break;
      case 'server-error':
      case 'already-verified':
      case 'email-mismatch':
        setError(t('forgot.error.server'));
        break;
      default:
        setError(t('signIn.error.network'));
    }
  }

  return (
    <AuthShell kicker={t('forgot.kicker')} title={t('forgot.title')} subtitle={t('forgot.subtitle')}>
      {sent ? (
        <div className="admin-signin-card">
          <h2 tabIndex={-1} ref={focusHeading}>
            {t('forgot.sentTitle')}
          </h2>
          <p className="admin-signin-notice" role="status">
            <Check aria-hidden="true" />
            {t('forgot.sentText')}
          </p>
          <Link className="admin-signin-secondary" to="/admin/sign-in">
            {t('forgot.back')}
          </Link>
        </div>
      ) : (
        <form className="admin-signin-card" onSubmit={(e) => void handleSubmit(e)} noValidate>
          <h2>{t('forgot.heading')}</h2>
          <p className="admin-signin-lead">{t('forgot.description')}</p>
          <label className="admin-signin-label" htmlFor="admin-forgot-email">
            {t('signIn.email.label')}
          </label>
          <input
            id="admin-forgot-email"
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
              setError('');
              setFieldError(false);
            }}
            aria-invalid={fieldError}
            aria-describedby="admin-forgot-error"
          />
          <p id="admin-forgot-error" className="admin-signin-error" role="alert">
            {error}
          </p>
          <button className="admin-signin-submit" type="submit" disabled={pending}>
            {pending ? t('forgot.submitting') : t('forgot.submit')} <ArrowRight aria-hidden="true" />
          </button>
          <Link className="admin-signin-link" to="/admin/sign-in">
            {t('forgot.back')}
          </Link>
        </form>
      )}
    </AuthShell>
  );
}
