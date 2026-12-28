import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError } from '@/lib/rpc';
import { adminKey, adminRequest } from '../admin/admin-api';
import { divisionsKey } from '../divisions/divisions-api';
import { MEMBER_STATES, memberStateOf, playersListPrefix, setMemberState, type AdminPlayer, type MemberState } from './players-api';

/**
 * ADM-022 item 1: the row's Off / Klub / SSTZ toggle. Composed from the timeline's segmented control (ADR 0015);
 * `aria-pressed` carries the state. A change to or from SSTZ takes the player out of their category and group and deletes
 * their unplayed matches (items 3 and 4), which another tap does not bring back, so it asks first when the player is in a
 * category. Not offered to a withdrawn player, who does not change pool. A refusal is said in text under the toggle.
 */
export function ClubToggle({ player, disabled }: { player: AdminPlayer; disabled: boolean }) {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<MemberState | null>(null);
  /** The option that asked: it gets the focus back when the question is closed. */
  const opener = useRef<HTMLButtonElement | null>(null);
  const current = memberStateOf(player);
  const changesPool = (next: MemberState) => (next === 'sstz') !== (current === 'sstz');
  const change = useMutation({
    mutationFn: (next: MemberState) => adminRequest(queryClient, () => setMemberState(player.id, next)),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: playersListPrefix() });
      void queryClient.invalidateQueries({ queryKey: divisionsKey });
      void queryClient.invalidateQueries({ queryKey: adminKey('groups') });
      void queryClient.invalidateQueries({ queryKey: adminKey('players', 'target-groups') });
    },
    onError: (err, next) => {
      if (err instanceof RpcError && err.code === 'INVALID_STATE') setError(t(changesPool(next) ? 'state.refused' : 'state.locked'));
      else setError(err instanceof RpcError ? translateErrorCode(err.code) : t('state.failed'));
    },
    onSettled: () => setAsking(null),
  });

  useEffect(() => {
    if (asking !== null || opener.current === null) return;
    opener.current.focus();
    opener.current = null;
  }, [asking]);

  function pick(next: MemberState, button: HTMLButtonElement) {
    if (next === current) return;
    setError(null);
    if (changesPool(next) && player.divisionId !== null) {
      opener.current = button;
      setAsking(next);
    } else change.mutate(next);
  }

  return (
    <div className="admin-state-toggle">
      <span className="admin-state-options" role="group" aria-label={t('state.group', { name: player.name })}>
        {MEMBER_STATES.map((state) => (
          <button
            key={state}
            type="button"
            className="admin-state-option"
            aria-pressed={current === state}
            aria-label={t('state.option', { state: t(`state.${state}`), name: player.name })}
            disabled={disabled || change.isPending || asking !== null || (player.status === 'withdrawn' && changesPool(state))}
            onClick={(event) => pick(state, event.currentTarget)}
          >
            {t(`state.${state}`)}
          </button>
        ))}
      </span>
      {asking && (
        <div className="admin-state-ask" role="group" aria-label={t('state.ask.confirm', { state: t(`state.${asking}`) })}>
          <p>{t('state.ask.text')}</p>
          <div>
            <button type="button" className="admin-secondary-button" autoFocus disabled={change.isPending} onClick={() => setAsking(null)}>
              {t('state.ask.cancel')}
            </button>
            <button type="button" className="admin-secondary-button" disabled={change.isPending} onClick={() => change.mutate(asking)}>
              {t('state.ask.confirm', { state: t(`state.${asking}`) })}
            </button>
          </div>
        </div>
      )}
      {error && (
        <span className="admin-form-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
