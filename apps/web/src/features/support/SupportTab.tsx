import './support.css';
import { Navigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { formatIban } from '@tournaments/rules';
import { useTournamentId } from '@/lib/tournament-path';
import { useTournament } from '../dashboard/useTournament';
import { CopyField } from './CopyField';
import { PayQr } from './PayQr';

/**
 * The public "Podpora" tab (SPN-012, DSH-001 item 8): the organiser's text, the bank-transfer QR code and the details to
 * copy. While support is off the address leads to the Tables tab. Composed from the prototype's parts (ADR 0015).
 */
export function SupportTab() {
  const { t } = useTranslation('sponsors');
  const tournament = useTournament();
  const tournamentId = useTournamentId();
  const info = tournament.data;

  if (!info) {
    return (
      <div className="tab-state">
        {tournament.isError ? <p role="alert">{t('support.error')}</p> : <p role="status">{t('support.loading')}</p>}
      </div>
    );
  }
  const support = info.support;
  if (!support) return <Navigate to="/t/$tournamentId/tables" params={{ tournamentId }} replace />;

  return (
    <section className="support-page" aria-labelledby="support-heading">
      <h2 id="support-heading">{t('support.heading')}</h2>
      {support.text && <p className="support-text">{support.text}</p>}
      <PayQr
        className="support-qr"
        iban={support.iban}
        recipient={support.recipient}
        note={t('support.note', { name: info.name })}
        size={264}
        label={t('support.qrLabel')}
      />
      <p className="support-caption">{t('support.scan')}</p>
      <dl className="support-details">
        <CopyField what="recipient" label={t('support.recipient')} shown={support.recipient} copied={support.recipient} />
        <CopyField what="iban" label={t('support.iban')} shown={formatIban(support.iban)} copied={support.iban} />
      </dl>
      <p className="support-direct">{t('support.direct')}</p>
    </section>
  );
}
