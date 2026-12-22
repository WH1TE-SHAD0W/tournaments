import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, ArrowDownUp, BadgeCheck, CircleAlert, ListPlus } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { EmptyState, PanelHeading } from '../admin/shared';
import { boardKey, type BoardTable } from './board-api';
import {
  confirmPendingMoves,
  fetchMatchNames,
  fetchPendingMoves,
  pendingMovesKey,
  pendingNamesKey,
  type PendingMoves,
} from './pending-moves-api';
import { MatchPlayers } from './MatchPlayers';
import { matchNamesText, type MatchNames } from './match-names';

type Names = Record<string, MatchNames>;

/** What the admin reads when confirming fails, by code only: a list changed since, no answer, or any other code. */
function pendingFailureText(t: TFunction<'control-room'>, error: unknown): string {
  if (isNoAnswer(error)) return t('pending.noAnswer');
  const code = error instanceof RpcError ? error.code : 'INTERNAL_ERROR';
  if (code === 'STALE_VERSION') return t('pending.stale');
  return `${t('pending.refused')} ${translateErrorCode(code)}`;
}

/**
 * Tap-to-confirm on the board (TAB-003 item 4). Composed (ADR 0015) from the prototype's `ControlView` queue panel
 * (`admin-panel admin-queue-panel`, `PanelHeading`, `admin-queue-list` rows with `admin-queue-index` and
 * `admin-queue-match`) and its toolbar's `admin-primary-button` with the `Activity` icon (Automaticky priradiť). While
 * the mode is on, it lists the waiting refills and swaps as one list and confirms the whole list at once, sending back
 * the version it was shown; a list changed since is refused, its message shown and the list read again. With the mode
 * off (or the mode not known yet) it shows nothing. The list is read again after every answer and on every board
 * event (ControlRoomBoard), and the board after every answer.
 */
export function PendingMovesPanel({ tables, pollMs }: { tables: readonly BoardTable[]; pollMs?: number | false }) {
  const { t } = useTranslation('control-room');
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);

  const pending = useQuery({
    queryKey: pendingMovesKey(),
    queryFn: () => adminRequest(queryClient, fetchPendingMoves),
    retry: false,
    refetchInterval: pollMs ?? false,
  });
  const data = pending.data;
  const on = data?.tapToConfirm === true;

  // A refilled match is on no table yet, so its names come from the console's matches list.
  const refillIds = on ? data.refills.map((r) => r.matchId).sort() : [];
  const names = useQuery({
    queryKey: pendingNamesKey(refillIds),
    queryFn: () => fetchMatchNames(refillIds),
    enabled: refillIds.length > 0,
    retry: false,
    staleTime: 30_000,
  });

  const confirm = useMutation({
    mutationFn: (version: string) => adminRequest(queryClient, () => confirmPendingMoves(version)),
    onMutate: () => setFailure(null),
    onError: (error) => setFailure(pendingFailureText(t, error)),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: pendingMovesKey() });
      void queryClient.invalidateQueries({ queryKey: boardKey() });
    },
  });

  if (!on) return null;
  const count = data.refills.length + data.swaps.length;

  return (
    <section className="admin-panel admin-queue-panel" aria-label={t('pending.title')}>
      <PanelHeading
        eyebrow={t('pending.eyebrow')}
        title={t('pending.title')}
        action={<span className="admin-muted-count">{t('pending.count', { count })}</span>}
      />
      {failure && (
        <p className="admin-form-error admin-queue-error" role="alert">
          <CircleAlert aria-hidden="true" />
          {failure}
        </p>
      )}
      {count === 0 ? (
        <EmptyState icon={<BadgeCheck />} title={t('pending.empty.title')} detail={t('pending.empty.detail')} />
      ) : (
        <>
          <ol className="admin-queue-list" aria-label={t('pending.list')} aria-busy={confirm.isPending}>
            {rowsOf(t, data, tables, names.data ?? {}).map((row, index) => (
              <li className="admin-queue-row" key={row.key}>
                <span className="admin-queue-index">{String(index + 1).padStart(2, '0')}</span>
                <div className="admin-queue-match">
                  <strong>
                    {row.icon} {row.title}
                  </strong>
                  <span>{row.detail}</span>
                </div>
              </li>
            ))}
          </ol>
          <div className="admin-control-toolbar">
            <div>
              <span className="admin-muted-count">{t('pending.hint')}</span>
            </div>
            <button
              type="button"
              className="admin-primary-button"
              disabled={confirm.isPending || pending.isFetching}
              onClick={() => confirm.mutate(data.version)}
            >
              <Activity aria-hidden="true" />
              {confirm.isPending ? t('pending.confirming') : t('pending.confirm')}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

interface Row {
  key: string;
  icon: ReactNode;
  title: ReactNode;
  detail: string;
}

/** The refills first, then the swaps, each with the names the board or the public list knows. */
function rowsOf(t: TFunction<'control-room'>, data: PendingMoves, tables: readonly BoardTable[], names: Names): Row[] {
  const unknown = t('card.unknownPlayer');
  const label = (tableId: string) => tables.find((table) => table.id === tableId)?.label ?? unknown;
  const onBoard = (matchId: string): MatchNames | undefined => {
    for (const table of tables) {
      const item = table.queue.find((q) => q.matchId === matchId);
      if (item) return item;
    }
    return names[matchId];
  };
  const title = (matchId: string) => {
    const found = onBoard(matchId);
    return found ? <MatchPlayers match={found} /> : t('pending.unknownMatch');
  };
  const text = (matchId: string) => {
    const found = onBoard(matchId);
    return found ? t('move.match', matchNamesText(found, unknown)) : t('pending.unknownMatch');
  };
  return [
    ...data.refills.map((refill) => ({
      key: `r-${refill.matchId}`,
      icon: <ListPlus aria-hidden="true" />,
      title: title(refill.matchId),
      detail: t('pending.refill', { label: label(refill.tableId), position: refill.queuePosition }),
    })),
    ...data.swaps.map((swap) => ({
      key: `s-${swap.blockedMatchId}-${swap.readyMatchId}`,
      icon: <ArrowDownUp aria-hidden="true" />,
      title: title(swap.readyMatchId),
      detail: t('pending.swap', { label: label(swap.tableId), from: label(swap.fromTableId), blocked: text(swap.blockedMatchId) }),
    })),
  ];
}
