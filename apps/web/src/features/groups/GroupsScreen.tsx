import './groups.css';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { GripVertical } from 'lucide-react';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey } from '../admin/admin-api';
import { EmptyState } from '../admin/shared';
import { fetchDivisions, fetchGroups, movePlayer, swapPlayers } from './api';
import { GroupCard } from './GroupCard';
import { canMove, canSwap, movablePlayers, type BoardGroup } from './groups-model';

type Action =
  | { kind: 'swap'; divisionId: string; player1Id: string; player2Id: string }
  | { kind: 'move'; divisionId: string; playerId: string; targetGroupId: string };

interface Notice {
  tone: 'ok' | 'warn' | 'error';
  text: string;
  detail?: string;
}

const NO_PICK = { playerId: '', targetGroupId: '' };
const NO_SWAP = { first: '', second: '' };

/**
 * The admin groups board for one division (DIV-007 AC1, ported from the prototype's `GroupsView`).
 * Tap: a move or a swap from the controls above the cards. Drag: a player onto a card (move) or onto another
 * player (swap). Every change goes through the server, then the groups of that division are read again.
 */
export function GroupsScreen() {
  const { t } = useTranslation('groups');
  const queryClient = useQueryClient();
  const [chosenDivision, setChosenDivision] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [movePick, setMovePick] = useState(NO_PICK);
  const [swapPick, setSwapPick] = useState(NO_SWAP);
  const [dragging, setDragging] = useState<string | null>(null);
  const firstPlayerRef = useRef<HTMLSelectElement>(null);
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

  const refreshGroups = (forDivision: string | null = divisionId) => {
    if (forDivision !== null) void queryClient.invalidateQueries({ queryKey: adminKey('groups', forDivision) });
  };

  /** What a failed change says. A missing answer is not a failure we know about, so the board is read again. */
  const failureNotice = (error: unknown): Notice => {
    if (error instanceof RpcNetworkError) return { tone: 'error', text: t('noAnswer') };
    const code = error instanceof RpcError ? error.code : 'INTERNAL_ERROR';
    if (code === 'MATCH_LOCKED') return { tone: 'error', text: t('lockedMeanwhile'), detail: t('stale') };
    if (code === 'CONFLICT') return { tone: 'error', text: t('resultUnknown') };
    if (code === 'REQUEST_IN_PROGRESS') return { tone: 'error', text: t('retryLater') };
    return { tone: 'error', text: translateErrorCode(code) };
  };

  const mutation = useMutation({
    mutationFn: (action: Action) =>
      action.kind === 'swap'
        ? swapPlayers(queryClient, { player1Id: action.player1Id, player2Id: action.player2Id })
        : movePlayer(queryClient, { playerId: action.playerId, targetGroupId: action.targetGroupId }),
    onSuccess: (result, action) => {
      refreshGroups(action.divisionId);
      if (action.divisionId !== shownDivision.current) return;
      setNotice(result.unevenWarning ? { tone: 'warn', text: t('unevenWarning') } : { tone: 'ok', text: t('saved') });
      setMovePick(NO_PICK);
      setSwapPick(NO_SWAP);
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

  const busy = mutation.isPending;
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
  };

  const moveOptions = movablePlayers(groups);
  const unlockedGroups = groups.filter((g) => !g.locked);
  const moveReady = canMove(groups, movePick.playerId, movePick.targetGroupId);
  const swapReady = canSwap(groups, swapPick.first, swapPick.second);
  const allLocked = groups.length > 0 && unlockedGroups.length === 0;
  const canMovePlayerTo = (playerId: string, groupId: string) => canMove(groups, playerId, groupId);
  const canSwapPlayers = (playerId: string, otherPlayerId: string) => canSwap(groups, playerId, otherPlayerId);

  return (
    <div className="admin-screen-content groups-screen">
      <div className="admin-group-toolbar">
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
          <button type="button" className="admin-secondary-button" onClick={() => refreshGroups()} disabled={divisionId === null}>
            {t('refresh')}
          </button>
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

      {groups.length > 0 && divisionId !== null && (
        <>
          {allLocked && <p className="admin-info-strip">{t('allLocked')}</p>}

          <div className="admin-group-move-toolbar">
            <form
              className="admin-group-mover"
              aria-label={t('moveHeading')}
              onSubmit={(event) => {
                event.preventDefault();
                if (moveReady) run({ kind: 'move', divisionId, playerId: movePick.playerId, targetGroupId: movePick.targetGroupId });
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
                if (swapReady) run({ kind: 'swap', divisionId, player1Id: swapPick.first, player2Id: swapPick.second });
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
          </div>

          <div className="admin-groups-grid">
            {groups.map((group) => (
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
                  if (canMove(groups, playerId, groupId)) run({ kind: 'move', divisionId, playerId, targetGroupId: groupId });
                }}
                onSwapDrop={(draggedId, targetId) => {
                  setDragging(null);
                  if (canSwap(groups, draggedId, targetId)) run({ kind: 'swap', divisionId, player1Id: draggedId, player2Id: targetId });
                }}
              />
            ))}
          </div>

          <div className="admin-info-strip">
            <GripVertical aria-hidden="true" />
            <span>{t('dragHint')}</span>
          </div>
        </>
      )}
    </div>
  );
}
