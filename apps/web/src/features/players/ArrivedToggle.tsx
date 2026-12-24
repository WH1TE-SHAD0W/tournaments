import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Square, SquareCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatTime } from '@/lib/format';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { playersListPrefix, setArrived, type AdminPlayer } from './players-api';

/**
 * ADM-021 item 1: the row's "Prítomný" tick at the desk, beside the player's name. Composed from the row's secondary
 * button, like `ClubToggle` (ADR 0015). One tap marks the player, another takes the mark back, neither asks. The
 * state is in the text (the arrival time), the ticked box and `aria-pressed`, not only in the colour. It works while a
 * form is open: it cannot lose typed data.
 */
export function ArrivedToggle({ player }: { player: AdminPlayer }) {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const arrivedAt = player.arrivedAt ?? null;
  const on = arrivedAt !== null;
  const change = useMutation({
    mutationFn: (next: boolean) => adminRequest(queryClient, () => setArrived(player.id, next)),
    onSuccess: (saved) => {
      setError(null);
      // The answer shows at once in every list on screen (the next person is waiting); the lists are then read again.
      queryClient.setQueriesData<AdminPlayer[]>({ queryKey: playersListPrefix() }, (list) =>
        list?.map((row) => (row.id === saved.id ? { ...row, arrivedAt: saved.arrivedAt, updatedAt: saved.updatedAt } : row)),
      );
    },
    onError: (err) => {
      if (err instanceof RpcError && err.code === 'INVALID_STATE') setError(t('arrived.notActive'));
      else setError(err instanceof RpcError ? translateErrorCode(err.code) : t('arrived.failed'));
    },
    // After a refusal or a lost answer too: the row then shows what the server has.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: playersListPrefix() }),
  });
  const time = arrivedAt === null ? '' : formatTime(arrivedAt);
  return (
    <span className="admin-arrived-toggle">
      <button
        type="button"
        className={`admin-secondary-button ${on ? 'admin-arrived-on' : ''}`}
        aria-pressed={on}
        aria-label={on ? t('arrived.toggleLabelOn', { name: player.name, time }) : t('arrived.toggleLabel', { name: player.name })}
        disabled={change.isPending}
        onClick={() => change.mutate(!on)}
      >
        {on ? <SquareCheck aria-hidden="true" /> : <Square aria-hidden="true" />}
        <span>{t('arrived.button')}</span>
        {on && <span className="admin-arrived-time">{time}</span>}
      </button>
      {error && (
        <span className="admin-form-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
