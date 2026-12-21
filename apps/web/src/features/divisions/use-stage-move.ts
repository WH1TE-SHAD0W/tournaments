import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey, adminRequest } from '../admin/admin-api';
import { divisionsKey, lockDivisionStage, playersKey, startDivisionStage, type LockReply, type StartReply } from './divisions-api';
import { moveFailureOf, nextStageMove, type MoveFailureInfo, type SentMove, type Stage } from './stage-model';
import type { AdminDivision } from './divisions-model';

/** A line a stage move shows on its page: the success text or a refusal (DIV-004 AC2, DIV-008 AC1). */
export interface StageNotice {
  tone: 'status' | 'error';
  text: string;
}

/** The stage confirmation that is open: which division, the move, and the stage the admin saw when it opened. */
export interface StageDialogState {
  divisionId: string;
  move: SentMove;
  seenStage: Stage;
  /** Set once the move was sent: a lost answer may still have applied it. */
  sent: boolean;
  /** The text of a lost answer, shown in the dialog; the same move is sent again from it. */
  failure: string | null;
}

/**
 * The stage moves of the divisions list and of the groups board (DIV-004 AC1-4, DIV-008 AC1): one confirmation dialog,
 * one request (`start` or `lock`), the same refusal texts, and the same reload afterwards. `notify` receives the page
 * text with the division it is about, so a screen can drop a message for a division it no longer shows.
 */
