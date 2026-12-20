import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { playersListPrefix, setClubPlayer, type AdminPlayer } from './players-api';

/**
 * ADM-018 item 1: the row's "Registrovaný hráč klubu" toggle. Composed from the row's secondary button (ADR 0015);
 * `aria-pressed` carries the state, the visible text says it too. A refusal (409 after the bracket is confirmed)
 * is shown in text under the button.
 */
export function ClubToggle({ player, disabled }: { player: AdminPlayer; disabled: boolean }) {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const on = player.clubPlayer === true;
  const change = useMutation({
    mutationFn: (next: boolean) => adminRequest(queryClient, () => setClubPlayer(player.id, next)),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: playersListPrefix() });
    },
    onError: (err) => {
      if (err instanceof RpcError && err.code === 'INVALID_STATE') setError(t('club.locked'));
      else setError(err instanceof RpcError ? translateErrorCode(err.code) : t('club.failed'));
    },
  });
  return (
    <span className="admin-club-toggle">
      <button
        type="button"
        className={`admin-secondary-button ${on ? 'admin-club-on' : ''}`}
        aria-pressed={on}
        aria-label={t('club.toggleLabel', { name: player.name })}
        disabled={disabled || change.isPending}
        onClick={() => change.mutate(!on)}
      >
        <BadgeCheck aria-hidden="true" />
        {on ? t('club.on') : t('club.off')}
      </button>
      {error && (
        <span className="admin-form-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
