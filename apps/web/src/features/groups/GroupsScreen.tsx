import './groups.css';
import { goesStraight } from '../divisions/stage-model';
import '../admin/admin-dialog.css';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CalendarDays, GripVertical, Pencil, Shuffle, X } from 'lucide-react';
import { isUnanswered, RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey } from '../admin/admin-api';
import { EmptyState } from '../admin/shared';
import { SmallDivisionChoice } from '../divisions/SmallDivisionChoice';
import { isSmallChoiceRefusal } from '../divisions/divisions-model';
import { StageDialog } from '../divisions/StageDialog';
import { nextStageMove } from '../divisions/stage-model';
import { useStageMove } from '../divisions/use-stage-move';
import { fetchPlayers } from '../players/players-api';
import { fetchDivisions, fetchGroups, fetchGroupSizes, fetchSchedule, movePlayer, pinGroup, pinPlayer, placePlayer, runDraw, swapPlayers } from './api';
import { GroupCard } from './GroupCard';
import { LockedMovePanel } from './LockedMovePanel';
import { MatchEditorDialog } from '../match-editor/MatchEditorDialog';
import {
  applyStaged,
  boardSignature,
  canMove,
  canSwap,
  findMember,
  hasUnevenSizes,
  keepValid,
  movablePlayers,
  type BoardGroup,
  type StagedChange,
} from './groups-model';
import { fixturesOfRound, restingNames, roundsOf, scheduleOf, type GroupSchedule } from './schedule-model';

/** Changes that save at once: placing and pinning (DIV-006 AC2). Moves and swaps are staged and saved together (DIV-007 AC3). */
type Action =
  | { kind: 'place'; divisionId: string; playerId: string; groupId?: string; groupNumber?: number }
  | { kind: 'pin-player'; divisionId: string; playerId: string; pinned: boolean }
  | { kind: 'pin-group'; divisionId: string; groupId: string; pinned: boolean };

/** What a board change answers that the screen reads: the uneven-groups code, when the server sends one (DIV-007 AC2). */
interface SaveAnswer {
  unevenWarning?: string;
}

async function unevenOf(call: Promise<unknown>): Promise<SaveAnswer> {
  const answer = (await call) as { unevenWarning?: unknown };
  return { unevenWarning: typeof answer.unevenWarning === 'string' ? answer.unevenWarning : undefined };
}

/** The placement form's choice: a player and a target, where a target is a group id or `n:<number>` before the first draw. */
const NO_PLACE = { playerId: '', target: '' };

interface Notice {
  tone: 'ok' | 'warn' | 'error';
  text: string;
  detail?: string;
}

/** The schedule panel's choice: the division it was made for, the group and the round ('all' for every round). */
interface ScheduleChoice {
  divisionId: string;
  groupId: string;
  round: number | 'all';
}

const NO_PICK = { playerId: '', targetGroupId: '' };
const NO_SWAP = { first: '', second: '' };
/** The open schedule is read again this often, so a lock made by another admin shows without a reload (DIV-008 AC1). */
const SCHEDULE_REFRESH_MS = 30_000;

/**
 * The admin groups board for one division (DIV-007 AC1, ported from the prototype's `GroupsView`).
 * Tap: a move or a swap from the controls above the cards. Drag: a player onto a card (move) or onto another
 * player (swap). Every change goes through the server, then the groups of that division are read again.
 */
