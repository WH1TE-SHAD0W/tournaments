import { useTournamentId } from '@/lib/tournament-path';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight, CircleAlert, MapPin, User, UserPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import { liveKeys, useLiveDownPolling, useLiveTables } from '@/lib/live';
import { clearStoredPersonalLink, getStoredPersonalToken, useStoredPersonalLink } from '@/lib/personal-link';
import {
  calledView,
  groupView,
  isIneligible,
  orderMatches,
  resultOf,
  setScores,
  tableDisplay,
  type PlayerPageData,
  type PlayerPageMatch,
} from '@/features/player/player-model';
import { useTournament } from './useTournament';

/** The tab asks again every 30 s, like the player page (a match with no table yet is not on the live feed). */
export const PLAYER_TAB_POLL_MS = 30_000;

/**
 * The Player view tab (DSH-001 item 1, DSH-006). Composed from the prototype's parts (no v0 design for it, ADR 0015):
 * the tab-state panel when no personal link is kept on this phone, and a group card holding the called banner, the
 * group position, the next match and table and the player's matches with results, read from `GET /api/player` with
 * the stored link (REG-003 item 3). The full page opens from the same link. The token goes only into that request:
 * never into a query key, the log or the address of this tab.
 */
export function PlayerViewTab() {
  const { token } = useStoredPersonalLink();
  const [gone, setGone] = useState(false);
  const handleGone = useCallback(() => setGone(true), []);
  if (token) return <PlayerSummary key={token} token={token} onGone={handleGone} />;
  return gone ? <NoLink gone /> : <NoLink />;
}

/**
 * No personal link on this phone. DSH-006 item 3 (#1226): while the registration window is open, a clear "Registrovať sa"
 * button to the form (the prototype's orange primary button); while it is closed, the quiet "Registrácia uzavretá" text.
 */
function NoLink({ gone = false }: { gone?: boolean }) {
  const { t } = useTranslation('player');
  const { t: td } = useTranslation('dashboard');
  const tournamentId = useTournamentId();
  const info = useTournament().data;
  return (
    <section className="tab-state" aria-labelledby="player-tab-title" data-tab="player">
      <span className="coming-soon-icon" aria-hidden="true"><User /></span>
      <span className="eyebrow">{td('playerView.eyebrow')}</span>
      <h2 id="player-tab-title">{gone ? td('playerView.goneTitle') : t('needLinkTitle')}</h2>
      <p>{gone ? td('playerView.goneText') : t('needLinkText')}</p>
      {info?.registrationOpen === true && (
        <>
          <p>{td('playerView.registerText')}</p>
          <Link
            className="player-tab-register inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-3 font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
            to="/t/$tournamentId/register"
            params={{ tournamentId }}
            data-player-tab-register=""
          >
            <UserPlus aria-hidden="true" className="h-5 w-5" />
            {td('playerView.register')}
          </Link>
        </>
      )}
      {info?.registrationOpen === false && <p className="player-tab-registration-closed">{td('playerView.registrationClosed')}</p>}
    </section>
  );
}

async function fetchPlayer(token: string, signal: AbortSignal): Promise<PlayerPageData> {
  const res = await api.api.player.$get({ query: { token } }, { init: { signal } });
  return (await res.json()) as PlayerPageData;
}

