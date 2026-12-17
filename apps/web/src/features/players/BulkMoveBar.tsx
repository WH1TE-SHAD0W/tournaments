import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { fetchTargetGroups, movePlayersToDivision, targetGroupsKey, type AdminDivisionOption, type BulkMoveInput } from './players-api';

/** What a successful move reports to the list: how many moved, where, and whether the warning applies. */
export interface MoveOutcome {
  count: number;
  divisionName: string;
  uneven: boolean;
}

/**
 * The text for a refusal, from the code and the field the server names (DIV-003). The server names no player, so the
 * text never names one; every refusal says that nobody moved, because the move is one transaction.
 */
const REFUSAL_KEYS = {
  matchLocked: 'bulk.refused.matchLocked',
  notActive: 'bulk.refused.notActive',
  targetStage: 'bulk.refused.targetStage',
  targetGroup: 'bulk.refused.targetGroup',
  gone: 'bulk.refused.gone',
  targetGone: 'bulk.refused.targetGone',
  groupSize: 'bulk.refused.groupSize',
  generic: 'bulk.refused.generic',
} as const;
type RefusalKey = keyof typeof REFUSAL_KEYS;

function refusalKey(code: string, field: string | undefined): RefusalKey {
  if (code === 'MATCH_LOCKED' && field === 'playerId') return 'matchLocked';
  if (code === 'MATCH_LOCKED' && field === 'targetGroupId') return 'targetStage';
  if (code === 'VALIDATION_ERROR' && field === 'playerId') return 'notActive';
  if (code === 'VALIDATION_ERROR' && field === 'targetGroupId') return 'targetGroup';
  if (code === 'NOT_FOUND' && (field === 'playerIds' || field === 'playerId')) return 'gone';
  if (code === 'NOT_FOUND' && field === 'targetDivisionId') return 'targetGone';
  if (code === 'NOT_FOUND' && field === 'targetGroupId') return 'targetGroup';
  if (code === 'INVALID_STATE' && field === 'groupSize') return 'groupSize';
  return 'generic';
}

/**
 * The bulk move (DIV-003 AC1 and AC2), in the prototype's `admin-bulk-bar`: the count of the selection, the target
 * division and, when the target has locked groups, the group the server requires. It sits in the flow above the table,
 * so it never covers a row. A save sends the selection sorted by id and the target; a retry after a lost answer is the
 * same body, so the RPC client sends the same request id and the server saves the move once.
 */
export function BulkMoveBar({
  selectedIds,
  divisions,
  onMoved,
  onRefreshList,
}: {
  selectedIds: readonly string[];
  divisions: readonly AdminDivisionOption[];
  onMoved: (outcome: MoveOutcome) => void;
  /** The list is read again: after a lost answer, or when the server says a player or the target is gone. */
  onRefreshList: () => void;
}) {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const [targetId, setTargetId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [refusal, setRefusal] = useState<string | null>(null);

  const groups = useQuery({
    queryKey: targetGroupsKey(targetId),
    queryFn: () => adminRequest(queryClient, () => fetchTargetGroups(targetId)),
    enabled: targetId !== '',
    retry: false,
  });
  const lockedGroups = (groups.data ?? []).filter((group) => group.locked);
  const groupRequired = lockedGroups.length > 0;
  const groupReady = targetId === '' || (groups.isSuccess && (!groupRequired || groupId !== ''));
  const count = selectedIds.length;
  const targetName = divisions.find((division) => division.id === targetId)?.name ?? '';

  const move = useMutation({
    mutationFn: (body: BulkMoveInput) => adminRequest(queryClient, () => movePlayersToDivision(body)),
    onSuccess: (answer) => {
      setRefusal(null);
      setTargetId('');
      setGroupId('');
      onMoved({ count: answer.movedCount, divisionName: targetName, uneven: answer.unevenWarning !== undefined });
    },
    onError: (error) => {
      if (isNoAnswer(error)) {
        setRefusal(t('bulk.noAnswer'));
        onRefreshList();
        return;
      }
      if (error instanceof RpcError) {
        const key = refusalKey(error.code, error.field);
        const text = t(REFUSAL_KEYS[key]);
        setRefusal(key === 'generic' ? `${text} ${translateErrorCode(error.code)}` : text);
        if (key === 'gone' || key === 'targetGone') onRefreshList();
        return;
      }
      setRefusal(t(REFUSAL_KEYS.generic));
    },
  });

  function submit() {
    if (move.isPending || count === 0 || targetId === '' || !groupReady) return;
    // Fixed key order and sorted ids: the same selection and target give the same body, so the same request id.
    const playerIds = [...selectedIds].sort();
    const body: BulkMoveInput = groupRequired
      ? { playerIds, targetDivisionId: targetId, targetGroupId: groupId }
      : { playerIds, targetDivisionId: targetId };
    setRefusal(null);
    move.mutate(body);
  }

  const disabled = move.isPending || count === 0 || targetId === '' || !groupReady;

  return (
    <section className="admin-bulk-bar" aria-label={t('bulk.region')}>
      <div className="admin-bulk-count">
        <span role="status" aria-live="polite" className="admin-bulk-selected">
          <Check aria-hidden="true" />
          {t('bulk.selected', { count })}
        </span>
      </div>
      <div className="admin-bulk-controls">
        <label className="admin-select-wrap">
          <span className="sr-only">{t('bulk.target')}</span>
          <select value={targetId} onChange={(event) => { setTargetId(event.target.value); setGroupId(''); setRefusal(null); }} disabled={move.isPending}>
            <option value="">{t('bulk.targetPlaceholder')}</option>
            {divisions.map((division) => (
              <option key={division.id} value={division.id}>
                {division.name}
              </option>
            ))}
          </select>
        </label>
        {targetId !== '' && groups.isPending && <span className="admin-bulk-hint">{t('bulk.groupsLoading')}</span>}
        {targetId !== '' && groups.isError && <span className="admin-bulk-hint admin-bulk-error">{t('bulk.groupsFailed')}</span>}
        {groupRequired && (
          <label className="admin-select-wrap">
            <span className="sr-only">{t('bulk.group')}</span>
            <select value={groupId} onChange={(event) => { setGroupId(event.target.value); setRefusal(null); }} disabled={move.isPending}>
              <option value="">{t('bulk.groupPlaceholder')}</option>
              {lockedGroups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {groupRequired && <span className="admin-bulk-hint">{t('bulk.groupNeeded')}</span>}
        <button type="button" className="admin-small-primary" disabled={disabled} onClick={submit}>
          {move.isPending ? t('bulk.submitting') : t('bulk.submit')}
          <ArrowRight aria-hidden="true" />
        </button>
      </div>
      {refusal && (
        <p className="admin-bulk-error" role="alert">
          {refusal}
        </p>
      )}
    </section>
  );
}
