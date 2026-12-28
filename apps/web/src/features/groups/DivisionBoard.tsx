import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CalendarDays, GripVertical, Pencil, X } from 'lucide-react';
import { isUnanswered, RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey } from '../admin/admin-api';
import { EmptyState } from '../admin/shared';
import type { AdminDivision } from '../divisions/divisions-model';
import { StageDialog } from '../divisions/StageDialog';
import { nextStageMove } from '../divisions/stage-model';
import { useStageMove } from '../divisions/use-stage-move';
import { MatchEditorDialog } from '../match-editor/MatchEditorDialog';
import { fetchGroups, fetchSchedule, movePlayer, swapPlayers } from './api';
import { GroupCard } from './GroupCard';
import {
  applyStaged,
  boardClubWarnings,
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
import { fixturesOfRound, restingNames, roundsOf, scheduleOf, smallTablesOf, standingsKey, standingsOf, type GroupSchedule } from './schedule-model';
import { LockedMovePanel } from './LockedMovePanel';
import { PlayerName } from '@/components/PlayerName';
import { playerNameText } from '@/lib/player-name';

interface Notice {
  tone: 'ok' | 'warn' | 'error';
  text: string;
  detail?: string;
}

/** The schedule panel's choice: the group and the round ('all' for every round). */
interface ScheduleChoice {
  groupId: string;
  round: number | 'all';
}

const NO_PICK = { playerId: '', targetGroupId: '' };
const NO_SWAP = { first: '', second: '' };
/** The open schedule is read again this often, so a lock made by another admin shows without a reload (DIV-008 AC1). */
const SCHEDULE_REFRESH_MS = 30_000;

/**
 * The groups of one division on the groups page (DIV-007 AC1, ported from the prototype's `GroupsView`), under the
 * division's name (DIV-013 item 2). Tap: a move or a swap from the controls above the cards. Drag: a player onto a card
 * (move) or onto another player (swap). Every change goes through the server, then the groups are read again. Once the
 * division plays its group matches (`group_stage`) each card shows the group's standings (DIV-013 item 4); the screen
 * keeps them live (`GroupsLive`).
 */
export function DivisionBoard({ division, divisions }: { division: AdminDivision; divisions: readonly AdminDivision[] }) {
  const { t } = useTranslation('groups');
  const { t: tDivisions } = useTranslation('divisions');
  const { t: tAdmin } = useTranslation('admin');
  const queryClient = useQueryClient();
  const divisionId = division.id;
  const [notice, setNotice] = useState<Notice | null>(null);
  const [movePick, setMovePick] = useState(NO_PICK);
  const [swapPick, setSwapPick] = useState(NO_SWAP);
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
  const topId = `groups-division-${divisionId}`;

  const groupsQuery = useQuery({
    queryKey: adminKey('groups', divisionId),
    queryFn: () => fetchGroups(queryClient, divisionId),
  });
  const groups: BoardGroup[] = groupsQuery.data ?? [];
  // The board as the admin sees it: the server's groups with the unsaved changes applied (DIV-007 AC3).
  const preview = applyStaged(groups, staged);

  // DIV-013 item 4: the standings are shown once the division plays its group matches.
  const live = division.stage === 'group_stage';
  // The locked groups with their standings and fixtures (no age, sex or contact), read while the schedule is open or the
  // standings are shown.
  const scheduleQuery = useQuery({
    queryKey: standingsKey(divisionId),
    queryFn: () => fetchSchedule(queryClient, divisionId),
    enabled: scheduleOpen || live,
    refetchOnMount: 'always',
    refetchInterval: scheduleOpen ? SCHEDULE_REFRESH_MS : false,
    retry: false,
  });

  const refreshGroups = () => void queryClient.invalidateQueries({ queryKey: adminKey('groups', divisionId) });

  /** What a failed change says. A missing answer is not a failure we know about, so the board is read again. */
  const failureNotice = (error: unknown): Notice => {
    if (error instanceof RpcNetworkError) return { tone: 'error', text: t('noAnswer') };
    const code = error instanceof RpcError ? error.code : 'INTERNAL_ERROR';
    if (code === 'MATCH_LOCKED') return { tone: 'error', text: t('lockedMeanwhile'), detail: t('stale') };
    if (code === 'CONFLICT') return { tone: 'error', text: t('resultUnknown') };
    if (code === 'REQUEST_IN_PROGRESS') return { tone: 'error', text: t('retryLater') };
    return { tone: 'error', text: translateErrorCode(code) };
  };

  // The lock of the division (DIV-008 AC1) is the divisions list's stage move: the same dialog, request and texts.
  const stage = useStageMove({
    divisions,
    notify: (next, forDivision) => {
      if (forDivision === null || forDivision === divisionId) setNotice(next && { tone: next.tone === 'status' ? 'ok' : 'error', text: next.text });
    },
    // The page's toolbar, as before #1321: it is always there, whatever divisions are on.
    fallbackFocusId: 'groups-top',
  });
  const busy = stage.stageBusy || saving;
  // The select is disabled while the save is pending, so the focus can only move after busy is false again.
  useEffect(() => {
    if (!busy && focusAfterSave.current) {
      focusAfterSave.current = false;
      firstPlayerRef.current?.focus();
    }
  }, [busy]);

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
    stageChange({ kind: 'move', playerId, name: playerNameText(from.member), fromName: from.group.name, targetGroupId, targetName: target.name });
  };
  const stageSwap = (player1Id: string, player2Id: string) => {
    const a = findMember(preview, player1Id);
    const b = findMember(preview, player2Id);
    if (!a || !b || !canSwap(preview, player1Id, player2Id)) return;
    stageChange({ kind: 'swap', player1Id, name1: playerNameText(a.member), player2Id, name2: playerNameText(b.member) });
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
    if (inFlight.current || staged.length === 0) return;
    const queue = staged;
    inFlight.current = true;
    setSaving(true);
    setNotice(null);
    let uneven = false;
    let sending: StagedChange | null = null;
    try {
      const board = await fetchGroups(queryClient, divisionId);
      if (boardSignature(board) !== stagedBase.current) {
        queryClient.setQueryData(adminKey('groups', divisionId), board);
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
      setNotice(uneven ? { tone: 'warn', text: t('unevenWarning') } : { tone: 'ok', text: t('saved') });
      refreshGroups();
    } catch (error) {
      setNotice(failureNotice(error));
      const uncertain = sending !== null && isUnanswered(error) ? sending : null;
      // The board as it is now. What the server did not apply is checked against it again; an uncertain change is kept.
      try {
        const board = await fetchGroups(queryClient, divisionId);
        queryClient.setQueryData(adminKey('groups', divisionId), board);
        stagedBase.current = boardSignature(board);
        setStaged((current) => {
          const marked = uncertain ? current.map((c) => (c === uncertain ? { ...c, uncertain: true } : c)) : current;
          return keepValid(board, marked);
        });
      } catch {
        refreshGroups();
      }
    } finally {
      inFlight.current = false;
      setSaving(false);
      focusAfterSave.current = true;
    }
  };

  const unsaved = staged.length > 0;
  // The move and swap controls choose on the preview, so a change made after another one is checked against it.
  const moveOptions = movablePlayers(preview);
  const unlockedGroups = preview.filter((g) => !g.locked);
  const moveReady = canMove(preview, movePick.playerId, movePick.targetGroupId);
  const swapReady = canSwap(preview, swapPick.first, swapPick.second);
  const allLocked = groups.length > 0 && unlockedGroups.length === 0;
  // ADM-019 item 3: after the draw and until the lock, groups of the preview with too many club players (admin only).
  const clubWarnings = boardClubWarnings(preview);
  const canMovePlayerTo = (playerId: string, groupId: string) => canMove(preview, playerId, groupId);
  const canSwapPlayers = (playerId: string, otherPlayerId: string) => canSwap(preview, playerId, otherPlayerId);

  // The lock is offered where the stage model offers it: a division in 'started' (DIV-008 AC1).
  const lockOffered = nextStageMove(division.stage)?.kind === 'lock';
  const schedule = scheduleQuery.data ? scheduleOf(scheduleQuery.data, divisionId) : undefined;
  const standings = live && scheduleQuery.data ? standingsOf(scheduleQuery.data, divisionId) : undefined;
  const smallTables = live && scheduleQuery.data ? smallTablesOf(scheduleQuery.data, divisionId) : undefined;
  const activeGroup: BoardGroup | undefined = groups.find((g) => g.id === scheduleChoice?.groupId) ?? groups[0];
  const activeRound = scheduleChoice && activeGroup && scheduleChoice.groupId === activeGroup.id ? scheduleChoice.round : 'all';
  const scheduleGroup: GroupSchedule | undefined = schedule?.find((g) => g.id === activeGroup?.id);
  const scheduleRounds = scheduleGroup ? roundsOf(scheduleGroup.fixtures) : [];
  const hasSchedule = (scheduleGroup?.fixtures.length ?? 0) > 0;
  // The board and the schedule must agree on the lock. When they do not, the groups are read again (once per change).
  const boardAndScheduleDisagree =
    scheduleQuery.isSuccess && groupsQuery.isSuccess && activeGroup !== undefined && (activeGroup.locked ? scheduleGroup === undefined : hasSchedule);
  useEffect(() => {
    if (boardAndScheduleDisagree) void queryClient.invalidateQueries({ queryKey: adminKey('groups', divisionId) });
  }, [boardAndScheduleDisagree, divisionId, queryClient]);
  const chooseGroup = (groupId: string) => setScheduleChoice({ groupId, round: 'all' });
  const chooseRound = (round: number | 'all') => {
    if (activeGroup) setScheduleChoice({ groupId: activeGroup.id, round });
  };

  const headingId = `${topId}-title`;
  return (
    <section className="groups-division" aria-labelledby={headingId} data-testid="groups-division" data-division-id={divisionId}>
      <header className="groups-division-head" id={topId}>
        <h2 id={headingId}>{division.name}</h2>
        {lockOffered && (
          <button id={`groups-stage-lock-${divisionId}`} type="button" className="admin-primary-button" disabled={busy} onClick={() => stage.openStage(divisionId, `groups-stage-lock-${divisionId}`)}>
            {tDivisions('screen.stage.lock')}
          </button>
        )}
      </header>

      {notice && (
        <div className={`groups-notice groups-notice-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          <strong>{notice.text}</strong>
          {notice.detail && <span>{notice.detail}</span>}
        </div>
      )}

      {groupsQuery.isPending && <p className="groups-status" role="status">{t('loading')}</p>}
      {groupsQuery.isError && (
        <div className="groups-error">
          <EmptyState title={t('errorTitle')} detail={t('errorDetail')} />
          <button type="button" className="admin-secondary-button" onClick={() => refreshGroups()}>
            {t('retry')}
          </button>
        </div>
      )}
      {groupsQuery.isSuccess && groups.length === 0 && <EmptyState title={t('noGroupsTitle')} detail={t('noGroupsDetail')} />}

      {groupsQuery.isSuccess && (
        <LockedMovePanel key={divisionId} divisionId={divisionId} divisions={divisions} groups={groups} disabled={busy || unsaved} onNotice={setNotice} />
      )}

      {groups.length > 0 && (
        <>
          {allLocked && <p className="admin-info-strip">{t('allLocked')}</p>}
          {live && scheduleQuery.isError && (
            <div className="groups-error">
              <p role="alert">{t('standings.error')}</p>
              <button type="button" className="admin-secondary-button" onClick={() => void scheduleQuery.refetch()}>
                {t('retry')}
              </button>
            </div>
          )}

          {staged.length > 0 && (
            <section className="admin-panel groups-preview" aria-labelledby={`${topId}-preview`} data-testid="groups-preview">
              <header className="groups-place-head">
                <span className="admin-muted-count">{t('preview.eyebrow')}</span>
                <h2 id={`${topId}-preview`}>{t('preview.title')}</h2>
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
                    <select ref={firstPlayerRef} value={movePick.playerId} onChange={(event) => setMovePick({ ...movePick, playerId: event.target.value })} disabled={busy}>
                      <option value="">{t('playerPlaceholder')}</option>
                      {moveOptions.map((p) => (
                        <option key={p.playerId} value={p.playerId}>
                          {`${playerNameText(p)} · ${p.groupName}`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="sr-only">{t('targetLabel')}</span>
                    <select value={movePick.targetGroupId} onChange={(event) => setMovePick({ ...movePick, targetGroupId: event.target.value })} disabled={busy}>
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
                          {`${playerNameText(p)} · ${p.groupName}`}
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
                          {`${playerNameText(p)} · ${p.groupName}`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="submit" className="admin-small-primary" disabled={!swapReady || busy}>
                    {t('swapButton')}
                  </button>
                  <p className="groups-hint">{t('swapHint')}</p>
                </form>
            <button
              ref={scheduleToggle}
              type="button"
              className="admin-secondary-button groups-schedule-toggle"
              aria-expanded={scheduleOpen}
              aria-controls={`${topId}-schedule`}
              onClick={() => setScheduleOpen((open) => !open)}
            >
              <CalendarDays aria-hidden="true" />
              {t('schedule.open')}
            </button>
          </div>

          {clubWarnings.length > 0 && (
            <div className="groups-notice groups-notice-warn groups-club-warning" role="status" data-testid="groups-club-warning">
              <strong>{t('clubWarning.title')}</strong>
              <ul>
                {clubWarnings.map((w) => (
                  <li key={w.groupId}>{t('clubWarning.group', { name: w.name, count: w.clubCount })}</li>
                ))}
              </ul>
              <span>{t('clubWarning.detail')}</span>
            </div>
          )}

          <div className="admin-groups-grid">
            {preview.map((group) => (
              <GroupCard
                key={group.id}
                group={group}
                divisionName={division.name}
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
                standings={standings?.get(group.id)}
                smallTables={smallTables?.get(group.id)}
              />
            ))}
          </div>

          <div className="admin-info-strip">
            <GripVertical aria-hidden="true" />
            <span>{t('dragHint')}</span>
          </div>

          {scheduleOpen && (
            <section id={`${topId}-schedule`} className="admin-panel admin-berger-panel groups-schedule" aria-labelledby={`${topId}-schedule-title`}>
              <header className="groups-schedule-head">
                <div>
                  <span className="admin-muted-count">{t('schedule.eyebrow')}</span>
                  <h2 id={`${topId}-schedule-title`}>{t('schedule.title')}</h2>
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
                                {fixture.playerA ? <PlayerName player={fixture.playerA} /> : t('schedule.noPlayer')} <i>{t('schedule.versus')}</i>{' '}
                                {fixture.playerB ? <PlayerName player={fixture.playerB} /> : t('schedule.noPlayer')}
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
        />
      )}
    </section>
  );
}
