import { useCallback, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { boardKey, type BoardTable } from './board-api';
import { sendQueueChange, type QueueChangeRequest } from './queue-change-api';

/**
 * What the admin reads when a queue change fails, by code only (TAB-004 AC2): the reason of a refused change (a
 * player in two matches at once, with the match in the way; a match in play; a table out of service), a stale version,
 * no answer, or any other code through `errors.json`. Never the server's text.
 */
export function queueFailureText(t: TFunction<'control-room'>, error: unknown, tables: readonly BoardTable[]): string {
  if (isNoAnswer(error)) return t('move.noAnswer');
  const code = error instanceof RpcError ? error.code : 'INTERNAL_ERROR';
  if (code === 'STALE_VERSION') return t('move.stale');
  const refusal = error instanceof RpcError ? error.refusal : undefined;
  if (code === 'CONFLICT' && refusal) {
    if (refusal.code === 'player_clash') {
      const clash = tables
        .flatMap((table) => [
          ...(table.current ? [{ table, match: table.current }] : []),
          ...table.queue.map((match) => ({ table, match })),
        ])
        .find(({ match }) => match.matchId === refusal.clashingMatchId);
      if (!clash) return t('move.reason.playerClash');
      const unknown = t('card.unknownPlayer');
      return t('move.reason.playerClashWith', {
        a: clash.match.playerA ?? unknown,
        b: clash.match.playerB ?? unknown,
        label: clash.table.label,
      });
    }
    if (refusal.code === 'match_in_play') return t('move.reason.matchInPlay');
    if (refusal.code === 'table_out_of_service') {
      const table = tables.find((item) => item.id === refusal.tableId);
      return table ? t('move.reason.tableOutWith', { label: table.label }) : t('move.reason.tableOut');
    }
  }
  return `${t('move.refused')} ${translateErrorCode(code)}`;
}

/**
 * Sends one queue change at a time (TAB-004 AC1) with the versions from the board (#902) and the request id the typed
 * client adds. After every answer, a refusal included, the board is read again; the live `queue` event does the same
 * for the other admin (TAB-004 AC3). A change waits for nothing in tap-to-confirm mode: that mode holds only the
 * automatic refills and swaps (TAB-003 item 4), never the admin's own change.
 */
export function useQueueChange(tables: readonly BoardTable[]) {
  const { t } = useTranslation('control-room');
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);
  // The refusal is described with the board as it was when the change was sent.
  const sentWith = useRef<readonly BoardTable[]>(tables);

  const mutation = useMutation({
    mutationFn: (change: QueueChangeRequest) => adminRequest(queryClient, () => sendQueueChange(change)),
    onMutate: () => setFailure(null),
    onError: (error) => setFailure(queueFailureText(t, error, sentWith.current)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: boardKey() }),
  });

  const { mutate, isPending } = mutation;
  const send = useCallback(
    (change: QueueChangeRequest | null) => {
      if (!change || isPending) return;
      sentWith.current = tables;
      mutate(change);
    },
    [mutate, isPending, tables],
  );

  return { send, pending: isPending, failure };
}

export type QueueChanger = ReturnType<typeof useQueueChange>;