function PlayerSummary({ token, onGone }: { token: string; onGone: () => void }) {
  const { t } = useTranslation('player');
  const tournamentId = useTournamentId();
  const { t: td } = useTranslation('dashboard');
  // Per mount, never the token: the entry sits under liveKeys.player(), so every live refresh asks again.
  const instance = useId();
  const queryKey = useMemo(() => [...liveKeys.player(), 'dashboard-tab', instance], [instance]);
  const page = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchPlayer(token, signal),
    refetchInterval: PLAYER_TAB_POLL_MS,
    retry: false,
  });

  const gone = page.error instanceof RpcError && page.error.status === 404 && page.error.code === 'NOT_FOUND';
  useEffect(() => {
    if (!gone) return;
    // Only this very token is forgotten, as on the player page (REG-003 item 4).
    if (getStoredPersonalToken() === token) clearStoredPersonalLink();
    onGone();
  }, [gone, token, onGone]);

  const tableIds = useMemo(
    () =>
      (page.data?.matches ?? [])
        .filter((m) => m.status === 'scheduled' || m.status === 'called' || m.status === 'in_play')
        .flatMap((m) => (m.tableId ? [m.tableId] : [])),
    [page.data],
  );
  useLiveTables(tableIds);
  useLiveDownPolling([queryKey]);

  if (page.isPending) return <p className="tab-state" role="status">{td('playerView.loading')}</p>;
  if (gone) return null;
  if (page.isError && !page.data) {
    return (
      <div className="tab-state tab-error" role="alert">
        <CircleAlert aria-hidden="true" />
        <strong>{t('unavailableTitle')}</strong>
        <span>{t('unavailableText')}</span>
        <button type="button" className="outline-action" onClick={() => void page.refetch()}>
          {t('retryBtn')}
        </button>
      </div>
    );
  }

  const data = page.data;
  const called = calledView(data);
  const calledTable = called ? tableDisplay(called.tableLabel) : null;
  const group = groupView(data);
  const next = data.nextMatch;
  const nextTable = next ? tableDisplay(next.tableLabel) : null;
  const matches = orderMatches(data.matches);

  return (
    <section className="player-tab" aria-labelledby="player-tab-name">
      {called && (
        <div className="player-tab-called" role="alert">
          <span className="eyebrow">{t('called.title')}</span>
          <strong>
            <MapPin aria-hidden="true" />
            {calledTable ? (calledTable.hasWord ? calledTable.text : t('called.table', { label: calledTable.text })) : t('called.tableNone')}
          </strong>
          <span>{called.opponent ? t('called.opponent', { name: called.opponent }) : t('called.opponentNone')}</span>
        </div>
      )}
      <article className="group-card">
        <div className="group-card-head">
          <div>
            <span className="division-tag">{data.division ? data.division.name : td('playerView.eyebrow')}</span>
            <h3 id="player-tab-name">{data.player.name}</h3>
          </div>
        </div>
        {data.player.withdrawn ? (
          <p className="player-tab-note">{t('page.withdrawn')}</p>
        ) : (
          <dl className="player-tab-facts">
            <div>
              <dt>{td('playerView.position')}</dt>
              <dd>
                {groupText(group, t)}
                {/* ADM-019 item 5: the same note as the player card, next to the group position (DSH-006 item 4), once there is a group. */}
                {isIneligible(data) && group.kind !== 'none' && group.kind !== 'hidden' && <em className="player-ineligible-note">{t('group.ineligible')}</em>}
              </dd>
            </div>
            <div>
              <dt>{td('playerView.next')}</dt>
              <dd>
                {next
                  ? `${next.opponent ? t('matches.opponent', { name: next.opponent.name }) : t('matches.opponentNone')} · ${
                      nextTable ? (nextTable.hasWord ? nextTable.text : t('matches.table', { label: nextTable.text })) : t('matches.tableNone')
                    }`
                  : data.division?.stage === 'completed'
                    ? t('next.noneFinal')
                    : t('next.none')}
              </dd>
            </div>
          </dl>
        )}
        <div className="group-fixtures">
          <span className="eyebrow">{td('playerView.matches')}</span>
          {matches.length === 0 ? (
            <p>{t('matches.none')}</p>
          ) : (
            <ul className="player-tab-matches">
              {matches.map((match) => (
                <li key={match.id} data-match-id={match.id}>
                  <span>{match.opponent ? t('matches.opponent', { name: match.opponent.name }) : t('matches.opponentNone')}</span>
                  <span className="player-tab-result">{resultText(match, t) ?? t(`status.${match.status}`)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="group-progress">
          <Link className="outline-action" to="/t/$tournamentId/player" params={{ tournamentId }} search={{ token }}>
            {td('playerView.open')}
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      </article>
    </section>
  );
}

function groupText(view: ReturnType<typeof groupView>, t: TFunction<'player'>): string {
  switch (view.kind) {
    case 'none':
      return t('group.none');
    case 'hidden':
      return t('group.hidden');
    case 'unknown':
      return t('group.unknown');
    case 'tied':
      return t('group.tied', { position: view.position });
    case 'placed':
      return t('group.position', { position: view.position });
  }
}

function resultText(match: PlayerPageMatch, t: TFunction<'player'>): string | null {
  const result = resultOf(match);
  if (!result) return null;
  switch (result.kind) {
    case 'won':
      return `${t('result.won', { setsWon: result.setsWon, setsLost: result.setsLost })} · ${t('matches.scores', { scores: setScores(match) })}`;
    case 'lost':
      return `${t('result.lost', { setsWon: result.setsWon, setsLost: result.setsLost })} · ${t('matches.scores', { scores: setScores(match) })}`;
    case 'walkover-for':
      return t('result.walkoverFor');
    case 'walkover-against':
      return t('result.walkoverAgainst');
    case 'retired-for':
      return t('result.retiredFor');
    case 'retired-against':
      return t('result.retiredAgainst');
    case 'no-winner':
      return t('result.noWinner');
  }
}
