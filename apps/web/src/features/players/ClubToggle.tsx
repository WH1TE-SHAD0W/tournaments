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
 * their unplayed matches (items 3 and 4), which another tap does not bring back, so it always asks first: this list can be
 * half a minute old, so it does not know for sure that the player is in no category. Not offered to a withdrawn player, who
 * does not change pool. A refusal is said in text under the toggle until the player's state changes.
 */
export function ClubToggle({
  player,
  disabled,
  onChanged,
}: {
  player: Pick<AdminPlayer, 'id' | 'name' | 'status' | 'memberState' | 'clubPlayer'>;
  disabled: boolean;
  /** Also told when a change was tried, for a screen with its own list ("Detekcie", DET-011 item 1). */
  onChanged?: () => void;
}) {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const [error, setError] = useState<{ text: string; at: MemberState } | null>(null);
  const [asking, setAsking] = useState<MemberState | null>(null);
  /** The option that asked: it gets the focus back when the question is closed. */
  const opener = useRef<HTMLButtonElement | null>(null);
  const current = memberStateOf(player);
  const changesPool = (next: MemberState) => (next === 'sstz') !== (current === 'sstz');
  const change = useMutation({
    mutationFn: (next: MemberState) => adminRequest(queryClient, () => setMemberState(player.id, next)),
    // Also after a refusal or a lost answer: the row may be old, or the change may be saved.
    onSettled: () => {
      setAsking(null);
      onChanged?.();
      void queryClient.invalidateQueries({ queryKey: playersListPrefix() });
      void queryClient.invalidateQueries({ queryKey: divisionsKey });
      void queryClient.invalidateQueries({ queryKey: adminKey('groups') });
      void queryClient.invalidateQueries({ queryKey: adminKey('players', 'target-groups') });
    },
    onError: (err, next) => {
      if (err instanceof RpcError && err.code === 'INVALID_STATE') setError({ text: t(changesPool(next) ? 'state.refused' : 'state.locked'), at: current });
      else setError({ text: err instanceof RpcError ? translateErrorCode(err.code) : t('state.failed'), at: current });
    },
  });

  useEffect(() => {
    if (asking !== null || opener.current === null) return;
    opener.current.focus();
    opener.current = null;
  }, [asking]);

  function pick(next: MemberState, button: HTMLButtonElement) {
    setError(null);
    if (next === current) return;
    if (changesPool(next)) {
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
      {error?.at === current && (
        <span className="admin-form-error" role="alert">
          {error.text}
        </span>
      )}
    </div>
  );
}
