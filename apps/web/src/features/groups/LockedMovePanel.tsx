import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Lock, X } from 'lucide-react';
import { isUnanswered, RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey } from '../admin/admin-api';
import { movePlayersToDivision, playersListPrefix } from '../players/players-api';
import { fetchGroups } from './api';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';
import type { BoardGroup } from './groups-model';
import { playerNameText } from '@/lib/player-name';

/** A line of the board's notice: the panel only ever says a move worked or was refused. */
export interface LockedMoveNotice {
  tone: 'ok' | 'error';
  text: string;
}

/** A division as the panel names it: the admin divisions list gives the id and the name. */
export interface PanelDivision {
  id: string;
  name: string;
  /** In `started` its groups are drawn and not locked: the move names one of them (DIV-014 item 3). */
  stage?: string;
}

/**
 * One target the picker offers (DIV-003 AC2, DIV-014 Default): a group of any started division (`g:`), or a division that
 * has not started, joined without a group (`d:`). `divisionId` is always the division the move names.
 */
interface Target {
  value: string;
  divisionId: string;
  divisionName: string;
  /** The group, or null for a division joined without a group. */
  groupId: string | null;
  /** The target's group matches exist, so the move creates the player's new ones. */
  matches: boolean;
  label: string;
}

/** The choice of the panel: a player of a locked group and the target from the picker. */
interface Pick {
  playerId: string;
  target: string;
}

const NO_PICK: Pick = { playerId: '', target: '' };

/**
 * The control for DIV-003 AC2: a player who has not played moves out of a locked group, into a locked group of any division
 * (the same one included), into a drawn group of a division whose matches have not begun (DIV-014), or into a division
 * not started. It is a separate, confirmed and immediate action, outside the staged preview (DIV-007 AC3). The server decides every refusal; the panel shows its reason and keeps the
 * choices. A lost answer keeps the dialog open, and the retry sends the same request again (the RPC client keeps the
 * request id for the same body).
 */
