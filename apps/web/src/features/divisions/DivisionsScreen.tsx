import './divisions.css';
import '../admin/admin-dialog.css';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Plus, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { adminKey, adminRequest } from '../admin/admin-api';
import { EmptyState } from '../admin/shared';
import { RpcError, RpcNetworkError, isNoAnswer, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { DivisionCard, type ActionKind } from './DivisionCard';
import { StageDialog } from './StageDialog';
import { SplitSuggestionCard } from './SplitSuggestionCard';
import { createDivision, fetchDivisions, fetchMembership, lockDivisionStage, mergeDivisions, renameDivision, splitDivision, startDivisionStage, updateDivisionRule, divisionsKey, membershipKey, playersKey, type LockReply, type StartReply } from './divisions-api';
import { moveFailureOf, nextStageMove, type MoveFailureInfo, type SentMove, type Stage } from './stage-model';
import {
  checkDivisionForm,
  isDivisionClosed,
  membersByDivision,
  sortDivisions,
  splitPlayerIds,
  type AdminDivision,
  type DivisionMembers,
  type FormProblem,
  type RuleChange,
} from './divisions-model';

type OpenAction = { kind: ActionKind; divisionId: string } | null;
type Notice = { tone: 'status' | 'error'; text: string } | null;
type ErrorKey =
  | 'screen.error.locked'
  | 'screen.error.stale'
  | 'screen.error.retry'
  | 'screen.error.network'
  | 'screen.error.ruleLocked'
  | 'screen.error.ageRange';
/** What a failed request shows: a text key of this screen, or the server's code when the screen has no text for it. */
interface Failure {
  key?: ErrorKey;
  code?: string;
  refresh: boolean;
}

/** Only MATCH_LOCKED means the groups are locked; a conflict or a request still in progress asks for another try. */
function failureOf(error: unknown): Failure {
  if (error instanceof RpcError) {
    if (error.code === 'MATCH_LOCKED') return { key: 'screen.error.locked', refresh: true };
    if (error.status === 404) return { code: error.code, refresh: true };
    if (error.status === 400 && error.field === 'playerIds') return { key: 'screen.error.stale', refresh: true };
    // A conflict or a request still in progress may follow an earlier attempt that did create the division, so the list reloads.
    if (error.code === 'CONFLICT' || error.code === 'REQUEST_IN_PROGRESS') return { key: 'screen.error.retry', refresh: true };
    return { code: error.code, refresh: false };
  }
  if (error instanceof RpcNetworkError) return { key: 'screen.error.network', refresh: false };
  return { key: 'screen.error.retry', refresh: false };
}

/**
 * A refused rule edit (DIV-001 AC2): the server's refusals for updateDivision. A closed division (MATCH_LOCKED) and a
 * division that is gone (NOT_FOUND) close the form; an age the server refuses keeps the typed values in the form.
 */
function ruleFailureOf(error: unknown): Failure & { closeForm: boolean } {
  // No answer (a lost connection, a timeout, a gateway error): the server may have stored the edit, so the list reloads
  // and the form follows what is stored (RuleForm). The form stays open with what was typed, and a retry keeps its request id.
  if (isNoAnswer(error)) return { ...failureOf(error), refresh: true, closeForm: false };
  if (error instanceof RpcError) {
    if (error.code === 'MATCH_LOCKED') return { key: 'screen.error.ruleLocked', refresh: true, closeForm: true };
    if (error.status === 404) return { code: error.code, refresh: true, closeForm: true };
    if (error.code === 'VALIDATION_ERROR' && (error.field === 'minAge' || error.field === 'maxAge')) {
      return { key: 'screen.error.ageRange', refresh: true, closeForm: false };
    }
  }
  return { ...failureOf(error), closeForm: false };
}

interface Attempt {
  fingerprint: string;
  id: string;
}

/**
 * The id of a create or a split is made at its first attempt and kept while the input stays the same, so a retry
 * after a lost answer is the same request and cannot make a second division. A changed input gets a new id.
 */
function attemptId(slot: { current: Attempt | null }, fingerprint: string): string {
  if (slot.current?.fingerprint !== fingerprint) slot.current = { fingerprint, id: `div-${randomRequestId()}` };
  return slot.current.id;
}

const LIST_ID = 'divisions-list';

/** The stage confirmation that is open: which division, the move, and the stage the admin saw when it opened. */
interface StageDialogState {
  divisionId: string;
  move: SentMove;
  seenStage: Stage;
  /** Set once the move was sent: a lost answer may still have applied it. */
  sent: boolean;
  /** The text of a lost answer, shown in the dialog; the same move is sent again from it. */
  failure: string | null;
}


/**
 * The admin divisions screen (DIV-003 AC1): create, rename, split and merge divisions while their groups are not
 * locked. Moving players between divisions one by one is not delivered yet (no issue); the split review is in SplitSuggestionCard.
 */
export function DivisionsScreen() {
  const { t } = useTranslation('divisions');
  const queryClient = useQueryClient();

  const divisionsQuery = useQuery({
    queryKey: divisionsKey,
    queryFn: () => adminRequest(queryClient, fetchDivisions),
    retry: false,
  });
  const membershipQuery = useQuery({
    queryKey: membershipKey,
    queryFn: () => adminRequest(queryClient, fetchMembership),
    retry: false,
  });

  const [notice, setNotice] = useState<Notice>(null);
  const [open, setOpen] = useState<OpenAction>(null);
  // Divisions made by a split, mapped to the players query's update count at the split: until that count moves
  // (a players reload has answered) such a division shows no count and no warning.
  const [settling, setSettling] = useState<ReadonlyMap<string, number>>(new Map());
  // The element that gets the focus when the open form closes (the button that opened it, or the new-division field).
  const returnFocusTo = useRef<string | null>(null);
  const createAttempt = useRef<Attempt | null>(null);
  const splitAttempt = useRef<Attempt | null>(null);

  // The stage confirmation, and the text of a lost answer shown in it. The stage move keeps its own busy state per card:
  // one division moving never blocks the others (DIV-004 AC4), so it is not part of `busy` below.
  const [stageDialog, setStageDialog] = useState<StageDialogState | null>(null);
  /** Closes the stage dialog only when it is for this division: a late answer must not close another division's dialog. */
  const closeStageDialogFor = (divisionId: string) => setStageDialog((current) => (current?.divisionId === divisionId ? null : current));
  const stageReturnTo = useRef<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newMin, setNewMin] = useState('0');
  const [newMax, setNewMax] = useState('120');
  const [newSex, setNewSex] = useState<AdminDivision['sexRule']>('any');
  const [createProblem, setCreateProblem] = useState<FormProblem | null>(null);

  // The reloads are awaited by the mutations, so `busy` (and the focus) waits until the list shows the new state.
  // The divisions key also covers the membership query (its key starts with it), so one reload refreshes both.
  const invalidateDivisions = () => queryClient.invalidateQueries({ queryKey: divisionsKey });
  const showFailure = async ({ key, code, refresh }: Failure) => {
    setNotice({ tone: 'error', text: key ? t(key) : translateErrorCode(code ?? 'INTERNAL_ERROR') });
    if (refresh) await invalidateDivisions();
  };
  const failed = (error: unknown) => showFailure(failureOf(error));
  // A save that changes a rule (or moves players) also refreshes the players and the groups, which depend on the rules.
  const succeeded = async (text: string, refreshPlayers: boolean) => {
    setNotice({ tone: 'status', text });
    setOpen(null);
    await invalidateDivisions();
    // The groups board shows the divisions' groups, so it is marked stale too (it never shows an old division).
    void queryClient.invalidateQueries({ queryKey: adminKey('groups') });
    if (refreshPlayers) void queryClient.invalidateQueries({ queryKey: playersKey });
  };

  const createMutation = useMutation({
    mutationFn: (input: { id: string; name: string; minAge: number; maxAge: number; sexRule: AdminDivision['sexRule'] }) =>
      adminRequest(queryClient, () => createDivision(input.id, input)),
    onSuccess: () => {
      createAttempt.current = null;
      setNewName('');
      setNewMin('0');
      setNewMax('120');
      setNewSex('any');
      setCreateProblem(null);
      returnFocusTo.current = 'new-division';
      return succeeded(t('screen.create.created'), false);
    },
    onError: failed,
  });
  const renameMutation = useMutation({
    mutationFn: (input: { id: string; name: string }) => adminRequest(queryClient, () => renameDivision(input.id, input.name)),
    onSuccess: () => succeeded(t('screen.rename.saved'), false),
    onError: failed,
  });
  const splitMutation = useMutation({
    // `id` is the new division's id (the attempt id), which the split creates.
    mutationFn: (input: { id: string; body: Parameters<typeof splitDivision>[1] }) => adminRequest(queryClient, () => splitDivision(input.id, input.body)),
    onSuccess: (_data, input) => {
      splitAttempt.current = null;
      const updatesBeforeReload = queryClient.getQueryState(membershipKey)?.dataUpdateCount ?? 0;
      setSettling((current) => new Map(current).set(input.id, updatesBeforeReload));
      return succeeded(t('screen.split.done'), true);
    },
    onError: failed,
  });
  const mergeMutation = useMutation({
    mutationFn: (input: { source: string; target: string }) => adminRequest(queryClient, () => mergeDivisions(input.source, input.target)),
    onSuccess: () => {
      // The source card is gone after the reload, so the focus goes to the list, not to the merge button.
      returnFocusTo.current = LIST_ID;
      return succeeded(t('screen.merge.done'), true);
    },
    onError: failed,
  });
  const ruleMutation = useMutation({
    mutationFn: (input: { id: string; change: RuleChange }) => adminRequest(queryClient, () => updateDivisionRule(input.id, input.change)),
    onSuccess: () => succeeded(t('screen.rule.saved'), true),
    onError: async (error) => {
      const { closeForm, ...failure } = ruleFailureOf(error);
      if (closeForm) setOpen(null);
      await showFailure(failure);
    },
  });
  const busy = createMutation.isPending || renameMutation.isPending || splitMutation.isPending || mergeMutation.isPending || ruleMutation.isPending;

  // One mutation for both moves (DIV-004 AC1-2). A success reloads the list, the groups and the players, since a start
  // places players and a lock creates matches. A refused or lost move is reported in the page or in the dialog.
  const stageMutation = useMutation({
    mutationFn: (input: { divisionId: string; move: SentMove; name: string }) =>
      adminRequest<StartReply | LockReply>(queryClient, () => (input.move === 'start' ? startDivisionStage(input.divisionId) : lockDivisionStage(input.divisionId))),
    onSuccess: async (reply, input) => {
      closeStageDialogFor(input.divisionId);
      const uneven = 'unevenWarning' in reply ? reply.unevenWarning : undefined;
      const matches: number = 'matchesCount' in reply ? reply.matchesCount : 0;
      const done = input.move === 'start' ? t('screen.stage.started', { name: input.name }) : t('screen.stage.locked', { count: matches, name: input.name });
      setNotice({ tone: 'status', text: uneven ? `${done} ${t('screen.stage.unevenWarning')}` : done });
      await invalidateDivisions();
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
        setNotice({ tone: 'error', text: stageFailureText(info) });
      }
      if (info.refresh) await invalidateDivisions();
    },
  });

  /** The page text of a refused stage move (DIV-004 AC2 refusals). An unknown code shows its translation or the generic text. */
  const stageFailureText = (info: MoveFailureInfo): string =>
    info.failure === 'other' ? translateErrorCode(info.code ?? 'INTERNAL_ERROR') : t(`screen.stage.error.${info.failure}`);

  // Focus goes back to the stage button once the dialog has closed and the move is over (or to the list if it is gone).
  useEffect(() => {
    if (stageDialog !== null || stageMutation.isPending || stageReturnTo.current === null) return;
    const element = document.getElementById(stageReturnTo.current) as HTMLButtonElement | null;
    (element && !element.disabled ? element : document.getElementById(LIST_ID))?.focus();
    stageReturnTo.current = null;
  }, [stageDialog, stageMutation.isPending]);

  // Focus goes back once the form has closed and no request is running: to the opener, or to the list when the
  // opener has gone (a merge removes its source).
  useEffect(() => {
    if (open !== null || busy || returnFocusTo.current === null) return;
    const element = document.getElementById(returnFocusTo.current) ?? document.getElementById(LIST_ID);
    element?.focus();
    returnFocusTo.current = null;
  }, [open, busy]);

  const divisions = useMemo(() => sortDivisions(divisionsQuery.data ?? []), [divisionsQuery.data]);
  const membersLoaded = membershipQuery.data !== undefined;
  const membersFailed = membershipQuery.isError && !membersLoaded;
  const membersStale = membershipQuery.isError && membersLoaded;
  const members = useMemo(() => membersByDivision(membershipQuery.data ?? []), [membershipQuery.data]);
  const divisionsLoaded = divisionsQuery.data !== undefined;
  const loadFailed = divisionsQuery.isError && !divisionsLoaded;
  const stale = divisionsQuery.isError && divisionsLoaded;
  // Settled once the players query has answered again after the split (its update count moved on). The count is read
  // from the cache: the screen re-renders on every update of this query, so the value is current.
  const membershipUpdates = queryClient.getQueryState(membershipKey)?.dataUpdateCount ?? 0;
  const settlingNow = (id: string) => settling.has(id) && membershipUpdates === settling.get(id);
  const anySettling = divisions.some((division) => settlingNow(division.id));
  const countKnown = (id: string) => membersLoaded && !settlingNow(id);
  const activeTotal = divisions.reduce((sum, division) => sum + (countKnown(division.id) ? members.get(division.id)?.active ?? 0 : 0), 0);


  function openStage(divisionId: string, triggerId: string) {
    const division = divisions.find((item) => item.id === divisionId);
    const move = division ? nextStageMove(division.stage) : null;
    if (!division || !move || move.kind === 'bracket') return;
    setNotice(null);
    stageReturnTo.current = triggerId;
    setStageDialog({ divisionId, move: move.kind, seenStage: division.stage, sent: false, failure: null });
  }

  function confirmStage() {
    if (!stageDialog) return;
    const current = divisions.find((division) => division.id === stageDialog.divisionId);
    // The stage the admin saw must still be the stage: the check below closes the dialog for a changed stage; this one
    // keeps the old move from being sent in the meantime.
    if (!current || current.stage !== stageDialog.seenStage) return;
    setNotice(null);
    setStageDialog({ ...stageDialog, sent: true, failure: null });
    stageMutation.mutate({ divisionId: stageDialog.divisionId, move: stageDialog.move, name: current.name });
  }

  const stageDivision = stageDialog ? divisions.find((division) => division.id === stageDialog.divisionId) : undefined;
  // DIV-004: a division that changed while the dialog was open closes it, and the old move is not sent again. A move that
  // was already sent (a lost answer may have applied it) says only where the division is now, so the admin does not
  // go back to the irreversible step. Adjusted during render, not in an effect (as MergeForm).
  if (stageDialog && (stageDivision === undefined || stageDivision.stage !== stageDialog.seenStage)) {
    setStageDialog(null);
    if (!stageDivision) {
      setNotice({ tone: 'error', text: t('screen.stage.error.gone') });
    } else if (stageDialog.sent) {
      setNotice({ tone: 'status', text: t('screen.stage.alreadyMoved', { name: stageDivision.name, stage: t(`screen.stage.names.${stageDivision.stage}`) }) });
    } else {
      setNotice({ tone: 'error', text: t('screen.stage.changedWhileOpen', { name: stageDivision.name, stage: t(`screen.stage.names.${stageDivision.stage}`) }) });
    }
  }

  function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = checkDivisionForm({ name: newName, minAge: newMin, maxAge: newMax, taken: divisions.map((division) => division.name) });
    setCreateProblem(problem);
    if (problem) return;
    setNotice(null);
    const input = { name: newName.trim(), minAge: Number(newMin), maxAge: Number(newMax), sexRule: newSex };
    createMutation.mutate({ id: attemptId(createAttempt, JSON.stringify(input)), ...input });
  }

  function openAction(kind: ActionKind, divisionId: string, triggerId: string) {
    setNotice(null);
    returnFocusTo.current = triggerId;
    setOpen({ kind, divisionId });
  }

  const createErrorShown = createProblem !== null;
  const createInvalidName = createProblem === 'nameRequired' || createProblem === 'duplicateName';
  const createInvalidAge = createProblem === 'ageInvalid' || createProblem === 'ageRange';

  return (
    <div className="admin-screen-content admin-divisions">
      <div className="admin-toolbar">
        <form className="admin-create-division" onSubmit={submitCreate} noValidate>
          <div className="admin-create-fields">
            <label className="admin-field">
              <span className="sr-only">{t('screen.create.label')}</span>
              <input
                id="new-division"
                placeholder={t('screen.create.placeholder')}
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                aria-invalid={createInvalidName ? true : undefined}
                aria-describedby={createErrorShown ? 'new-division-error' : undefined}
              />
            </label>
            <label className="admin-field">
              <span>{t('screen.create.minAge')}</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={120}
                value={newMin}
                onChange={(event) => setNewMin(event.target.value)}
                aria-invalid={createInvalidAge ? true : undefined}
                aria-describedby={createErrorShown ? 'new-division-error' : undefined}
              />
            </label>
            <label className="admin-field">
              <span>{t('screen.create.maxAge')}</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={120}
                value={newMax}
                onChange={(event) => setNewMax(event.target.value)}
                aria-invalid={createInvalidAge ? true : undefined}
                aria-describedby={createErrorShown ? 'new-division-error' : undefined}
              />
            </label>
            <label className="admin-field">
              <span>{t('screen.create.sex')}</span>
              <select value={newSex} onChange={(event) => setNewSex(event.target.value as AdminDivision['sexRule'])}>
                <option value="any">{t('screen.sex.any')}</option>
                <option value="male">{t('screen.sex.male')}</option>
                <option value="female">{t('screen.sex.female')}</option>
              </select>
            </label>
          </div>
          <button className="admin-primary-button" type="submit" disabled={createMutation.isPending}>
            <Plus aria-hidden="true" />
            {t('screen.create.submit')}
          </button>
        </form>
        {membersLoaded && divisionsLoaded && !anySettling && (
          <span className="admin-muted-count">
            {t('screen.summary', { players: t('screen.playersCount', { count: activeTotal }), divisions: t('screen.divisionsCount', { count: divisions.length }) })}
          </span>
        )}
        {createProblem && (
          <p id="new-division-error" className="admin-field-error" role="alert">
            {t(`screen.validation.${createProblem}`)}
          </p>
        )}
      </div>

      {notice && (
        <p className={notice.tone === 'error' ? 'admin-notice admin-notice-error' : 'admin-notice'} role={notice.tone === 'error' ? 'alert' : 'status'}>
          {notice.text}
        </p>
      )}

      <SplitSuggestionCard
        divisions={divisionsQuery.data}
        divisionsFailed={divisionsQuery.isError && divisionsQuery.data === undefined}
        onRetryDivisions={() => void divisionsQuery.refetch()}
      />

      {membersFailed && (
        <div className="admin-notice admin-notice-stale" role="alert">
          <span>{t('screen.members.failed')}</span>
          <button className="admin-secondary-button" type="button" onClick={() => void membershipQuery.refetch()}>
            <RefreshCw aria-hidden="true" />
            {t('screen.refresh')}
          </button>
        </div>
      )}
      {membersStale && (
        <div className="admin-notice admin-notice-stale" role="alert">
          <span>{t('screen.members.stale')}</span>
          <button className="admin-secondary-button" type="button" onClick={() => void membershipQuery.refetch()}>
            <RefreshCw aria-hidden="true" />
            {t('screen.refresh')}
          </button>
        </div>
      )}

      {divisionsQuery.isPending && (
        <p className="admin-loading" role="status" aria-busy="true">
          {t('screen.loading')}
        </p>
      )}

      {loadFailed && (
        <div className="admin-load-error">
          <EmptyState title={t('screen.loadError.title')} detail={`${t('screen.loadError.detail')} ${failureText(divisionsQuery.error, t)}`} />
          <button className="admin-secondary-button" type="button" onClick={() => void divisionsQuery.refetch()}>
            <RefreshCw aria-hidden="true" />
            {t('screen.refresh')}
          </button>
        </div>
      )}

      {stale && (
        <div className="admin-notice admin-notice-stale" role="alert">
          <span>{t('screen.stale')}</span>
          <button className="admin-secondary-button" type="button" onClick={() => void divisionsQuery.refetch()}>
            <RefreshCw aria-hidden="true" />
            {t('screen.refresh')}
          </button>
        </div>
      )}

      {divisionsLoaded && divisions.length === 0 && <EmptyState title={t('screen.empty.title')} detail={t('screen.empty.detail')} />}

      {divisionsLoaded && divisions.length > 0 && (
        <div id={LIST_ID} tabIndex={-1} className="admin-division-list">
          {divisions.map((division) => {
            const others = divisions.filter((other) => other.id !== division.id);
            const openKind = open?.divisionId === division.id ? open.kind : null;
            return (
              <DivisionCard
                key={division.id}
                division={division}
                members={countKnown(division.id) ? members.get(division.id) ?? EMPTY_MEMBERS : undefined}
                membersFailed={membershipQuery.isError && (!membersLoaded || settlingNow(division.id))}
                otherNames={others.map((other) => other.name)}
                targets={others.filter((other) => !isDivisionClosed(other))}
                openKind={openKind}
                busy={busy}
                onOpen={(kind, triggerId) => openAction(kind, division.id, triggerId)}
                onClose={() => setOpen(null)}
                onRename={(name) => {
                  setNotice(null);
                  renameMutation.mutate({ id: division.id, name });
                }}
                onSplit={(name) => {
                  setNotice(null);
                  const body = {
                    sourceDivisionId: division.id,
                    newName: name,
                    minAge: division.minAge,
                    maxAge: division.maxAge,
                    sexRule: division.sexRule,
                    playerIds: splitPlayerIds(members.get(division.id)?.movable ?? []),
                  };
                  splitMutation.mutate({ id: attemptId(splitAttempt, JSON.stringify(body)), body });
                }}
                onMerge={(targetId) => {
                  setNotice(null);
                  mergeMutation.mutate({ source: division.id, target: targetId });
                }}
                stageBusy={stageMutation.isPending && stageMutation.variables?.divisionId === division.id}
                onOpenStage={(triggerId) => openStage(division.id, triggerId)}
                onRule={(change) => {
                  setNotice(null);
                  // Nothing differs from what the admin saw: no request, the form just closes.
                  if (Object.keys(change).length === 0) {
                    setOpen(null);
                    setNotice({ tone: 'status', text: t('screen.rule.unchanged') });
                    return;
                  }
                  ruleMutation.mutate({ id: division.id, change });
                }}
              />
            );
          })}
        </div>
      )}

      {stageDialog && stageDivision && (
        <StageDialog
          name={stageDivision.name}
          move={stageDialog.move}
          failure={stageDialog.failure}
          busy={stageMutation.isPending}
          onCancel={() => {
            if (!stageMutation.isPending) setStageDialog(null);
          }}
          onConfirm={confirmStage}
        />
      )}

      <div className="admin-info-strip">
        <CircleAlert aria-hidden="true" />
        <span>{t('screen.info')}</span>
      </div>
    </div>
  );
}

const EMPTY_MEMBERS: DivisionMembers = { active: 0, movable: [], everyone: 0 };

/** Text for a failed load (the list of divisions): the same mapping as the actions. */
function failureText(error: unknown, t: (key: ErrorKey) => string): string {
  const { key, code } = failureOf(error);
  return key ? t(key) : translateErrorCode(code ?? 'INTERNAL_ERROR');
}
