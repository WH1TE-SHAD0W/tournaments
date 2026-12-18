import { useCallback } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { boardKey, type BoardTable } from './board-api';
import { sendGroupMove, type GroupMoveRequest } from './group-move-api';

/**
 * What the admin reads when a group move fails, by code only (TAB-007 item 4): a group that has started, a table out
 * of service (named when the board knows it), a group that moved since the board was read, no answer, or any other
 * code through `errors.json`. Never the server's text.
 */
export function groupMoveFailureText(t: TFunction<'control-room'>, error: unknown, tables: readonly BoardTable[]): string {
  if (isNoAnswer(error)) return t('groups.noAnswer');
  const code = error instanceof RpcError ? error.code : 'INTERNAL_ERROR';
  if (code === 'STALE_VERSION') return t('groups.stale');
  const refusal = error instanceof RpcError ? error.refusal : undefined;
  if (code === 'CONFLICT' && refusal?.code === 'group_started') return t('groups.reason.started');
  if (code === 'CONFLICT' && refusal?.code === 'table_out_of_service') {
    const table = tables.find((item) => item.id === refusal.tableId);
    return table ? t('move.reason.tableOutWith', { label: table.label }) : t('move.reason.tableOut');
  }
  return `${t('groups.refused')} ${translateErrorCode(code)}`;
}

/**
 * Sends one group move at a time with the table the board showed (TAB-007 item 3) and the request id the typed client
 * adds. After every answer, a refusal included, the board is read again; the live `queue` events do the same for
 * another admin (item 5).
 */
export function useGroupMove(tables: readonly BoardTable[]) {
  const { t } = useTranslation('control-room');
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (move: GroupMoveRequest) => adminRequest(queryClient, () => sendGroupMove(move)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: boardKey() }),
  });
  const { mutate, isPending, error, reset } = mutation;
  const send = useCallback(
    (move: GroupMoveRequest) => {
      if (isPending || move.fromTableId === move.toTableId) return;
      reset();
      mutate(move);
    },
    [mutate, isPending, reset],
  );
  return { send, pending: isPending, failure: error ? groupMoveFailureText(t, error, tables) : null };
}

export type GroupMover = ReturnType<typeof useGroupMove>;
