import './divisions.css';
import '../admin/admin-dialog.css';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, GitMerge, Layers, RefreshCw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { PlayerPool } from '@tournaments/rules';
import { PickToggle } from '@/components/PickToggle';
import { adminKey, adminRequest } from '../admin/admin-api';
import { EmptyState } from '../admin/shared';
import { RpcError, RpcNetworkError, isNoAnswer, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { DivisionCard, type ActionKind } from './DivisionCard';
import { StageDialog } from './StageDialog';
import { WaitingForCheck } from '../detection/WaitingForCheck';
import { AgeTimeline, type TimelineEditing } from './AgeTimeline';
import { countByRange, divisionColour, eligibleByRange, nextPhaseMoves, phasesOf, phaseStats, playersOfPhase, sharePercent, sharePool } from './timeline-model';
import { OPEN_END_AGE } from './divisions-model';
import { ConfirmDialog } from './ConfirmDialog';
import { PhaseStatsBlock } from './PhaseStatsBlock';
import { createDivision, createNextPhase, deleteDivision, fetchDivisions, fetchMembership, mergeDivisions, patchDivision, renameDivision, splitDivision, updateDivisionRules, divisionsKey, membershipKey, playersKey } from './divisions-api';
import { applyRanges, edgeMove, sexPartner, planAgeMerge, planAgeSplit, planGapDivision, planSexMerge, planSexSplit, rangeName, rangeSteps, type BoundaryMode, type RangeChange, type EditStep, type NameWords } from './timeline-edit-model';
import { useStageMove } from './use-stage-move';
import {
  canDeleteDivision,
  divisionCardId,
  isDivisionClosed,
  membersByDivision,
  phaseOf,
  sortDivisionsByAge,
  splitPlayerIds,
  type AdminDivision,
  type DivisionMembers,
  type PlayerMembership,
} from './divisions-model';
import { isEmptyChange, rulesPatch, type RulesChange } from './rules-model';

type OpenAction = { kind: ActionKind; divisionId: string } | null;
type Notice = { tone: 'status' | 'error'; text: string } | null;
type ErrorKey =
  | 'screen.error.locked'
  | 'screen.error.playoffClosed'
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
    // DIV-005 item 5: the bracket was confirmed or the division completed meanwhile.
    if (error.status === 409 && error.field === 'oneGroupPlayoff') return { key: 'screen.error.playoffClosed', refresh: true, closeForm: true };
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

interface DivisionsScreenProps {
  /** The pool on screen, from the URL (`?pool=sstz`, DIV-015 item 2); undefined: the screen keeps its own choice. */
  pool?: PlayerPool;
  /** Called when the other pool's toggle is pressed; the route writes it to the URL. */
  onPoolChange?: (pool: PlayerPool) => void;
}

/**
 * The admin divisions screen: the toggle "Bežní / SSTZ" with each pool's active players (DIV-015 item 2), then the chosen
 * pool's screen. The pool's screen is keyed by the pool, so no open form, dialog or message carries over to the other.
 */
export function DivisionsScreen({ pool, onPoolChange }: DivisionsScreenProps = {}) {
  const { t } = useTranslation('divisions');
  const queryClient = useQueryClient();
  const [ownPool, setOwnPool] = useState<PlayerPool>('regular');
  const shown = pool ?? ownPool;
  // The same query as the pool's screen (one request): the numbers count the active players of each pool.
  const players = useQuery({ queryKey: membershipKey, queryFn: () => adminRequest(queryClient, fetchMembership), retry: false }).data;
  // While a change is being saved the toggle waits: the other pool's screen would lose its answer and its lock.
  const saving = useIsMutating() > 0;
  const countOf = (side: PlayerPool) => players?.filter((player) => player.status === 'active' && (player.pool ?? 'regular') === side).length;

  return (
    <div className="admin-screen-content admin-divisions">
      <div className="admin-division-pools">
        <span className="admin-muted-count" id="divisions-pool-label">
          {t('pool.label')}
        </span>
        <ul className="admin-table-picker" aria-labelledby="divisions-pool-label">
          {POOLS.map((side) => {
            const count = countOf(side);
            return (
              <li key={side} className="admin-table-pick-item">
                <PickToggle
                  wide
                  pressed={shown === side}
                  disabled={saving}
                  data-testid={`pool-toggle-${side}`}
                  onClick={() => {
                    if (side === shown) return;
                    if (onPoolChange) onPoolChange(side);
                    else setOwnPool(side);
                  }}
                >
                  {count === undefined ? t(`pool.${side}`) : t(`pool.${side}Count`, { count })}
                </PickToggle>
              </li>
            );
          })}
        </ul>
      </div>
      <PoolDivisions key={shown} pool={shown} />
    </div>
  );
}

const POOLS: readonly PlayerPool[] = ['regular', 'sstz'];

/**
 * One pool's part of the divisions screen (DIV-003 AC1, DIV-012, DIV-015): the stats block, then the phases stacked ("Fáza 1", "Fáza 2", …),
 * each with its own age timeline and division cards. Divisions are created only on a phase's timeline ("+ Nová
 * kategória"); rename, split and merge while their groups are not locked. Moving players between divisions one by one is
 * not delivered yet (no issue). Everything here reads only the players and the divisions of `pool`.
 */
function PoolDivisions({ pool }: { pool: PlayerPool }) {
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
  // A refused or lost save of the rules pop-up that keeps it open: its text is shown inside the pop-up, over the page.
  const [ruleFailure, setRuleFailure] = useState<string | null>(null);
  // Divisions made by a split, mapped to the players query's update count at the split: until that count moves
  // (a players reload has answered) such a division shows no count and no warning.
  const [settling, setSettling] = useState<ReadonlyMap<string, number>>(new Map());
  // The element that gets the focus when the open form closes (the button that opened it, or the new-division field).
  const returnFocusTo = useRef<string | null>(null);
  const splitAttempt = useRef<Attempt | null>(null);
  // DIV-012 item 3: the "Vytvoriť ďalšiu fázu" confirmation is open, with the counts it showed.
  const [pendingPhase, setPendingPhase] = useState<{ players: number; divisions: number } | null>(null);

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
    mutationFn: async (input: { id: string; change: RulesChange; overrides: unknown }) => {
      // DIV-010 AC2: the overrides are sent as one whole, so a best-of change reads the division again first and keeps
      // every key this save does not change (another admin's value included). A failed read sends nothing.
      let overrides = input.overrides;
      if (input.change.format && Object.keys(input.change.format).length > 0) {
        const fresh = await queryClient.fetchQuery({ queryKey: divisionsKey, queryFn: () => adminRequest(queryClient, fetchDivisions), staleTime: 0 });
        overrides = fresh.find((division) => division.id === input.id)?.bestOfOverrides ?? overrides;
      }
      return adminRequest(queryClient, () => updateDivisionRules(input.id, rulesPatch(input.change, overrides)));
    },
    onSuccess: () => {
      setRuleFailure(null);
      return succeeded(t('screen.rule.saved'), true);
    },
    onError: async (error) => {
      const { closeForm, ...failure } = ruleFailureOf(error);
      if (closeForm) {
        setOpen(null);
        setRuleFailure(null);
        await showFailure(failure);
        return;
      }
      // The pop-up stays open over the page, so the failure is shown inside it.
      setRuleFailure(failure.key ? t(failure.key) : translateErrorCode(failure.code ?? 'INTERNAL_ERROR'));
      if (failure.refresh) await invalidateDivisions();
    },
  });
  // Edits made on the age timeline (#1112): the requests of one edit are sent in order. A refusal or a lost answer part
  // way through reloads the list, so the screen shows what the server kept.
  const timelineMutation = useMutation({
    mutationFn: async (input: { steps: EditStep[]; done: string; returnFocus?: string; ranges?: RangeChange[] }) => {
      for (const [index, step] of input.steps.entries()) {
        try {
          await adminRequest(queryClient, () => sendStep(step));
        } catch (error) {
          // Steps already saved stay saved (there is no undo on the server): the screen says the edit is half done.
          throw index > 0 ? new PartialEdit(error) : error;
        }
      }
    },
    onSuccess: (_data, input) => {
      if (input.returnFocus) returnFocusTo.current = input.returnFocus;
      setPendingMerge(null);
      return succeeded(input.done, true);
    },
    onError: async (error) => {
      setPendingMerge(null);
      if (error instanceof PartialEdit) {
        const { key, code } = failureOf(error.cause);
        setNotice({ tone: 'error', text: `${t('timeline.edit.partial')} ${key ? t(key) : translateErrorCode(code ?? 'INTERNAL_ERROR')}` });
        await invalidateDivisions();
        void queryClient.invalidateQueries({ queryKey: playersKey });
        return;
      }
      await showFailure({ ...failureOf(error), refresh: true });
    },
  });
  const [pendingMerge, setPendingMerge] = useState<PendingMerge | null>(null);
  // #1114: linked (default) or free boundaries, shared by the timeline and the cards' age inputs; view state only.
  const [boundaryMode, setBoundaryMode] = useState<BoundaryMode>('linked');
  // The live ranges of a dragged edge (see `shownDivisions`); the ranges of a save on its way are its mutation's input.
  const [dragPreview, setDragPreview] = useState<RangeChange[] | null>(null);
  // #1115: an empty division waiting for the delete confirmation.
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const deleteMutation = useMutation({
    mutationFn: (input: { id: string; name: string }) => adminRequest(queryClient, () => deleteDivision(input.id)),
    onSuccess: (_data, input) => {
      setPendingDelete(null);
      returnFocusTo.current = LIST_ID;
      return succeeded(t('screen.quick.deleted', { name: input.name }), false);
    },
    onError: async (error) => {
      setPendingDelete(null);
      await showFailure({ ...failureOf(error), refresh: true });
    },
  });
  // DIV-012 item 3: the next phase moves players and divisions, so the divisions and the players are read again.
  const nextPhaseMutation = useMutation({
    mutationFn: () => adminRequest(queryClient, () => createNextPhase(pool)),
    onSuccess: async (reply) => {
      setPendingPhase(null);
      returnFocusTo.current = NEXT_PHASE_ID;
      await succeeded(
        t('phase.created', { phase: reply.phase, players: t('screen.playersCount', { count: reply.movedPlayerCount }), divisions: t('phase.divisionsCount', { count: reply.movedDivisionCount }) }),
        true,
      );
    },
    onError: async (error) => {
      setPendingPhase(null);
      returnFocusTo.current = NEXT_PHASE_ID;
      // A 409 on `phase`: nothing would move any more (another admin was first); the lists reload.
      if (error instanceof RpcError && error.code === 'CONFLICT' && error.field === 'phase') {
        setNotice({ tone: 'error', text: t('phase.nothing') });
        await invalidateDivisions();
        void queryClient.invalidateQueries({ queryKey: playersKey });
        return;
      }
      await showFailure({ ...failureOf(error), refresh: true });
    },
  });
  const busy =
    nextPhaseMutation.isPending ||
    renameMutation.isPending ||
    splitMutation.isPending ||
    mergeMutation.isPending ||
    ruleMutation.isPending ||
    timelineMutation.isPending ||
    deleteMutation.isPending;

  // Focus goes back once the form has closed and no request is running: to the opener, or to the list when the
  // opener has gone (a merge removes its source).
  useEffect(() => {
    if (open !== null || busy || returnFocusTo.current === null) return;
    const element = document.getElementById(returnFocusTo.current) ?? document.getElementById(LIST_ID);
    element?.focus();
    returnFocusTo.current = null;
  }, [open, busy]);

  const divisions = useMemo(() => sortDivisionsByAge(ofPool(divisionsQuery.data ?? [], pool)), [divisionsQuery.data, pool]);
  const stage = useStageMove({ divisions, notify: (notice) => setNotice(notice), fallbackFocusId: LIST_ID });
  const membersLoaded = membershipQuery.data !== undefined;
  const membersFailed = membershipQuery.isError && !membersLoaded;
  const membersStale = membershipQuery.isError && membersLoaded;
  const members = useMemo(() => membersByDivision(ofPool(membershipQuery.data ?? [], pool)), [membershipQuery.data, pool]);
  const divisionsLoaded = divisionsQuery.data !== undefined;
  const loadFailed = divisionsQuery.isError && !divisionsLoaded;
  const stale = divisionsQuery.isError && divisionsLoaded;
  // Settled once the players query has answered again after the split (its update count moved on). The count is read
  // from the cache: the screen re-renders on every update of this query, so the value is current.
  const membershipUpdates = queryClient.getQueryState(membershipKey)?.dataUpdateCount ?? 0;
  const settlingNow = (id: string) => settling.has(id) && membershipUpdates === settling.get(id);
  const anySettling = divisions.some((division) => settlingNow(division.id));
  const countKnown = (id: string) => membersLoaded && !settlingNow(id);
  // The ranges as the admin sees them: a dragged edge's preview, or the ranges being saved until the save answers, so
  // the numbers and the cards follow the edge live and do not jump back while the save runs.
  // DIV-001 item 8: only the save that carries these ranges keeps them shown, so a later merge or split never shows them.
  const savingRanges = timelineMutation.isPending ? timelineMutation.variables?.ranges ?? null : null;
  const savingDivisions = useMemo(() => (savingRanges ? applyRanges(divisions, savingRanges) : divisions), [divisions, savingRanges]);
  const shownDivisions = useMemo(() => (dragPreview ? applyRanges(divisions, dragPreview) : savingDivisions), [divisions, dragPreview, savingDivisions]);
  const membership = useMemo(() => (membershipQuery.data ? ofPool(membershipQuery.data, pool) : EMPTY_PLAYERS), [membershipQuery.data, pool]);
  // DIV-001 item 7: the player count of each division follows its phase's age ranges (the bars under the timeline), not
  // the stored placement; the rule works per phase (DIV-012 item 4), like the server's start set.
  const rangeCounts = useMemo(() => countByRange(shownDivisions, membership), [shownDivisions, membership]);
  const countOf = (id: string) => (countKnown(id) ? rangeCounts.get(id) ?? 0 : undefined);
  const rangeEligible = useMemo(() => eligibleByRange(shownDivisions, membership), [shownDivisions, membership]);
  // DIV-012 items 2 and 3: the stats block and what the next phase would move, from the saved ranges.
  const stats = useMemo(() => phaseStats(divisions, membership), [divisions, membership]);
  const moves = useMemo(() => nextPhaseMoves(divisions, membership), [divisions, membership]);
  // DIV-012 item 4: the phases, stacked; each reads only its own divisions and players.
  const phases = useMemo(() => phasesOf(divisions, membership), [divisions, membership]);
  const phaseDivisionsOf = (division: Pick<AdminDivision, 'phase'>) => divisions.filter((other) => phaseOf(other) === phaseOf(division));


  const words: NameWords = {
    men: t('timeline.names.men'),
    women: t('timeline.names.women'),
    division: t('timeline.names.division'),
    mixed: t('timeline.names.mixed'),
  };
  const runEdit = (steps: EditStep[] | null, done: string, ranges?: RangeChange[]) => {
    if (!steps || steps.length === 0) return;
    setNotice(null);
    timelineMutation.mutate({ steps, done, ranges });
  };
  /** A merge from the timeline is confirmed first: it moves every player and removes a division (no undo). */
  const askMerge = (steps: EditStep[] | null, target: AdminDivision, source: AdminDivision, triggerId?: string) => {
    if (!steps) return;
    const patch = steps.find((step): step is EditStep & { kind: 'patch' } => step.kind === 'patch');
    const change = patch?.change ?? {};
    setNotice(null);
    setPendingMerge({
      steps,
      source: source.name,
      target: target.name,
      name: change.name ?? target.name,
      range: rangeName(change.minAge ?? target.minAge, change.maxAge ?? target.maxAge),
      sexRule: change.sexRule ?? target.sexRule,
      // After the dialog the focus goes back to the opener, or to the list when the opener is gone.
      triggerId: triggerId ?? LIST_ID,
    });
  };
  // A split moves players by age or sex, so editing waits until the players are loaded and current.
  const canEditTimeline = membersLoaded && !membershipQuery.isError && !anySettling;
  /** The timeline edits of one phase (DIV-012 item 4): every plan reads only that phase's divisions and players. */
  const timelineEditFor = (phase: number, phaseDivisions: AdminDivision[], phasePlayers: PlayerMembership[]): TimelineEditing | undefined => {
    if (!canEditTimeline) return undefined;
    const inPhase = (id: string) => phaseDivisions.find((division) => division.id === id);
    const run = (steps: EditStep[] | null, done: string, ranges?: RangeChange[]) => runEdit(withPhase(steps, phase, pool), done, ranges);
    return {
      busy,
      mode: boundaryMode,
      onMode: setBoundaryMode,
      onPreview: setDragPreview,
      onRanges: (changes) => run(rangeSteps(phaseDivisions, changes), t('timeline.edit.saved.ranges'), changes),
      onGap: (gap) => {
        const step = planGapDivision(phaseDivisions, gap, words, newDivisionId());
        run([step], t('timeline.edit.saved.created', { name: step.kind === 'create' ? step.input.name : '' }));
      },
      onSplitAge: (id, axisMax) => {
        const source = inPhase(id);
        if (!source) return;
        const steps = planAgeSplit(phaseDivisions, source, phasePlayers, axisMax, newDivisionId());
        run(steps, splitDone(steps, source));
      },
      onSplitSex: (id) => {
        const source = inPhase(id);
        if (!source) return;
        const steps = planSexSplit(phaseDivisions, source, phasePlayers, words, newDivisionId());
        run(steps, splitDone(steps, source));
      },
      onMergeAge: (leftId, rightId) => {
        const left = inPhase(leftId);
        const right = inPhase(rightId);
        if (left && right) askMerge(planAgeMerge(phaseDivisions, left, right, words), left, right);
      },
      onMergeSex: (id, partnerId) => {
        const division = inPhase(id);
        const partner = inPhase(partnerId);
        if (division && partner) askMerge(planSexMerge(phaseDivisions, division, partner, words), division, partner);
      },
      onCloseGaps: (changes) => run(rangeSteps(phaseDivisions, changes), t('timeline.edit.saved.gaps')),
    };
  };

  /** The card's quick row (#1115): the same edits as on the timeline, over every age (0–120). */
  function quickAge(division: AdminDivision, side: 'left' | 'right', age: number, edit: TimelineEditing | undefined): boolean {
    const move = edgeMove(boundaryMode, phaseDivisionsOf(division), division.id, side, age, OPEN_END_AGE);
    if (!move) return false;
    if (move.locked) {
      setNotice({ tone: 'error', text: t('timeline.edit.lockedEdge') });
      return false;
    }
    if (move.changes.length === 0) {
      setNotice({ tone: 'status', text: t('screen.quick.unchanged') });
      return false;
    }
    edit?.onRanges(move.changes);
    return true;
  }

  function quickMergeSex(division: AdminDivision, triggerId: string) {
    const phaseDivisions = phaseDivisionsOf(division);
    const partner = sexPartner(phaseDivisions, division);
    if (partner) askMerge(planSexMerge(phaseDivisions, division, partner, words), division, partner, triggerId);
  }

  function quickDelete(division: AdminDivision, triggerId: string) {
    setNotice(null);
    returnFocusTo.current = triggerId;
    setPendingDelete({ id: division.id, name: division.name });
  }

  /** A dialog closed without a save: the focus goes back to its opener (or to the list when the opener is gone). */
  function focusBack() {
    const target = returnFocusTo.current;
    returnFocusTo.current = null;
    (document.getElementById(target ?? LIST_ID) ?? document.getElementById(LIST_ID))?.focus();
  }

  function splitDone(steps: EditStep[] | null, source: AdminDivision): string {
    const first = steps?.[0];
    const patch = steps?.[1];
    const newName = first?.kind === 'split' ? first.body.newName : first?.kind === 'create' ? first.input.name : '';
    const sourceName = patch?.kind === 'patch' ? patch.change.name ?? source.name : source.name;
    return t('timeline.edit.saved.split', { a: sourceName, b: newName });
  }

  function openAction(kind: ActionKind, divisionId: string, triggerId: string) {
    setNotice(null);
    setRuleFailure(null);
    returnFocusTo.current = triggerId;
    setOpen({ kind, divisionId });
  }

  return (
    <>
      {divisionsLoaded && (
        <PhaseStatsBlock
          // The counts and the button wait until the players are loaded, current and settled (a move needs real counts).
          stats={membersLoaded && !membershipQuery.isError && !anySettling ? stats : undefined}
          moves={moves}
          buttonId={NEXT_PHASE_ID}
          busy={busy}
          onNextPhase={() => {
            setNotice(null);
            returnFocusTo.current = NEXT_PHASE_ID;
            setPendingPhase(moves);
          }}
        />
      )}

      {notice && (
        <p className={notice.tone === 'error' ? 'admin-notice admin-notice-error' : 'admin-notice'} role={notice.tone === 'error' ? 'alert' : 'status'}>
          {notice.text}
        </p>
      )}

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

      {pool === 'sstz' && <WaitingForCheck />}

      {/* An empty phase still shows its timeline: its one gap is where a division is created ("+ Nová kategória"). */}
      {divisionsLoaded && (
        <div id={LIST_ID} tabIndex={-1} className="admin-division-phases">
          {phases.map((phase) => {
            const phaseSaved = savingDivisions.filter((division) => phaseOf(division) === phase);
            const phaseSavedOrder = divisions.filter((division) => phaseOf(division) === phase);
            const phaseShown = shownDivisions.filter((division) => phaseOf(division) === phase);
            const phasePlayers = playersOfPhase(phase, divisions, membership);
            // A division's share is of the players of its phase who can count in one: present, or already playing.
            const phaseActive = sharePool(divisions, phasePlayers);
            const phaseEdit = timelineEditFor(phase, phaseSavedOrder, phasePlayers);
            const headingId = `division-phase-${phase}`;
            return (
              <section key={phase} className="admin-division-phase" aria-labelledby={headingId} data-testid={`division-phase-${phase}`}>
                <h2 id={headingId} className="admin-division-phase-title">
                  {t('phase.title', { phase })}
                </h2>
                <AgeTimeline
                  divisions={phaseSaved}
                  players={membersLoaded ? phasePlayers : undefined}
                  countOf={countOf}
                  activeTotal={phaseActive}
                  edit={phaseEdit}
                  onSelect={(id) => {
                    const card = document.getElementById(divisionCardId(id));
                    card?.scrollIntoView({ block: 'nearest' });
                    card?.focus({ preventScroll: true });
                  }}
                />
                {phaseShown.length > 0 && (
                  <div className="admin-division-list">
                    {sortDivisionsByAge(phaseShown).map((division) => {
                      const others = divisions.filter((other) => other.id !== division.id);
                      const openKind = open?.divisionId === division.id ? open.kind : null;
                      return (
                        <DivisionCard
                          key={division.id}
                          division={division}
                          members={countKnown(division.id) ? members.get(division.id) ?? EMPTY_MEMBERS : undefined}
                          rangeCount={countOf(division.id)}
                          rangeEligible={countKnown(division.id) ? rangeEligible.get(division.id) ?? 0 : undefined}
                          membersFailed={membershipQuery.isError && (!membersLoaded || settlingNow(division.id))}
                          otherNames={others.map((other) => other.name)}
                          targets={others.filter((other) => !isDivisionClosed(other) && phaseOf(other) === phase)}
                          openKind={openKind}
                          busy={busy}
                          onOpen={(kind, triggerId) => openAction(kind, division.id, triggerId)}
                          onClose={() => {
                            setOpen(null);
                            setRuleFailure(null);
                          }}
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
                          stageBusy={stage.stageBusyFor(division.id)}
                          onOpenStage={(triggerId) => stage.openStage(division.id, triggerId)}
                          ruleFailure={openKind === 'rule' ? ruleFailure : null}
                          colour={divisionColour(phaseSaved.findIndex((saved) => saved.id === division.id))}
                          share={countKnown(division.id) ? sharePercent(rangeCounts.get(division.id) ?? 0, phaseActive) : undefined}
                          quick={
                            phaseEdit
                              ? {
                                  onAge: (side, age) => quickAge(division, side, age, phaseEdit),
                                  sexPartnerName: sexPartner(phaseSavedOrder, division)?.name,
                                  onMergeSex: (triggerId) => quickMergeSex(division, triggerId),
                                  canDelete: canDeleteDivision(division, countKnown(division.id) ? members.get(division.id) ?? EMPTY_MEMBERS : undefined),
                                  onDelete: (triggerId) => quickDelete(division, triggerId),
                                }
                              : undefined
                          }
                          onRule={(change) => {
                            setNotice(null);
                            setRuleFailure(null);
                            // Nothing differs from what is stored: no request, the pop-up just closes.
                            if (isEmptyChange(change)) {
                              setOpen(null);
                              setNotice({ tone: 'status', text: t('screen.rule.unchanged') });
                              return;
                            }
                            ruleMutation.mutate({ id: division.id, change, overrides: division.bestOfOverrides ?? {} });
                          }}
                        />
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {pendingMerge && (
        <ConfirmDialog
          icon={<GitMerge aria-hidden="true" />}
          title={t('timeline.edit.confirm.mergeTitle')}
          lines={[
            t('timeline.edit.confirm.mergeText', { source: pendingMerge.source, target: pendingMerge.target }),
            t('timeline.edit.confirm.mergeResult', { name: pendingMerge.name, range: pendingMerge.range, sex: t(`screen.sex.${pendingMerge.sexRule}`) }),
            t('timeline.edit.confirm.noUndo'),
          ]}
          confirmLabel={t('timeline.edit.confirm.confirm')}
          cancelLabel={t('timeline.edit.confirm.cancel')}
          closeLabel={t('timeline.edit.confirm.close')}
          busy={timelineMutation.isPending}
          onCancel={() => {
            const opener = pendingMerge.triggerId;
            setPendingMerge(null);
            (document.getElementById(opener) ?? document.getElementById(LIST_ID))?.focus();
          }}
          onConfirm={() => timelineMutation.mutate({ steps: pendingMerge.steps, done: t('timeline.edit.saved.merged', { name: pendingMerge.name }), returnFocus: pendingMerge.triggerId })}
        />
      )}

      {pendingPhase && (
        <ConfirmDialog
          icon={<Layers aria-hidden="true" />}
          title={t('phase.confirm.title', { phase: (phases[phases.length - 1] ?? 1) + 1 })}
          lines={[
            t('phase.confirm.players', { count: pendingPhase.players }),
            t('phase.confirm.divisions', { count: pendingPhase.divisions }),
            ...(pendingPhase.divisions === 0 ? [t('phase.confirm.median')] : []),
            t('phase.confirm.stay'),
          ]}
          confirmLabel={t('phase.confirm.confirm')}
          cancelLabel={t('timeline.edit.confirm.cancel')}
          closeLabel={t('timeline.edit.confirm.close')}
          busy={nextPhaseMutation.isPending}
          onCancel={() => {
            setPendingPhase(null);
            focusBack();
          }}
          onConfirm={() => nextPhaseMutation.mutate()}
        />
      )}

      {pendingDelete && (
        <ConfirmDialog
          icon={<Trash2 aria-hidden="true" />}
          title={t('screen.quick.confirmTitle')}
          lines={[t('screen.quick.confirmText', { name: pendingDelete.name }), t('screen.quick.noUndo')]}
          confirmLabel={t('screen.quick.confirm')}
          cancelLabel={t('timeline.edit.confirm.cancel')}
          closeLabel={t('timeline.edit.confirm.close')}
          busy={deleteMutation.isPending}
          onCancel={() => {
            setPendingDelete(null);
            focusBack();
          }}
          onConfirm={() => deleteMutation.mutate(pendingDelete)}
        />
      )}

      {stage.stageDialog && stage.stageDivision && (
        <StageDialog
          divisionId={stage.stageDivision.id}
          division={stage.stageDivision}
          name={stage.stageDivision.name}
          move={stage.stageDialog.move}
          failure={stage.stageDialog.failure}
          busy={stage.stageBusy}
          onCancel={stage.closeStageDialog}
          onConfirm={stage.confirmStage}
        />
      )}

      <div className="admin-info-strip">
        <CircleAlert aria-hidden="true" />
        <span>{t('screen.info')}</span>
      </div>
    </>
  );
}

const EMPTY_MEMBERS: DivisionMembers = { active: 0, eligible: 0, movable: [], everyone: 0 };
const EMPTY_PLAYERS: PlayerMembership[] = [];
const NEXT_PHASE_ID = 'next-phase-button';

/**
 * DIV-012 item 4, DIV-015 item 1: a division created on a phase's timeline (a gap, or a split that moves nobody) belongs
 * to that phase and to the pool on screen.
 */
function withPhase(steps: EditStep[] | null, phase: number, pool: PlayerPool): EditStep[] | null {
  return steps?.map((step) => (step.kind === 'create' ? { ...step, input: { ...step.input, phase, ...(pool === 'regular' ? {} : { pool }) } } : step)) ?? null;
}

/** DIV-015: the players or divisions of one pool (the normal one when an entry names none). */
function ofPool<T extends { pool?: PlayerPool }>(entries: readonly T[], pool: PlayerPool): T[] {
  return entries.filter((entry) => (entry.pool ?? 'regular') === pool);
}

/** A timeline edit that failed after some of its requests were saved (#1112). */
class PartialEdit extends Error {
  constructor(readonly cause: unknown) {
    super('partial timeline edit');
  }
}

/** A merge from the timeline waiting for the admin's confirmation, with what the dialog says about it. */
interface PendingMerge {
  steps: EditStep[];
  source: string;
  target: string;
  name: string;
  range: string;
  sexRule: AdminDivision['sexRule'];
  triggerId: string;
}

/** The id of a division a timeline edit creates (made by the client, as for a create or split on this screen). */
function newDivisionId(): string {
  return `div-${randomRequestId()}`;
}

/** Sends one request of a timeline edit (#1112). */
async function sendStep(step: EditStep): Promise<unknown> {
  switch (step.kind) {
    case 'patch':
      return patchDivision(step.id, step.change);
    case 'create':
      return createDivision(step.id, step.input);
    case 'split':
      return splitDivision(step.id, step.body);
    case 'merge':
      return mergeDivisions(step.source, step.target);
  }
}

/** Text for a failed load (the list of divisions): the same mapping as the actions. */
function failureText(error: unknown, t: (key: ErrorKey) => string): string {
  const { key, code } = failureOf(error);
  return key ? t(key) : translateErrorCode(code ?? 'INTERNAL_ERROR');
}