export function GroupsScreen({ initialDivision }: { /** The division to open first (`?division=`, #1118). */ initialDivision?: string } = {}) {
  const { t } = useTranslation('groups');
  const { t: tDivisions } = useTranslation('divisions');
  const { t: tAdmin } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [chosenDivision, setChosenDivision] = useState<string | null>(initialDivision ?? null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [movePick, setMovePick] = useState(NO_PICK);
  const [swapPick, setSwapPick] = useState(NO_SWAP);
  const [placePick, setPlacePick] = useState(NO_PLACE);
  // Moves and swaps made on the board and not saved yet, in order (DIV-007 AC3).
  const [staged, setStaged] = useState<StagedChange[]>([]);
  const [saving, setSaving] = useState(false);
  // The board the staged changes were made on: a save that finds another board asks the admin to review first.
  const stagedBase = useRef<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  // ADM-006 (#427): the schedule's match whose result the admin is editing.
  const [editMatch, setEditMatch] = useState<string | null>(null);
  const [scheduleChoice, setScheduleChoice] = useState<ScheduleChoice | null>(null);
  const firstPlayerRef = useRef<HTMLSelectElement>(null);
  const scheduleToggle = useRef<HTMLButtonElement>(null);
  // One request at a time: a second tap while a change is being saved sends nothing.
  const inFlight = useRef(false);
  // Set when a save has settled; the focus moves once the controls are enabled again (see the effect below).
  const focusAfterSave = useRef(false);

  const divisionsQuery = useQuery({ queryKey: adminKey('divisions'), queryFn: () => fetchDivisions(queryClient) });
  const divisions = divisionsQuery.data ?? [];
  const divisionId = divisions.some((d) => d.id === chosenDivision) ? chosenDivision : (divisions[0]?.id ?? null);
  const division = divisions.find((d) => d.id === divisionId);
  // A late answer belongs to the division it was sent for; it may refresh that division but not the one on screen now.
  const shownDivision = useRef(divisionId);
  useEffect(() => {
    shownDivision.current = divisionId;
  }, [divisionId]);

  const groupsQuery = useQuery({
    queryKey: adminKey('groups', divisionId ?? ''),
    queryFn: () => fetchGroups(queryClient, divisionId ?? ''),
    enabled: divisionId !== null,
  });
  const groups: BoardGroup[] = groupsQuery.data ?? [];
  // The board as the admin sees it: the server's groups with the unsaved changes applied (DIV-007 AC3).
  const preview = applyStaged(groups, staged);
  // The players the placement form may choose: the active players of the division (DIV-006 AC2).
  const playersQuery = useQuery({
    queryKey: adminKey('divisionPlayers', divisionId ?? ''),
    queryFn: () => fetchPlayers({ divisionId: divisionId ?? '' }),
    enabled: divisionId !== null,
  });
  const placeable = (playersQuery.data ?? []).filter((p) => p.status === 'active');
  // Before the first draw there are no groups yet: the placement form offers the group numbers the draw would use.
  const sizesQuery = useQuery({
    queryKey: adminKey('groups', divisionId ?? '', 'sizes'),
    queryFn: () => fetchGroupSizes(queryClient, divisionId ?? ''),
    enabled: divisionId !== null && groupsQuery.isSuccess && groups.length === 0,
  });

  // The schedule of the division: the locked groups and their fixtures, read only while the panel is open.
  const scheduleQuery = useQuery({
    queryKey: adminKey('groups', divisionId ?? '', 'schedule'),
    queryFn: () => fetchSchedule(queryClient, divisionId ?? ''),
    enabled: scheduleOpen && divisionId !== null,
    refetchOnMount: 'always',
    refetchInterval: scheduleOpen ? SCHEDULE_REFRESH_MS : false,
    retry: false,
  });

  const refreshGroups = (forDivision: string | null = divisionId) => {
    if (forDivision !== null) void queryClient.invalidateQueries({ queryKey: adminKey('groups', forDivision) });
  };

  /** What a failed change says. A missing answer is not a failure we know about, so the board is read again. */
  const failureNotice = (error: unknown): Notice => {
    if (error instanceof RpcNetworkError) return { tone: 'error', text: t('noAnswer') };
    if (isSmallChoiceRefusal(error)) return { tone: 'error', text: tDivisions('smallChoice.refused') };
    const code = error instanceof RpcError ? error.code : 'INTERNAL_ERROR';
    if (code === 'MATCH_LOCKED') return { tone: 'error', text: t('lockedMeanwhile'), detail: t('stale') };
    if (code === 'CONFLICT') return { tone: 'error', text: t('resultUnknown') };
    if (code === 'REQUEST_IN_PROGRESS') return { tone: 'error', text: t('retryLater') };
    return { tone: 'error', text: translateErrorCode(code) };
  };

  const mutation = useMutation({
    mutationFn: (action: Action): Promise<SaveAnswer> => {
      switch (action.kind) {
        case 'place':
          return unevenOf(placePlayer(queryClient, action.divisionId, { playerId: action.playerId, groupId: action.groupId, groupNumber: action.groupNumber }));
        case 'pin-player':
          return unevenOf(pinPlayer(queryClient, action.divisionId, { playerId: action.playerId, pinned: action.pinned }));
        case 'pin-group':
          return unevenOf(pinGroup(queryClient, action.divisionId, { groupId: action.groupId, pinned: action.pinned }));
      }
    },
    onSuccess: (result, action) => {
      refreshGroups(action.divisionId);
      if (action.divisionId !== shownDivision.current) return;
      setNotice(result.unevenWarning ? { tone: 'warn', text: t('unevenWarning') } : { tone: 'ok', text: t('saved') });
      setMovePick(NO_PICK);
      setSwapPick(NO_SWAP);
      if (action.kind === 'place') setPlacePick(NO_PLACE);
    },
    onError: (error, action) => {
      refreshGroups(action.divisionId);
      if (action.divisionId !== shownDivision.current) return;
      setNotice(failureNotice(error));
    },
    onSettled: () => {
      inFlight.current = false;
      focusAfterSave.current = true;
    },
  });

  // The draw (DIV-006 AC1, RUL-006 AC1): run again as often as needed until the groups lock. Its answer replaces every
  // unpinned place, so the board is read again; a refusal (for example locked groups) keeps the board as it is.
  const drawMutation = useMutation({
    mutationFn: (forDivision: string) => runDraw(queryClient, forDivision),
    onSuccess: (result, forDivision) => {
      refreshGroups(forDivision);
      if (forDivision !== shownDivision.current) return;
      setNotice(result.unevenWarning ? { tone: 'warn', text: t('drawUneven') } : { tone: 'ok', text: t('drawDone') });
    },
    onError: (error, forDivision) => {
      refreshGroups(forDivision);
      if (forDivision !== shownDivision.current) return;
      setNotice(failureNotice(error));
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const runDrawNow = () => {
    if (inFlight.current || divisionId === null) return;
    inFlight.current = true;
    setNotice(null);
    drawMutation.mutate(divisionId);
  };

  // The lock of the division (DIV-008 AC1) is the divisions list's stage move: the same dialog, request and texts. Its
  // page text is shown only while the division it is about is the one on screen.
  const stage = useStageMove({
    divisions,
    notify: (notice, forDivision) => {
      if (forDivision === null || forDivision === shownDivision.current) setNotice(notice && { tone: notice.tone === 'status' ? 'ok' : 'error', text: notice.text });
    },
    fallbackFocusId: 'groups-top',
  });
  const busy = mutation.isPending || drawMutation.isPending || stage.stageBusy || saving;
  // The select is disabled while the save is pending, so the focus can only move after busy is false again.
  useEffect(() => {
    if (!busy && focusAfterSave.current) {
      focusAfterSave.current = false;
      firstPlayerRef.current?.focus();
    }
  }, [busy]);
  const run = (action: Action) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setNotice(null);
    mutation.mutate(action);
  };

  const chooseDivision = (value: string) => {
    setChosenDivision(value);
    setNotice(null);
    setMovePick(NO_PICK);
    setSwapPick(NO_SWAP);
    setPlacePick(NO_PLACE);
    // Unsaved changes belong to the division they were made in.
    setStaged([]);
    stagedBase.current = null;
  };

  /** Adds a move or a swap to the unsaved changes; nothing is sent until the admin saves (DIV-007 AC3). */
  const stageChange = (change: StagedChange) => {
    if (stagedBase.current === null) stagedBase.current = boardSignature(groups);
    setStaged((current) => [...current, change]);
    setNotice(null);
    setMovePick(NO_PICK);
    setSwapPick(NO_SWAP);
  };
  const stageMove = (playerId: string, targetGroupId: string) => {
    const from = findMember(preview, playerId);
    const target = preview.find((g) => g.id === targetGroupId);
    if (!from || !target || !canMove(preview, playerId, targetGroupId)) return;
    stageChange({ kind: 'move', playerId, name: from.member.name, fromName: from.group.name, targetGroupId, targetName: target.name });
  };
  const stageSwap = (player1Id: string, player2Id: string) => {
    const a = findMember(preview, player1Id);
    const b = findMember(preview, player2Id);
    if (!a || !b || !canSwap(preview, player1Id, player2Id)) return;
    stageChange({ kind: 'swap', player1Id, name1: a.member.name, player2Id, name2: b.member.name });
  };
  const discardStaged = () => {
    setStaged([]);
    stagedBase.current = null;
    setNotice(null);
  };

  /**
   * Saves the staged changes in order (DIV-007 AC1, AC3). The board is read again first: when another admin changed it,
   * nothing is sent; the board is shown as it is now and only the changes that still apply are kept for a second look.
   * A refused change (an answer) stops the save and is checked against the board again. A change that got no answer
   * (connection lost, 520 and up) is kept as uncertain: the server may already have applied it, so the preview does not
   * apply it on top of the board, and the next save sends it again with the same request id (the server answers once).
   */
  const saveStaged = async () => {
    if (inFlight.current || divisionId === null || staged.length === 0) return;
    const forDivision = divisionId;
    const queue = staged;
    inFlight.current = true;
    setSaving(true);
    setNotice(null);
    let uneven = false;
    let sending: StagedChange | null = null;
    try {
      const board = await fetchGroups(queryClient, forDivision);
      if (boardSignature(board) !== stagedBase.current) {
        queryClient.setQueryData(adminKey('groups', forDivision), board);
        stagedBase.current = boardSignature(board);
        setStaged((current) => keepValid(board, current));
        setNotice({ tone: 'error', text: t('stale') });
        return;
      }
      for (const change of queue) {
        sending = change;
        const answer =
          change.kind === 'move'
            ? await movePlayer(queryClient, { playerId: change.playerId, targetGroupId: change.targetGroupId })
            : await swapPlayers(queryClient, { player1Id: change.player1Id, player2Id: change.player2Id });
        uneven = uneven || Boolean(answer.unevenWarning);
        setStaged((current) => current.filter((c) => c !== change));
        sending = null;
      }
      stagedBase.current = null;
      if (forDivision === shownDivision.current) setNotice(uneven ? { tone: 'warn', text: t('unevenWarning') } : { tone: 'ok', text: t('saved') });
      refreshGroups(forDivision);
    } catch (error) {
      if (forDivision === shownDivision.current) setNotice(failureNotice(error));
      const uncertain = sending !== null && isUnanswered(error) ? sending : null;
      // The board as it is now. What the server did not apply is checked against it again; an uncertain change is kept.
      try {
        const board = await fetchGroups(queryClient, forDivision);
        queryClient.setQueryData(adminKey('groups', forDivision), board);
        stagedBase.current = boardSignature(board);
        setStaged((current) => {
          const marked = uncertain ? current.map((c) => (c === uncertain ? { ...c, uncertain: true } : c)) : current;
          return keepValid(board, marked);
        });
      } catch {
        refreshGroups(forDivision);
      }
    } finally {
      inFlight.current = false;
      setSaving(false);
      focusAfterSave.current = true;
    }
  };

  // Placement and pins (DIV-006 AC2): saved at once, through the same request guard as the moves.
  const placeReady = placePick.playerId !== '' && placePick.target !== '';
  // Pins and placement wait while moves or swaps are unsaved (DIV-007 AC3); the draw waits too.
  const unsaved = staged.length > 0;
  const submitPlace = () => {
    if (!placeReady || divisionId === null) return;
    const numbered = placePick.target.startsWith('n:');
    run({
      kind: 'place',
      divisionId,
      playerId: placePick.playerId,
      ...(numbered ? { groupNumber: Number(placePick.target.slice(2)) } : { groupId: placePick.target }),
    });
  };
  const togglePinPlayer = (playerId: string, pinned: boolean) => {
    if (divisionId !== null) run({ kind: 'pin-player', divisionId, playerId, pinned });
  };
  const togglePinGroup = (groupId: string, pinned: boolean) => {
    if (divisionId !== null) run({ kind: 'pin-group', divisionId, groupId, pinned });
  };

  // The move and swap controls choose on the preview, so a change made after another one is checked against it.
  const moveOptions = movablePlayers(preview);
  const unlockedGroups = preview.filter((g) => !g.locked);
  const moveReady = canMove(preview, movePick.playerId, movePick.targetGroupId);
  const swapReady = canSwap(preview, swapPick.first, swapPick.second);
  const allLocked = groups.length > 0 && unlockedGroups.length === 0;
  const canMovePlayerTo = (playerId: string, groupId: string) => canMove(preview, playerId, groupId);
  const canSwapPlayers = (playerId: string, otherPlayerId: string) => canSwap(preview, playerId, otherPlayerId);

  // The lock is offered where the stage model offers it: a division in 'started' (DIV-008 AC1).
  const lockOffered = division !== undefined && nextStageMove(division.stage)?.kind === 'lock';
  const schedule = scheduleQuery.data && divisionId !== null ? scheduleOf(scheduleQuery.data, divisionId) : undefined;
  // The panel's choice belongs to the division it was made for; another division starts from the first group, all rounds.
  const choice = scheduleChoice?.divisionId === divisionId ? scheduleChoice : null;
  const activeGroup: BoardGroup | undefined = groups.find((g) => g.id === choice?.groupId) ?? groups[0];
  const activeRound = choice && activeGroup && choice.groupId === activeGroup.id ? choice.round : 'all';
  const scheduleGroup: GroupSchedule | undefined = schedule?.find((g) => g.id === activeGroup?.id);
  const scheduleRounds = scheduleGroup ? roundsOf(scheduleGroup.fixtures) : [];
  const hasSchedule = (scheduleGroup?.fixtures.length ?? 0) > 0;
  // The board and the schedule must agree on the lock. When they do not, the groups are read again (once per change).
  const boardAndScheduleDisagree =
    scheduleQuery.isSuccess && groupsQuery.isSuccess && activeGroup !== undefined && (activeGroup.locked ? scheduleGroup === undefined : hasSchedule);
  useEffect(() => {
    if (boardAndScheduleDisagree && divisionId !== null) void queryClient.invalidateQueries({ queryKey: adminKey('groups', divisionId) });
  }, [boardAndScheduleDisagree, divisionId, queryClient]);
  const chooseGroup = (groupId: string) => {
    if (divisionId !== null) setScheduleChoice({ divisionId, groupId, round: 'all' });
  };
  const chooseRound = (round: number | 'all') => {
    if (divisionId !== null && activeGroup) setScheduleChoice({ divisionId, groupId: activeGroup.id, round });
  };

  return (
    <div className="admin-screen-content groups-screen">
      <div className="admin-group-toolbar" id="groups-top" tabIndex={-1}>
        <div>
          <span className="admin-muted-count">{t('eyebrow')}</span>
          <p>{t('intro')}</p>
        </div>
        <div className="admin-group-tools">
          <label className="groups-field">
            <span>{t('divisionLabel')}</span>
            <select
              value={divisionId ?? ''}
              onChange={(event) => chooseDivision(event.target.value)}
              disabled={divisions.length === 0 || busy}
            >
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="admin-secondary-button"
            onClick={() => {
              void queryClient.invalidateQueries({ queryKey: adminKey('divisions') });
              refreshGroups();
            }}
            disabled={divisionId === null}
          >
            {t('refresh')}
          </button>
          <button type="button" className="admin-primary-button" onClick={runDrawNow} disabled={divisionId === null || busy || unsaved || allLocked}>
            <Shuffle aria-hidden="true" />
            {t('drawButton')}
          </button>
          {lockOffered && (
            <button id="groups-stage-lock" type="button" className="admin-primary-button" disabled={busy} onClick={() => stage.openStage(divisionId ?? '', 'groups-stage-lock')}>
              {tDivisions('screen.stage.lock')}
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className={`groups-notice groups-notice-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          <strong>{notice.text}</strong>
          {notice.detail && <span>{notice.detail}</span>}
        </div>
      )}

      {divisionsQuery.isPending && <p className="groups-status" role="status">{t('loading')}</p>}
      {divisionsQuery.isError && (
        <div className="groups-error">
          <EmptyState title={t('errorTitle')} detail={t('errorDetail')} />
          <button type="button" className="admin-secondary-button" onClick={() => void divisionsQuery.refetch()}>
            {t('retry')}
          </button>
        </div>
      )}
      {divisionsQuery.isSuccess && divisions.length === 0 && (
        <EmptyState title={t('noDivisionTitle')} detail={t('noDivisionDetail')} />
      )}

      {divisionId !== null && groupsQuery.isPending && <p className="groups-status" role="status">{t('loading')}</p>}
      {divisionId !== null && groupsQuery.isError && (
        <div className="groups-error">
          <EmptyState title={t('errorTitle')} detail={t('errorDetail')} />
          <button type="button" className="admin-secondary-button" onClick={() => refreshGroups()}>
            {t('retry')}
          </button>
        </div>
      )}
      {divisionId !== null && groupsQuery.isSuccess && groups.length === 0 && (
        <EmptyState title={t('noGroupsTitle')} detail={t('noGroupsDetail')} />
      )}

      {division !== undefined && <SmallDivisionChoice division={division} />}

      {divisionId !== null && groupsQuery.isSuccess && !allLocked && (
        <section className="admin-panel groups-place-panel" aria-labelledby="groups-place-title">
          <header className="groups-place-head">
            <span className="admin-muted-count">{t('placeEyebrow')}</span>
            <h2 id="groups-place-title">{t('placeTitle')}</h2>
          </header>
          {(playersQuery.isError || (groups.length === 0 && sizesQuery.isError)) && (
            <div className="groups-error">
              <EmptyState title={t('errorTitle')} detail={t('errorDetail')} />
              <button
                type="button"
                className="admin-secondary-button"
                onClick={() => {
                  void playersQuery.refetch();
                  if (groups.length === 0) void sizesQuery.refetch();
                }}
              >
                {t('retry')}
              </button>
            </div>
          )}
          <form
            className="admin-group-mover"
            aria-label={t('placeTitle')}
            onSubmit={(event) => {
              event.preventDefault();
              submitPlace();
            }}
          >
            <label>
              <span className="sr-only">{t('placePlayerLabel')}</span>
              <select value={placePick.playerId} onChange={(event) => setPlacePick({ ...placePick, playerId: event.target.value })} disabled={busy || unsaved}>
                <option value="">{t('playerPlaceholder')}</option>
                {placeable.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="sr-only">{t('placeTargetLabel')}</span>
              <select value={placePick.target} onChange={(event) => setPlacePick({ ...placePick, target: event.target.value })} disabled={busy || unsaved}>
                <option value="">{t('targetPlaceholder')}</option>
                {groups.length > 0
                  ? unlockedGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))
                  : (sizesQuery.data?.groupSizes ?? []).map((_size, index) => (
                      <option key={index} value={`n:${index + 1}`}>
                        {t('placeGroupOption', { letter: String.fromCharCode(65 + index) })}
                      </option>
                    ))}
              </select>
            </label>
            <button type="submit" className="admin-small-primary" disabled={!placeReady || busy || unsaved}>
              {t('placeButton')}
            </button>
            {unsaved && <p className="groups-hint">{t('unsavedFirst')}</p>}
            <p className="groups-hint">{t('placeHint')}</p>
            <p className="groups-hint">{t('pinHint')}</p>
          </form>
        </section>
      )}

      {groupsQuery.isSuccess && divisionId !== null && (
        <LockedMovePanel key={divisionId} divisionId={divisionId} divisions={divisions} groups={groups} disabled={busy || unsaved} onNotice={setNotice} />
      )}

      {groups.length > 0 && divisionId !== null && (
        <>
          {allLocked && <p className="admin-info-strip">{t('allLocked')}</p>}

          {staged.length > 0 && (
            <section className="admin-panel groups-preview" aria-labelledby="groups-preview-title" data-testid="groups-preview">
              <header className="groups-place-head">
                <span className="admin-muted-count">{t('preview.eyebrow')}</span>
                <h2 id="groups-preview-title">{t('preview.title')}</h2>
              </header>
              <ol className="groups-preview-list">
                {staged.map((change, index) => (
                  <li key={index}>
                    {change.uncertain && <strong>{t('preview.uncertain')} </strong>}
                    {change.kind === 'move'
                      ? t('preview.move', { name: change.name, from: change.fromName, to: change.targetName })
                      : t('preview.swap', { first: change.name1, second: change.name2 })}
                  </li>
                ))}
              </ol>
              {hasUnevenSizes(preview) && (
                <div className="groups-notice groups-notice-warn">
                  <strong>{t('preview.uneven')}</strong>
                </div>
              )}
              <div className="groups-preview-actions">
                <button type="button" className="admin-primary-button" onClick={() => void saveStaged()} disabled={busy}>
                  {t('preview.save')}
                </button>
                <button type="button" className="admin-text-button" onClick={discardStaged} disabled={busy}>
                  {t('preview.cancel')}
                </button>
              </div>
              <p className="groups-hint">{t('preview.drawBlocked')}</p>
            </section>
          )}

          <div className="admin-group-move-toolbar">
            <form
              className="admin-group-mover"
              aria-label={t('moveHeading')}
              onSubmit={(event) => {
                event.preventDefault();
                if (moveReady) stageMove(movePick.playerId, movePick.targetGroupId);
              }}
            >
              <h3>{t('moveHeading')}</h3>
              <label>
                <span className="sr-only">{t('playerLabel')}</span>
                <select
                  ref={firstPlayerRef}
                  value={movePick.playerId}
                  onChange={(event) => setMovePick({ ...movePick, playerId: event.target.value })}
                  disabled={busy}
                >
                  <option value="">{t('playerPlaceholder')}</option>
                  {moveOptions.map((p) => (
                    <option key={p.playerId} value={p.playerId}>
                      {`${p.name} · ${p.groupName}`}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="sr-only">{t('targetLabel')}</span>
                <select
                  value={movePick.targetGroupId}
                  onChange={(event) => setMovePick({ ...movePick, targetGroupId: event.target.value })}
                  disabled={busy}
                >
                  <option value="">{t('targetPlaceholder')}</option>
                  {unlockedGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="admin-small-primary" disabled={!moveReady || busy}>
                {t('moveButton')}
              </button>
              <p className="groups-hint">{t('moveHint')}</p>
            </form>

            <form
              className="admin-group-mover"
              aria-label={t('swapHeading')}
              onSubmit={(event) => {
                event.preventDefault();
                if (swapReady) stageSwap(swapPick.first, swapPick.second);
              }}
            >
              <h3>{t('swapHeading')}</h3>
              <label>
                <span className="sr-only">{t('firstPlayerLabel')}</span>
                <select value={swapPick.first} onChange={(event) => setSwapPick({ ...swapPick, first: event.target.value })} disabled={busy}>
                  <option value="">{t('playerPlaceholder')}</option>
                  {moveOptions.map((p) => (
                    <option key={p.playerId} value={p.playerId}>
                      {`${p.name} · ${p.groupName}`}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="sr-only">{t('secondPlayerLabel')}</span>
                <select value={swapPick.second} onChange={(event) => setSwapPick({ ...swapPick, second: event.target.value })} disabled={busy}>
                  <option value="">{t('playerPlaceholder')}</option>
                  {moveOptions.map((p) => (
                    <option key={p.playerId} value={p.playerId}>
                      {`${p.name} · ${p.groupName}`}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="admin-small-primary" disabled={!swapReady || busy}>
                {t('swapButton')}
              </button>
              <p className="groups-hint">{t('swapHint')}</p>
            </form>
            <button ref={scheduleToggle} type="button" className="admin-secondary-button groups-schedule-toggle" aria-expanded={scheduleOpen} aria-controls="groups-schedule" onClick={() => setScheduleOpen((open) => !open)}>
              <CalendarDays aria-hidden="true" />
              {t('schedule.open')}
            </button>
          </div>

          <div className="admin-groups-grid">
            {preview.map((group) => (
              <GroupCard
                key={group.id}
                group={group}
                divisionName={division?.name ?? ''}
                disabled={busy}
                draggingPlayerId={dragging}
                canMovePlayerTo={canMovePlayerTo}
                canSwapPlayers={canSwapPlayers}
                onDragStartPlayer={setDragging}
                onDragEndPlayer={() => setDragging(null)}
                onMoveDrop={(playerId, groupId) => {
                  setDragging(null);
                  if (canMove(preview, playerId, groupId)) stageMove(playerId, groupId);
                }}
                onSwapDrop={(draggedId, targetId) => {
                  setDragging(null);
                  if (canSwap(preview, draggedId, targetId)) stageSwap(draggedId, targetId);
                }}
                onTogglePinPlayer={togglePinPlayer}
                onTogglePinGroup={togglePinGroup}
                pinsDisabled={unsaved}
              />
            ))}
          </div>

          <div className="admin-info-strip">
            <GripVertical aria-hidden="true" />
            <span>{t('dragHint')}</span>
          </div>

          {scheduleOpen && (
            <section id="groups-schedule" className="admin-panel admin-berger-panel groups-schedule" aria-labelledby="groups-schedule-title">
              <header className="groups-schedule-head">
                <div>
                  <span className="admin-muted-count">{t('schedule.eyebrow')}</span>
                  <h2 id="groups-schedule-title">{t('schedule.title')}</h2>
                </div>
                <button
                  type="button"
                  className="admin-icon-button"
                  aria-label={t('schedule.close')}
                  onClick={() => {
                    setScheduleOpen(false);
                    // The focus goes back to the button that opened the panel (it is still on the page).
                    scheduleToggle.current?.focus();
                  }}
                >
                  <X aria-hidden="true" />
                </button>
              </header>
              <div className="admin-berger-toolbar groups-schedule-tools">
                <label className="groups-field">
                  <span>{t('schedule.groupLabel')}</span>
                  <select value={activeGroup?.id ?? ''} onChange={(event) => chooseGroup(event.target.value)}>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </label>
                {scheduleGroup && scheduleRounds.length > 0 && (
                  <label className="groups-field">
                    <span>{t('schedule.roundLabel')}</span>
                    <select value={String(activeRound)} onChange={(event) => chooseRound(event.target.value === 'all' ? 'all' : Number(event.target.value))}>
                      <option value="all">{t('schedule.allRounds')}</option>
                      {scheduleRounds.map((round) => (
                        <option key={round} value={round}>
                          {t('schedule.round', { round })}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {scheduleQuery.isPending && <p className="groups-status" role="status">{t('schedule.loading')}</p>}
              {scheduleQuery.isError && (
                <div className="groups-error">
                  <p role="alert">{t('schedule.error')}</p>
                  <button type="button" className="admin-secondary-button" onClick={() => void scheduleQuery.refetch()}>
                    {t('retry')}
                  </button>
                </div>
              )}
              {scheduleQuery.isSuccess && activeGroup && !activeGroup.locked && !hasSchedule && <p className="groups-hint">{t('schedule.notLocked')}</p>}
              {scheduleQuery.isSuccess && activeGroup && activeGroup.locked && scheduleGroup && scheduleGroup.fixtures.length === 0 && (
                <p className="groups-hint">{t(activeGroup.members.length < 2 ? 'schedule.noMatchesFew' : 'schedule.noMatches')}</p>
              )}
              {scheduleQuery.isSuccess && activeGroup && scheduleGroup && scheduleGroup.fixtures.length > 0 && (
                <>
                  <p className="groups-hint">{t('schedule.count', { count: scheduleGroup.fixtures.length })}</p>
                  {(activeRound === 'all' ? scheduleRounds : [activeRound]).map((round) => {
                    const resting = restingNames(activeGroup.members, scheduleGroup.fixtures, round);
                    return (
                      <section key={round} className="groups-schedule-round" aria-label={t('schedule.round', { round })}>
                        <h3>{t('schedule.round', { round })}</h3>
                        <div className="admin-berger-fixtures">
                          {fixturesOfRound(scheduleGroup.fixtures, round).map((fixture) => (
                            <article key={fixture.id}>
                              <span>{t(`schedule.status.${fixture.status}`)}</span>
                              <strong>
                                {fixture.playerA?.name ?? t('schedule.noPlayer')} <i>{t('schedule.versus')}</i> {fixture.playerB?.name ?? t('schedule.noPlayer')}
                              </strong>
                              {fixture.tableLabel && <small>{fixture.tableLabel}</small>}
                              {fixture.playerA && fixture.playerB && fixture.status !== 'cancelled' && (
                                <button type="button" className="admin-secondary-button groups-edit-result" onClick={() => setEditMatch(fixture.id)}>
                                  <Pencil aria-hidden="true" />
                                  {tAdmin('matchEditor.open')}
                                </button>
                              )}
                            </article>
                          ))}
                        </div>
                        {resting.length > 0 && <p className="groups-hint">{t('schedule.resting', { count: resting.length, names: resting.join(', ') })}</p>}
                      </section>
                    );
                  })}
                </>
              )}
            </section>
          )}

        </>
      )}

      {editMatch && (
        <MatchEditorDialog
          matchId={editMatch}
          onClose={() => setEditMatch(null)}
          onSaved={(text) => {
            setEditMatch(null);
            setNotice({ tone: 'ok', text });
          }}
        />
      )}

      {/* The lock dialog is not part of the board: it also opens for a division whose groups are not read yet (DIV-008 AC1). */}
      {stage.stageDialog && stage.stageDivision && stage.stageDialog.divisionId === divisionId && (
        <StageDialog
          divisionId={stage.stageDivision.id}
          division={stage.stageDivision}
          name={stage.stageDivision.name}
          move={stage.stageDialog.move}
          failure={stage.stageDialog.failure}
          busy={stage.stageBusy}
          onCancel={stage.closeStageDialog}
          onConfirm={stage.confirmStage}
          straight={goesStraight(stage.stageDivision)}
        />
      )}
    </div>
  );
}
