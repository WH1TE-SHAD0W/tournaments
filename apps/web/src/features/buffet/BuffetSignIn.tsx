import '../referee/referee.css';
import '../referee/referee-polish.css';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { RpcError } from '@/lib/rpc';
import { signInBuffet } from './buffet-api';

const NAME_KEY = 'rally_buffet_name';

/** The name typed last time on this device (BUF-002 item 4: typed once, kept on the device). */
function storedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

/**
 * The buffet PIN screen (BUF-002 items 1 to 3, BUF-004 item 4), composed from the referee PIN screen's aside, card,
 * label, input and primary button (`pin.tsx`, ADR 0015) with a second field for the server's name. The limits mirror
 * the server's (PIN 4 to 8 digits, name 1 to 60 characters), which checks them again.
 */
export function BuffetSignIn({ tournamentId, ended, onSignedIn }: { tournamentId: string; ended: boolean; onSignedIn: () => void }) {
  const { t } = useTranslation('buffet');
  const [pin, setPin] = useState('');
  const [name, setName] = useState(storedName);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pin.length < 4 || pin.length > 8) return setError(t('signIn.errorPinLength'));
    const trimmed = name.trim();
    if (trimmed.length < 1 || trimmed.length > 60) return setError(t('signIn.errorName'));
    setBusy(true);
    setError('');
    try {
      await signInBuffet(tournamentId, { pin, name: trimmed });
      try {
        localStorage.setItem(NAME_KEY, trimmed);
      } catch {
        // A browser without storage only asks for the name again next time.
      }
      setPin('');
      onSignedIn();
    } catch (err) {
      setError(
        err instanceof RpcError && err.status === 401
          ? t('signIn.errorInvalid')
          : err instanceof RpcError && err.status === 429
            ? t('signIn.errorRateLimit')
            : t('signIn.errorGeneral'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="ref-pin-layout" aria-labelledby="buffet-signin-heading">
      <div className="ref-pin-aside">
        <div className="ref-kicker">{t('signIn.kicker')}</div>
        <p className="mt-4 text-3xl font-bold">
          {t('signIn.title1')} <span className="text-primary">{t('signIn.title2')}</span>
        </p>
        <p>{t('signIn.subtitle')}</p>
        <div className="ref-pin-note">
          <ShieldCheck aria-hidden="true" />
          <span>{t('signIn.note')}</span>
        </div>
      </div>
      <form className="ref-pin-card" onSubmit={submit} noValidate>
        <div className="ref-card-overline">{t('signIn.overline')}</div>
        <h1 id="buffet-signin-heading" className="text-[22px] font-bold">{t('signIn.heading')}</h1>
        <p>{t('signIn.description')}</p>
        {ended && <p role="status" className="ref-pin-hint">{t('session.ended')}</p>}
        <label className="ref-label" htmlFor="buffet-pin">{t('signIn.pinLabel')}</label>
        <input
          id="buffet-pin"
          className="ref-pin-input"
          type="password"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={8}
          placeholder={t('signIn.pinPlaceholder')}
          value={pin}
          onChange={(event) => {
            setPin(event.target.value.replace(/\D/g, '').slice(0, 8));
            setError('');
          }}
          aria-invalid={Boolean(error)}
          aria-describedby="buffet-pin-hint"
        />
        <p id="buffet-pin-hint" className="ref-pin-hint">{t('signIn.pinHint')}</p>
        <label className="ref-label mt-4" htmlFor="buffet-name">{t('signIn.nameLabel')}</label>
        <input
          id="buffet-name"
          className="ref-pin-input"
          type="text"
          autoComplete="name"
          maxLength={60}
          placeholder={t('signIn.namePlaceholder')}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
        />
        {error && <p className="ref-form-error" role="alert">{error}</p>}
        <button className="ref-primary-button ref-pin-submit" type="submit" disabled={busy}>
          {busy ? t('signIn.submitting') : t('signIn.submit')} <ArrowRight aria-hidden="true" />
        </button>
      </form>
    </section>
  );
}
