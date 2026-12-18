import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Lock, X } from 'lucide-react';
import { isUnanswered, RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey } from '../admin/admin-api';
import { movePlayersToDivision } from '../players/players-api';
import type { BoardGroup } from './groups-model';

/** A line of the board's notice: the panel only ever says a move worked or was refused. */
export interface LockedMoveNotice {
  tone: 'ok' | 'error';
  text: string;
}

/** The choice of the panel: a player of a locked group and the locked group to move them to. */
interface Pick {
  playerId: string;
  targetGroupId: string;
}

const NO_PICK: Pick = { playerId: '', targetGroupId: '' };

/**
 * The control for DIV-003 AC2: a player who has not played moves out of a locked group into another locked group of the
 * same division. It is a separate, confirmed and immediate action, outside the staged preview (DIV-007 AC3). The server
 * decides every refusal; the panel shows its reason and keeps the choices. A lost answer keeps the dialog open, and the
 * retry sends the same request again (the RPC client keeps the request id for the same body).
 */
export function LockedMovePanel({
  divisionId,
  groups,
  disabled,
  onNotice,
}: {
  divisionId: string;
  groups: readonly BoardGroup[];
  /** True while staged changes are unsaved or another change is being saved: the control waits. */
  disabled: boolean;
  onNotice: (notice: LockedMoveNotice) => void;
}) {
  const { t } = useTranslation('groups');
  const queryClient = useQueryClient();
  /** The refusal reasons the server sends for a move after the lock (DIV-003 AC2), by error code and failing field. */
  const refusalText = (error: unknown): string => {
    // No answer, or a 520 and up: the server may have applied the move, so the screen does not claim either way.
    if (error instanceof RpcNetworkError || isUnanswered(error)) return t('noAnswer');
    if (!(error instanceof RpcError)) return translateErrorCode('INTERNAL_ERROR');
    const field = error.field;
    if (error.code === 'MATCH_LOCKED' && field === 'playerId')
      return t('lockedMove.refused.played');
    if (error.code === 'MATCH_LOCKED' && field === 'targetGroupId')
      return t('lockedMove.refused.targetLocked');
    if (error.code === 'INVALID_STATE' && field === 'groupSize')
      return t('lockedMove.refused.groupSize');
    if (error.code === 'VALIDATION_ERROR' && field === 'playerId')
      return t('lockedMove.refused.notActive');
    if (error.code === 'VALIDATION_ERROR' && field === 'targetGroupId')
      return t('lockedMove.refused.targetNotLocked');
    if (error.code === 'CONFLICT') return t('resultUnknown');
    if (error.code === 'REQUEST_IN_PROGRESS') return t('retryLater');
    return translateErrorCode(error.code);
  };
  const [pick, setPick] = useState<Pick>(NO_PICK);
  const [confirming, setConfirming] = useState<Pick | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const locked = groups.filter((g) => g.locked);
  const members = locked.flatMap((g) => g.members.map((m) => ({ ...m, group: g })));
  const chosen = members.find((m) => m.playerId === pick.playerId);
  // A player moves to another locked group only: the group they are in is not offered.
  const targets = locked.filter((g) => g.id !== chosen?.group.id);
  const picked = locked.find((g) => g.id === pick.targetGroupId);
  const ready = chosen !== undefined && picked !== undefined && chosen.group.id !== picked.id;

  const move = useMutation({
    mutationFn: (input: Pick) =>
      movePlayersToDivision({
        playerIds: [input.playerId],
        targetDivisionId: divisionId,
        targetGroupId: input.targetGroupId,
      }),
    onSuccess: (answer) => {
      void queryClient.invalidateQueries({ queryKey: adminKey('groups', divisionId) });
      setConfirming(null);
      setFailure(null);
      setPick(NO_PICK);
      onNotice(
        answer.unevenWarning
          ? { tone: 'ok', text: t('unevenWarning') }
          : { tone: 'ok', text: t('lockedMove.done') },
      );
    },
    onError: (error) => {
      void queryClient.invalidateQueries({ queryKey: adminKey('groups', divisionId) });
      // A lost answer keeps the dialog open: the same request is sent again from there. A refusal closes it and is shown here.
      if (isUnanswered(error)) {
        setFailure(refusalText(error));
        return;
      }
      setConfirming(null);
      setFailure(null);
      onNotice({ tone: 'error', text: refusalText(error) });
    },
  });

  const openConfirm = () => {
    if (!ready) return;
    setFailure(null);
    setConfirming({ playerId: pick.playerId, targetGroupId: pick.targetGroupId });
  };
  const confirm = () => {
    if (!confirming || move.isPending) return;
    move.mutate(confirming);
  };
  const cancelConfirm = () => {
    if (move.isPending) return;
    setConfirming(null);
    setFailure(null);
  };

  if (locked.length === 0) return null;

  const confirmMember = confirming
    ? members.find((m) => m.playerId === confirming.playerId)
    : undefined;
  const confirmTarget = confirming
    ? locked.find((g) => g.id === confirming.targetGroupId)
    : undefined;

  return (
    <section
      className="admin-panel groups-place-panel groups-locked-move"
      aria-labelledby="groups-locked-move-title"
    >
      <header className="groups-place-head">
        <span className="admin-muted-count">{t('lockedMove.eyebrow')}</span>
        <h2 id="groups-locked-move-title">{t('lockedMove.title')}</h2>
      </header>
      <form
        className="admin-group-mover"
        aria-label={t('lockedMove.title')}
        onSubmit={(event) => {
          event.preventDefault();
          openConfirm();
        }}
      >
        <p className="groups-hint">{t('lockedMove.intro')}</p>
        <label>
          <span className="sr-only">{t('lockedMove.playerLabel')}</span>
          <select
            value={pick.playerId}
            onChange={(event) => setPick({ playerId: event.target.value, targetGroupId: '' })}
            disabled={disabled || move.isPending}
            className="groups-touch"
          >
            <option value="">{t('lockedMove.playerPlaceholder')}</option>
            {members.map((m) => (
              <option key={m.playerId} value={m.playerId}>
                {t('lockedMove.playerOption', { name: m.name, group: m.group.name })}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">{t('lockedMove.targetLabel')}</span>
          <select
            value={pick.targetGroupId}
            onChange={(event) => setPick({ ...pick, targetGroupId: event.target.value })}
            disabled={disabled || move.isPending || chosen === undefined}
            className="groups-touch"
          >
            <option value="">{t('lockedMove.targetPlaceholder')}</option>
            {targets.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="admin-small-primary groups-touch"
          disabled={!ready || disabled || move.isPending}
        >
          {t('lockedMove.open')}
        </button>
        {locked.length < 2 && <p className="groups-hint">{t('lockedMove.needTwoGroups')}</p>}
      </form>

      {confirming && confirmMember && confirmTarget && (
        <LockedMoveDialog
          name={confirmMember.name}
          from={confirmMember.group.name}
          to={confirmTarget.name}
          failure={failure}
          busy={move.isPending}
          onCancel={cancelConfirm}
          onConfirm={confirm}
        />
      )}
    </section>
  );
}

/**
 * The confirmation of a locked-group move: a real dialog, the focus starts on Cancel, Escape closes it unless the move is
 * on its way. It says what the server does to the player's unplayed matches. `failure` is the text of a lost answer:
 * the dialog stays open so the same move is sent again.
 */
function LockedMoveDialog({
  name,
  from,
  to,
  failure,
  busy,
  onCancel,
  onConfirm,
}: {
  name: string;
  from: string;
  to: string;
  failure: string | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('groups');
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancel.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  return (
    <div className="admin-dialog-backdrop">
      <section
        className="admin-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="locked-move-title"
        aria-describedby="locked-move-text"
      >
        <header className="admin-dialog-heading">
          <Lock aria-hidden="true" />
          <h2 id="locked-move-title">{t('lockedMove.dialogTitle')}</h2>
          <button
            type="button"
            className="admin-icon-button"
            aria-label={t('lockedMove.close')}
            onClick={onCancel}
            disabled={busy}
          >
            <X aria-hidden="true" />
          </button>
        </header>
        <div id="locked-move-text" className="admin-dialog-text">
          <p>{t('lockedMove.dialogLine', { name, from, to })}</p>
          <p>{t('lockedMove.dialogDeletes', { from, to })}</p>
          {failure && <p role="alert">{failure}</p>}
        </div>
        <div className="admin-dialog-actions">
          <button
            ref={cancel}
            type="button"
            className="admin-secondary-button groups-touch"
            onClick={onCancel}
            disabled={busy}
          >
            {t('lockedMove.cancel')}
          </button>
          <button
            type="button"
            className="admin-primary-button groups-touch"
            onClick={onConfirm}
            disabled={busy}
          >
            {failure ? t('retry') : t('lockedMove.confirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