export function LockedMovePanel({
  divisionId,
  divisions,
  groups,
  disabled,
  onNotice,
}: {
  divisionId: string;
  divisions: readonly PanelDivision[];
  groups: readonly BoardGroup[];
  /** True while staged changes are unsaved or another change is being saved: the control waits. */
  disabled: boolean;
  onNotice: (notice: LockedMoveNotice) => void;
}) {
  const { t } = useTranslation('groups');
  const queryClient = useQueryClient();
  const [pick, setPick] = useState<Pick>(NO_PICK);
  const [confirming, setConfirming] = useState<{ playerId: string; target: Target } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // The groups of every division: the one on the board is passed in, the others are read here (shared cache keys).
  const otherGroups = useQueries({
    queries: divisions.map((d) => ({
      queryKey: adminKey('groups', d.id),
      queryFn: () => fetchGroups(queryClient, d.id),
      enabled: d.id !== divisionId,
    })),
  });
  const divisionsFailed = divisions.some((d, i) => d.id !== divisionId && otherGroups[i].isError);

  const locked = groups.filter((g) => g.locked);
  const members = locked.flatMap((g) => g.members.map((m) => ({ ...m, group: g })));
  const chosen = members.find((m) => m.playerId === pick.playerId);

  // The targets: a locked group (not the one the player is in) of each division that has one; the drawn groups of a
  // division in stage `started`; a division that has not started is offered once, to be joined without a group. A
  // division whose groups are not read yet is not offered.
  const targets: Target[] = [];
  const sections: Array<{ divisionId: string; divisionName: string; targets: Target[] }> = [];
  divisions.forEach((d, i) => {
    const list = d.id === divisionId ? groups : otherGroups[i].data;
    if (list === undefined) return;
    const lockedHere = list.filter((g) => g.locked && !(chosen !== undefined && chosen.group.id === g.id));
    const own: Target[] = list.some((g) => g.locked)
      ? lockedHere.map((g) => ({ value: `g:${g.id}`, divisionId: d.id, divisionName: d.name, groupId: g.id, matches: true, label: g.name }))
      : d.id === divisionId
        ? []
        : d.stage === 'started'
          ? list.map((g) => ({ value: `g:${g.id}`, divisionId: d.id, divisionName: d.name, groupId: g.id, matches: false, label: g.name }))
          : [{ value: `d:${d.id}`, divisionId: d.id, divisionName: d.name, groupId: null, matches: false, label: t('lockedMove.noGroup') }];
    if (own.length === 0) return;
    sections.push({ divisionId: d.id, divisionName: d.name, targets: own });
    targets.push(...own);
  });
  const picked = targets.find((o) => o.value === pick.target);
  const ready = chosen !== undefined && picked !== undefined;

  const move = useMutation({
    mutationFn: (input: { playerId: string; target: Target }) =>
      movePlayersToDivision(
        input.target.groupId === null
          ? { playerIds: [input.playerId], targetDivisionId: input.target.divisionId }
          : { playerIds: [input.playerId], targetDivisionId: input.target.divisionId, targetGroupId: input.target.groupId },
      ),
    onSuccess: (answer, input) => {
      // A move can change the groups of both divisions, so every group read is made again.
      void queryClient.invalidateQueries({ queryKey: ['admin', 'groups'] });
      // The players of both divisions change: the placement list and the players list are read again.
      void queryClient.invalidateQueries({ queryKey: adminKey('divisionPlayers') });
      void queryClient.invalidateQueries({ queryKey: playersListPrefix() });
      setConfirming(null);
      setFailure(null);
      setPick(NO_PICK);
      onNotice(answer.unevenWarning ? { tone: 'ok', text: t('unevenWarning') } : { tone: 'ok', text: t(input.target.matches ? 'lockedMove.done' : 'lockedMove.doneNoMatches') });
    },
    onError: (error) => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'groups'] });
      // A division that started meanwhile now takes the player into a group only: its stage is read again too.
      void queryClient.invalidateQueries({ queryKey: adminKey('divisions') });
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

  /** The refusal reasons the server sends for a move after the lock (DIV-003 AC2), by error code and failing field. */
  const refusalText = (error: unknown): string => {
    // No answer, or a 520 and up: the server may have applied the move, so the screen does not claim either way.
    if (error instanceof RpcNetworkError || isUnanswered(error)) return t('noAnswer');
    if (!(error instanceof RpcError)) return translateErrorCode('INTERNAL_ERROR');
    const field = error.field;
    if (error.code === 'MATCH_LOCKED' && field === 'playerId') return t('lockedMove.refused.played');
    if (error.code === 'MATCH_LOCKED' && field === 'targetGroupId') return t('lockedMove.refused.targetLocked');
    if (error.code === 'INVALID_STATE' && field === 'groupSize') return t('lockedMove.refused.groupSize');
    if (error.code === 'INVALID_STATE' && field === 'arrived') return t('lockedMove.refused.notPresent');
    if (error.code === 'INVALID_STATE' && field === 'pool') return t('lockedMove.refused.otherPool');
    if (error.code === 'VALIDATION_ERROR' && field === 'playerId') return t('lockedMove.refused.notActive');
    if (error.code === 'VALIDATION_ERROR' && field === 'targetGroupId') return t('lockedMove.refused.targetNotLocked');
    if (error.code === 'CONFLICT') return t('resultUnknown');
    return translateErrorCode(error.code);
  };

  const openConfirm = () => {
    if (!ready || !chosen || !picked) return;
    setFailure(null);
    setConfirming({ playerId: chosen.playerId, target: picked });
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

  const confirmMember = confirming ? members.find((m) => m.playerId === confirming.playerId) : undefined;

  return (
    <section className="admin-panel groups-place-panel groups-locked-move" aria-labelledby="groups-locked-move-title">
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
            onChange={(event) => setPick({ playerId: event.target.value, target: '' })}
            disabled={disabled || move.isPending}
            className="groups-touch"
          >
            <option value="">{t('lockedMove.playerPlaceholder')}</option>
            {members.map((m) => (
              <option key={m.playerId} value={m.playerId}>
                {t('lockedMove.playerOption', { name: playerNameText(m), group: m.group.name })}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">{t('lockedMove.targetLabel')}</span>
          <select
            value={pick.target}
            onChange={(event) => setPick({ ...pick, target: event.target.value })}
            disabled={disabled || move.isPending || chosen === undefined}
            className="groups-touch"
          >
            <option value="">{t('lockedMove.targetPlaceholder')}</option>
            {sections.map((s) => (
              <optgroup key={s.divisionId} label={s.divisionName}>
                {s.targets.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <button type="submit" className="admin-small-primary groups-touch" disabled={!ready || disabled || move.isPending}>
          {t('lockedMove.open')}
        </button>
        {targets.length === 0 && <p className="groups-hint">{t('lockedMove.noTargets')}</p>}
        {divisionsFailed && <p className="groups-hint">{t('lockedMove.divisionsError')}</p>}
      </form>

      {confirming && confirmMember && (
        <LockedMoveDialog
          name={playerNameText(confirmMember)}
          from={confirmMember.group.name}
          target={confirming.target}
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
 * on its way. It names the target division and group and says what the server does to the player's unplayed matches.
 * `failure` is the text of a lost answer: the dialog stays open so the same move is sent again.
 */
function LockedMoveDialog({
  name,
  from,
  target,
  failure,
  busy,
  onCancel,
  onConfirm,
}: {
  name: string;
  from: string;
  target: Target;
  failure: string | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('groups');
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancel.current?.focus();
  }, []);

  useEffect(() => {
    // Escape closes unless the move is on its way; Tab and Shift+Tab stay inside the dialog (as StageDialog does).
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busy) onCancel();
        return;
      }
      if (event.key !== 'Tab') return;
      const sheet = dialog.current;
      if (!sheet) return;
      const items = Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        sheet.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !(active instanceof Node) || !sheet.contains(active);
      if (event.shiftKey && (active === first || active === sheet || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  const toGroup = target.groupId !== null;

  return (
    <div className="admin-dialog-backdrop">
      <section ref={dialog} tabIndex={-1} className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby="locked-move-title" aria-describedby="locked-move-text">
        <header className="admin-dialog-heading">
          <Lock aria-hidden="true" />
          <h2 id="locked-move-title">{t('lockedMove.dialogTitle')}</h2>
          <button type="button" className="admin-icon-button" aria-label={t('lockedMove.close')} onClick={onCancel} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div id="locked-move-text" className="admin-dialog-text">
          {toGroup ? (
            <>
              <p>{t('lockedMove.dialogLine', { name, from, to: target.label, division: target.divisionName })}</p>
              <p>
                {target.matches
                  ? t('lockedMove.dialogDeletes', { from, to: target.label })
                  : t('lockedMove.dialogDeletesDrawn', { from, division: target.divisionName })}
              </p>
            </>
          ) : (
            <>
              <p>{t('lockedMove.dialogLineDivision', { name, from, division: target.divisionName })}</p>
              <p>{t('lockedMove.dialogDeletesDivision', { division: target.divisionName })}</p>
            </>
          )}
          {failure && <p role="alert">{failure}</p>}
        </div>
        <div className="admin-dialog-actions">
          <button ref={cancel} type="button" className="admin-secondary-button groups-touch" onClick={onCancel} disabled={busy}>
            {t('lockedMove.cancel')}
          </button>
          <button type="button" className="admin-primary-button groups-touch" onClick={onConfirm} disabled={busy}>
            {failure ? t('retry') : t('lockedMove.confirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
