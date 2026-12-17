import { useRef, useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { requestVerificationEmail } from './auth-api';
import { AuthShell } from './AuthShell';
import { focusHeading } from './focus';
import { rateLimitText } from './rate-limit-text';

/**
 * Where the emailed verification link ends (ADM-001 item 1). Only our own marker `verified` (in the callback we
 * send) without an `error` means verified. An `error` means the link is expired or invalid. Without either (for
 * example from the sign-in refusal EMAIL_NOT_VERIFIED) the form for a new link is shown.
 */
export function VerifyEmail({ error: linkError, verified }: { error?: string; verified?: boolean }) {
  const { t } = useTranslation('admin');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [fieldError, setFieldError] = useState(false);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const sending = useRef(false);
  const asking = Boolean(linkError) || verified !== true;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    if (email.trim() === '') {
      setMessage(t('verify.error.empty'));
      setFieldError(true);
      return;
    }
    sending.current = true;
    setPending(true);
    setMessage('');
    setFieldError(false);
    const result = await requestVerificationEmail(email.trim());
    sending.current = false;
    setPending(false);
    switch (result.kind) {
      case 'sent':
        setSent(true);
        break;
      case 'invalid-email':
        setMessage(t('verify.error.invalid'));
        setFieldError(true);
        break;
      case 'already-verified':
        setMessage(t('verify.error.alreadyVerified'));
        break;
      case 'email-mismatch':
        setMessage(t('verify.error.mismatch'));
        break;
      case 'rate-limited':
        setMessage(rateLimitText(t, result.retryAfterSeconds));
        break;
      case 'server-error':
        setMessage(t('verify.error.server'));
        break;
      default:
        setMessage(t('signIn.error.network'));
    }
  }

  return (
    <AuthShell kicker={t('verify.kicker')} title={t('verify.title')} subtitle={t('verify.subtitle')}>
      {!asking ? (
        <div className="admin-signin-card">
          <h2 tabIndex={-1} ref={focusHeading}>
            {t('verify.doneTitle')}
          </h2>
          <p className="admin-signin-notice" role="status">
            <Check aria-hidden="true" />
            {t('verify.doneText')}
          </p>
          <Link className="admin-signin-submit" to="/admin/sign-in">
            {t('verify.signIn')} <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      ) : sent ? (
        <div className="admin-signin-card">
          <h2 tabIndex={-1} ref={focusHeading}>
            {t('verify.sentTitle')}
          </h2>
          <p className="admin-signin-notice" role="status">
            <Check aria-hidden="true" />
            {t('verify.sentText')}
          </p>
          <Link className="admin-signin-secondary" to="/admin/sign-in">
            {t('forgot.back')}
          </Link>
        </div>
      ) : (
        <form className="admin-signin-card" onSubmit={(e) => void handleSubmit(e)} noValidate>
          <h2>{linkError ? t('verify.badTitle') : t('verify.neededTitle')}</h2>
          <p className="admin-signin-lead">{linkError ? t('verify.badText') : t('verify.neededText')}</p>
          <label className="admin-signin-label" htmlFor="admin-verify-email">
            {t('signIn.email.label')}
          </label>
          <input
            id="admin-verify-email"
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
              setMessage('');
              setFieldError(false);
            }}
            aria-invalid={fieldError}
            aria-describedby="admin-verify-error"
          />
          <p id="admin-verify-error" className="admin-signin-error" role="alert">
            {message}
          </p>
          <button className="admin-signin-submit" type="submit" disabled={pending}>
            {pending ? t('verify.submitting') : t('verify.submit')} <ArrowRight aria-hidden="true" />
          </button>
          <Link className="admin-signin-link" to="/admin/sign-in">
            {t('forgot.back')}
          </Link>
        </form>
      )}
    </AuthShell>
  );
}
