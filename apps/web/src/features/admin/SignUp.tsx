import './sign-in.css';

import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AuthShell } from './AuthShell';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, signUpWithEmail } from './auth-api';
import { focusHeading } from './focus';
import { rateLimitText } from './rate-limit-text';

/** The server's limits (apps/server/src/modules/auth/routes.ts, `signUpBodySchema`); the server checks them again. */
const NAME_MAX_LENGTH = 100;
const EMAIL_MAX_LENGTH = 254;

type Field = 'name' | 'email' | 'password' | 'repeat';

/**
 * Organiser sign-up (ADM-009 items 1, 3 and 5), reached from the sign-in page. Composed from the sign-in and new-password
 * cards (ADR 0015). Every accepted sign-up shows the same "check your email" card, whether or not the email already has
 * an account; over the limit the page says to try again later.
 */
export function SignUp() {
  const { t } = useTranslation('admin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [message, setMessage] = useState('');
  const [invalid, setInvalid] = useState<Field | null>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const sending = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const repeatRef = useRef<HTMLInputElement>(null);

  function refuse(field: Field | null, text: string) {
    setInvalid(field);
    setMessage(text);
    const target = { name: nameRef, email: emailRef, password: passwordRef, repeat: repeatRef }[field ?? 'name'];
    if (field) target.current?.focus();
  }

  /** The same limits as the server, so most mistakes are named before anything is sent. */
  function problem(): [Field, string] | null {
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    if (trimmedName === '') return ['name', t('signUp.error.nameEmpty')];
    if (trimmedName.length > NAME_MAX_LENGTH) return ['name', t('signUp.error.nameLong', { count: NAME_MAX_LENGTH })];
    if (trimmedEmail === '') return ['email', t('forgot.error.empty')];
    if (trimmedEmail.length > EMAIL_MAX_LENGTH || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) return ['email', t('forgot.error.invalid')];
    if (password.length < MIN_PASSWORD_LENGTH) return ['password', t('reset.error.tooShort', { count: MIN_PASSWORD_LENGTH })];
    if (password.length > MAX_PASSWORD_LENGTH) return ['password', t('reset.error.tooLong', { count: MAX_PASSWORD_LENGTH })];
    if (repeat !== password) return ['repeat', t('reset.error.mismatch')];
    return null;
  }

  function check(): boolean {
    const found = problem();
    if (found) refuse(found[0], found[1]);
    return found === null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || !check()) return;
    sending.current = true;
    setPending(true);
    setMessage('');
    setInvalid(null);
    const result = await signUpWithEmail({ name: name.trim(), email: email.trim(), password });
    sending.current = false;
    setPending(false);
    switch (result.kind) {
      case 'sent':
        setPassword('');
        setRepeat('');
        setSent(true);
        break;
      case 'invalid':
        if (result.field === 'name') refuse('name', t('signUp.error.nameEmpty'));
        else if (result.field === 'password') refuse('password', t('reset.error.tooShort', { count: MIN_PASSWORD_LENGTH }));
        else if (result.field === 'email') refuse('email', t('forgot.error.invalid'));
        else refuse(null, t('signUp.error.general'));
        break;
      case 'rate-limited':
        refuse(null, rateLimitText(t, result.retryAfterSeconds));
        break;
      case 'network':
        refuse(null, t('signIn.error.network'));
        break;
      default:
        refuse(null, t('signUp.error.general'));
    }
  }

  const input = (field: Field, value: string, set: (v: string) => void) => ({
    value,
    className: 'admin-signin-input',
    'aria-invalid': invalid === field,
    'aria-describedby': 'admin-signup-error',
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      set(e.target.value);
      setMessage('');
      setInvalid(null);
    },
  });

  return (
    <AuthShell kicker={t('signUp.kicker')} title={t('signUp.title')} subtitle={t('signUp.subtitle')} note={t('signUp.note')}>
      {sent ? (
        <div className="admin-signin-card">
          <h2 tabIndex={-1} ref={focusHeading}>
            {t('signUp.sentTitle')}
          </h2>
          <p className="admin-signin-notice" role="status">
            <Check aria-hidden="true" />
            {t('signUp.sentText')}
          </p>
          <p className="admin-signin-lead">{t('signUp.sentNext')}</p>
          <Link className="admin-signin-secondary" to="/admin/sign-in">
            {t('forgot.back')}
          </Link>
        </div>
      ) : (
        <form className="admin-signin-card" onSubmit={(e) => void handleSubmit(e)} noValidate>
          <h2>{t('signUp.heading')}</h2>
          <p className="admin-signin-lead">{t('signUp.description', { min: MIN_PASSWORD_LENGTH })}</p>

          <label className="admin-signin-label" htmlFor="admin-signup-name">
            {t('signUp.name.label')}
          </label>
          <input id="admin-signup-name" name="name" type="text" autoComplete="name" maxLength={NAME_MAX_LENGTH} ref={nameRef} {...input('name', name, setName)} />

          <label className="admin-signin-label" htmlFor="admin-signup-email">
            {t('signIn.email.label')}
          </label>
          <input
            id="admin-signup-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={EMAIL_MAX_LENGTH}
            ref={emailRef} {...input('email', email, setEmail)}
          />

          <label className="admin-signin-label" htmlFor="admin-signup-password">
            {t('signIn.password.label')}
          </label>
          <input id="admin-signup-password" name="password" type="password" autoComplete="new-password" ref={passwordRef} {...input('password', password, setPassword)} />

          <label className="admin-signin-label" htmlFor="admin-signup-repeat">
            {t('signUp.repeat.label')}
          </label>
          <input id="admin-signup-repeat" name="repeat" type="password" autoComplete="new-password" ref={repeatRef} {...input('repeat', repeat, setRepeat)} />

          <p id="admin-signup-error" className="admin-signin-error" role="alert">
            {message}
          </p>

          <button className="admin-signin-submit" type="submit" disabled={pending}>
            {pending ? t('signUp.submitting') : t('signUp.submit')} <ArrowRight aria-hidden="true" />
          </button>
          <Link className="admin-signin-link" to="/admin/sign-in">
            {t('signUp.haveAccount')}
          </Link>
        </form>
      )}
    </AuthShell>
  );
}
