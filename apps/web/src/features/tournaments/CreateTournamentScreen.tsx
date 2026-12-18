import '../players/players.css';
import '../setup/setup.css';
import './tournaments.css';

import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isUnanswered } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { checkSetupForm, trimmedDetails, type SetupDetails, type SetupProblem } from '../setup/setup-model';
import { TOURNAMENTS_KEY, createTournament } from './tournaments-api';

type Field = keyof SetupDetails;
const FIELD_ID: Record<Field, string> = { name: 'new-tournament-name', venue: 'new-tournament-venue', date: 'new-tournament-date' };

function fieldOf(problem: SetupProblem): Field {
  if (problem === 'nameRequired' || problem === 'nameTooLong') return 'name';
  if (problem === 'venueRequired' || problem === 'venueTooLong') return 'venue';
  return 'date';
}

/**
 * Creates a tournament (ADM-011 item 2): name, venue and date, checked with the setup form's rules, then `POST
 * /api/admin/tournaments`. The new tournament starts in Draft, owned by this account; the console then opens its setup.
 * A pending account is refused (`403 ACCOUNT_PENDING`). Composed from the setup screen's details form (ADR 0015).
 */
export function CreateTournamentScreen() {
  const { t } = useTranslation('tournaments');
  const { t: tAdmin } = useTranslation('admin');
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState<SetupDetails>({ name: '', venue: '', date: '' });
  const [problem, setProblem] = useState<SetupProblem | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const create = useMutation({
    mutationFn: (input: SetupDetails) => adminRequest(queryClient, () => createTournament(input)),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: TOURNAMENTS_KEY });
      await navigate({ to: '/admin/t/$tournamentId/setup', params: { tournamentId: created.id } });
    },
    onError: (error) => {
      if (isUnanswered(error)) setFailure(t('confirm.refused.unknown'));
      else if (error instanceof RpcError) setFailure(`${t('create.failed')} ${translateErrorCode(error.code)}`);
      else setFailure(`${t('create.failed')} ${translateErrorCode('INTERNAL_ERROR')}`);
    },
  });

  function change(field: Field, value: string) {
    setForm((previous) => ({ ...previous, [field]: value }));
    setProblem(null);
    setFailure(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (create.isPending) return;
    const found = checkSetupForm(form);
    setProblem(found);
    setFailure(null);
    if (found) {
      document.getElementById(FIELD_ID[fieldOf(found)])?.focus();
      return;
    }
    create.mutate(trimmedDetails(form));
  }

  const problemField = problem ? fieldOf(problem) : null;
  const describe = (field: Field) => (problemField === field ? 'new-tournament-error' : undefined);
  const busy = create.isPending;

  return (
    <section className="admin-panel tournaments-create" aria-labelledby="new-tournament-title">
      <div className="admin-eyebrow">{t('create.eyebrow')}</div>
      <h1 id="new-tournament-title" tabIndex={-1} ref={heading}>
        {t('create.title')}
      </h1>
      <p>{t('create.lead')}</p>
      <form className="admin-setup-form" onSubmit={submit} noValidate>
        <div className="admin-form-grid">
          <label className="admin-field admin-field-wide">
            {tAdmin('setup.fields.name')}
            <input
              id={FIELD_ID.name}
              name="name"
              value={form.name}
              disabled={busy}
              onChange={(event) => change('name', event.target.value)}
              aria-invalid={problemField === 'name' ? true : undefined}
              aria-describedby={describe('name')}
            />
          </label>
          <label className="admin-field">
            {tAdmin('setup.fields.venue')}
            <input
              id={FIELD_ID.venue}
              name="venue"
              value={form.venue}
              disabled={busy}
              onChange={(event) => change('venue', event.target.value)}
              aria-invalid={problemField === 'venue' ? true : undefined}
              aria-describedby={describe('venue')}
            />
          </label>
          <label className="admin-field">
            {tAdmin('setup.fields.date')}
            <input
              id={FIELD_ID.date}
              name="date"
              type="date"
              value={form.date}
              disabled={busy}
              onChange={(event) => change('date', event.target.value)}
              aria-invalid={problemField === 'date' ? true : undefined}
              aria-describedby={describe('date')}
            />
          </label>
        </div>
        {problem && (
          <p id="new-tournament-error" className="admin-field-error" role="alert">
            {tAdmin(`setup.validation.${problem}`)}
          </p>
        )}
        {failure && (
          <p className="admin-field-error" role="alert">
            {failure}
          </p>
        )}
        <div className="tournaments-actions">
          <button className="admin-primary-button" type="submit" disabled={busy}>
            <Plus aria-hidden="true" />
            {busy ? t('create.busy') : t('create.submit')}
          </button>
          <Link className="admin-secondary-button" to="/admin">
            {t('create.cancel')}
          </Link>
        </div>
      </form>
    </section>
  );
}