export function useStageMove({
  divisions,
  notify,
  fallbackFocusId,
}: {
  divisions: readonly AdminDivision[];
  notify: (notice: StageNotice | null, divisionId: string | null) => void;
  /** Where the focus goes when the opener has gone (the lock button is replaced by the next stage). */
  fallbackFocusId: string;
}) {
  const { t } = useTranslation('divisions');
  const queryClient = useQueryClient();
  const [stageDialog, setStageDialog] = useState<StageDialogState | null>(null);
  /**
   * Where the focus returns once the move is over. `moved`: the server took the move, so the focus waits until the
   * divisions list shows the new stage. Until then the opener (the lock button) is still on screen and would take the
   * focus only to vanish one render later, leaving it on the body (#1338, the flaky DIV-008 focus check).
   */
  const stageReturnTo = useRef<{ triggerId: string; divisionId: string; seenStage: string; moved: boolean } | null>(null);

  /** Closes the stage dialog only when it is for this division: a late answer must not close another division's dialog. */
  const closeStageDialogFor = (divisionId: string) => setStageDialog((current) => (current?.divisionId === divisionId ? null : current));

  /** The page text of a refused stage move (DIV-004 AC2 refusals). An unknown code shows its translation or the generic text. */
  const stageFailureText = (info: MoveFailureInfo): string =>
    info.failure === 'other' ? translateErrorCode(info.code ?? 'INTERNAL_ERROR') : t(`screen.stage.error.${info.failure}`);

  const stageMutation = useMutation({
    mutationFn: (input: { divisionId: string; move: SentMove; name: string; seeds: readonly string[] }) =>
      adminRequest<StartReply | LockReply>(queryClient, () =>
        input.move === 'start' ? startDivisionStage(input.divisionId, input.seeds) : lockDivisionStage(input.divisionId),
      ),
    onSuccess: async (reply, input) => {
      if (stageReturnTo.current?.divisionId === input.divisionId) stageReturnTo.current.moved = true;
      closeStageDialogFor(input.divisionId);
      const uneven = 'unevenWarning' in reply ? reply.unevenWarning : undefined;
      const matches: number = 'matchesCount' in reply ? reply.matchesCount : 0;
      const done =
        input.move === 'start'
          ? t('screen.stage.started', { name: input.name })
          : t('screen.stage.locked', { count: matches, name: input.name });
      notify({ tone: 'status', text: uneven ? `${done} ${t('screen.stage.unevenWarning')}` : done }, input.divisionId);
      await queryClient.invalidateQueries({ queryKey: divisionsKey });
      // A failed read of the list never shows the new stage: the focus then returns now instead of on some later refresh.
      if (queryClient.getQueryState(divisionsKey)?.status === 'error' && stageReturnTo.current?.divisionId === input.divisionId) {
        stageReturnTo.current.moved = false;
      }
      // The groups (and the schedule under them) and the players are read again: a start places players, a lock creates matches.
      void queryClient.invalidateQueries({ queryKey: adminKey('groups') });
      void queryClient.invalidateQueries({ queryKey: playersKey });
    },
    onError: async (error, input) => {
      const info = moveFailureOf(input.move, error);
      if (info.keepDialog) {
        // No answer: the dialog stays with the same move, which is sent again with the same request id (rpc.ts).
        setStageDialog((current) => (current?.divisionId === input.divisionId ? { ...current, failure: t('screen.stage.error.noAnswer') } : current));
      } else {
        closeStageDialogFor(input.divisionId);
        notify({ tone: 'error', text: stageFailureText(info) }, input.divisionId);
      }
      if (info.refresh) {
        // A lost answer or another admin's lock (409 MATCH_LOCKED) may have locked the groups: the groups board and its
        // schedule are read again too, so it does not stay unlocked with move and swap active (DIV-008 AC1).
        await queryClient.invalidateQueries({ queryKey: divisionsKey });
        void queryClient.invalidateQueries({ queryKey: adminKey('groups') });
      }
    },
  });

  // Focus goes back to the stage button once the dialog has closed and the move is over (or to the fallback if it is gone).
  // The divisions are a dependency: after a move the effect runs again once the list shows the new stage.
  useEffect(() => {
    const target = stageReturnTo.current;
    if (stageDialog !== null || stageMutation.isPending || target === null) return;
    if (target.moved && divisions.find((division) => division.id === target.divisionId)?.stage === target.seenStage) return;
    const element = document.getElementById(target.triggerId) as HTMLButtonElement | null;
    (element && !element.disabled ? element : document.getElementById(fallbackFocusId))?.focus();
    stageReturnTo.current = null;
  }, [stageDialog, stageMutation.isPending, fallbackFocusId, divisions]);

  function openStage(divisionId: string, triggerId: string) {
    const division = divisions.find((item) => item.id === divisionId);
    const move = division ? nextStageMove(division.stage) : null;
    if (!division || !move || (move.kind !== 'start' && move.kind !== 'lock')) return;
    notify(null, divisionId);
    stageReturnTo.current = { triggerId, divisionId, seenStage: division.stage, moved: false };
    setStageDialog({ divisionId, move: move.kind, seenStage: division.stage, sent: false, failure: null });
  }

  /** `seeds`: the players picked in the start preview, best first (DIV-011); empty for a lock or no pick. */
  function confirmStage(seeds: readonly string[] = []) {
    if (!stageDialog) return;
    const current = divisions.find((division) => division.id === stageDialog.divisionId);
    // The stage the admin saw must still be the stage: the check below closes the dialog for a changed stage; this one
    // keeps the old move from being sent in the meantime.
    if (!current || current.stage !== stageDialog.seenStage) return;
    notify(null, stageDialog.divisionId);
    setStageDialog({ ...stageDialog, sent: true, failure: null });
    stageMutation.mutate({ divisionId: stageDialog.divisionId, move: stageDialog.move, name: current.name, seeds: stageDialog.move === 'start' ? seeds : [] });
  }

  function closeStageDialog() {
    if (!stageMutation.isPending) setStageDialog(null);
  }

  const stageDivision = stageDialog ? divisions.find((division) => division.id === stageDialog.divisionId) : undefined;
  // DIV-004: a division that changed while the dialog was open closes it, and the old move is not sent again. A move that
  // was already sent (a lost answer may have applied it) says only where the division is now, so the admin does not
  // go back to the irreversible step. Adjusted during render, not in an effect (as MergeForm).
  if (stageDialog && (stageDivision === undefined || stageDivision.stage !== stageDialog.seenStage)) {
    setStageDialog(null);
    if (!stageDivision) {
      notify({ tone: 'error', text: t('screen.stage.error.gone') }, stageDialog.divisionId);
    } else if (stageDialog.sent) {
      notify({ tone: 'status', text: t('screen.stage.alreadyMoved', { name: stageDivision.name, stage: t(`screen.stage.names.${stageDivision.stage}`) }) }, stageDialog.divisionId);
    } else {
      notify({ tone: 'error', text: t('screen.stage.changedWhileOpen', { name: stageDivision.name, stage: t(`screen.stage.names.${stageDivision.stage}`) }) }, stageDialog.divisionId);
    }
  }

  return {
    stageDialog,
    stageDivision,
    /** True while a stage move is on its way, for every division (DIV-004 AC4: only the card's own button waits). */
    stageBusy: stageMutation.isPending,
    stageBusyFor: (divisionId: string) => stageMutation.isPending && stageMutation.variables?.divisionId === divisionId,
    openStage,
    confirmStage,
    closeStageDialog,
  };
}
