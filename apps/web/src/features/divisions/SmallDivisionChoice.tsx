import './small-division-choice.css';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { RpcError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey, adminRequest } from '../admin/admin-api';
import { fetchGroupSizes } from '../groups/api';
import { saveSmallDivisionChoice } from './divisions-api';
import { offersSmallChoice, type AdminDivision, type SmallDivisionChoice as Choice } from './divisions-model';

/** What the group-sizes read answers that this panel uses: the active player count and the saved choice. */
interface SmallReading {
  playerCount: number;
  smallDivisionChoice?: Choice | null;
}

const CHOICES: readonly Choice[] = ['one_group', 'straight_to_bracket'];

/**
 * DIV-005 item 3: under 6 players the admin picks one group or going straight to the bracket (item 4, #893: no groups,
 * the seed order is drawn in the bracket preview after the start). The panel shows the saved
 * choice and saves a new one through the division PATCH route. A failed send keeps the saved choice on screen.
 */
export function SmallDivisionChoice({ division }: { division: AdminDivision }) {
  const { t } = useTranslation('divisions');
  const queryClient = useQueryClient();

  const reading = useQuery({
    queryKey: adminKey('divisions', division.id, 'small-choice'),
    queryFn: () => fetchGroupSizes(queryClient, division.id) as Promise<SmallReading>,
    enabled: division.stage === 'pool',
  });

  const save = useMutation({
    mutationFn: (choice: Choice) => adminRequest(queryClient, () => saveSmallDivisionChoice(division.id, choice)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKey('divisions') });
      void queryClient.invalidateQueries({ queryKey: adminKey('groups') });
    },
  });

  if (division.stage !== 'pool') return null;
  if (reading.isError) {
    return (
      <section className="admin-panel small-division-choice" aria-labelledby="small-choice-title" role="alert">
        <h2 id="small-choice-title">{t('smallChoice.title')}</h2>
        <p>{t('smallChoice.loadError')}</p>
      </section>
    );
  }
  if (!reading.data || !offersSmallChoice(reading.data.playerCount)) return null;

  const saved = reading.data.smallDivisionChoice ?? null;
  const pending = save.isPending ? save.variables : null;
  const failure = save.error;

  return (
    <section className="admin-panel small-division-choice" aria-labelledby="small-choice-title">
      <h2 id="small-choice-title">{t('smallChoice.title')}</h2>
      <p>{t('smallChoice.intro')}</p>
      <div className="small-division-choice-options" role="group" aria-label={t('smallChoice.title')}>
        {CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            className={saved === choice ? 'admin-primary-button small-division-choice-button' : 'admin-secondary-button small-division-choice-button'}
            aria-pressed={saved === choice}
            aria-describedby={choice === 'straight_to_bracket' ? 'small-choice-straight-hint' : undefined}
            disabled={pending !== null}
            onClick={() => save.mutate(choice)}
          >
            {choice === 'one_group' ? t('smallChoice.oneGroup') : t('smallChoice.straight')}
          </button>
        ))}
      </div>
      <p id="small-choice-straight-hint" className="small-division-choice-hint">
        {t('smallChoice.straightHint')}
      </p>
      <p className="small-division-choice-state" aria-live="polite">
        {pending !== null
          ? t('smallChoice.saving')
          : saved !== null
            ? t('smallChoice.chosen', { choice: saved === 'one_group' ? t('smallChoice.oneGroup') : t('smallChoice.straight') })
            : t('smallChoice.unchosen')}
      </p>
      {failure && (
        <p role="alert">
          {failure instanceof RpcError ? translateErrorCode(failure.code) : t('smallChoice.noAnswer')}
        </p>
      )}
    </section>
  );
}
