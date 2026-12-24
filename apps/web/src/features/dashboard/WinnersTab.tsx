import './winners.css';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from '@tanstack/react-router';
import { CircleAlert, Trophy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { liveKeys } from '@/lib/live';
import { useTournamentId } from '@/lib/tournament-path';
import { fetchStandings, type PublicStandings } from './public-api';
import { usePublicLive } from './usePublicLive';
import { useTournament } from './useTournament';

type Division = PublicStandings['divisions'][number];

/** The steps in the order a screen reader hears them (1, 2, 3); the style sheet stands them as 2, 1, 3. */
const PLACES = [1, 2, 3] as const;

/** DSH-017 item 4: an open page shows a newly completed division within a minute at the latest. */
export const WINNERS_REFETCH_MS = 60_000;

/**
 * The Winners tab (DSH-017, DSH-001 item 1): one podium per completed division, in the divisions screen's order, from
 * the places the public standings carry (BRK-006). No v0 design (ADR 0015): composed from the prototype's
 * `.group-card`, `.division-tag`, `.tab-state` panel, Trophy icon and theme colours. While no division is completed the
 * address leads to the Tables tab.
 */
export function WinnersTab() {
  const { t } = useTranslation('dashboard');
  const tournamentId = useTournamentId();
  const tournament = useTournament();
  const standings = useQuery({
    queryKey: liveKeys.standings(),
    queryFn: ({ signal }) => fetchStandings(signal),
    refetchInterval: WINNERS_REFETCH_MS,
  });
  const { refetch } = standings;
  usePublicLive(() => void refetch({ cancelRefetch: false }));

  if (tournament.data && !tournament.data.anyCompleted) {
    return <Navigate to="/t/$tournamentId/tables" params={{ tournamentId }} replace />;
  }
  const divisions = [...(standings.data?.divisions ?? [])]
    .sort((a, b) => a.order - b.order)
    .filter((d) => d.placings.length > 0);
  if ((standings.isError && !standings.data) || (tournament.isError && !tournament.data)) {
    return (
      <div className="tab-state tab-error" role="alert">
        <CircleAlert aria-hidden="true" />
        <strong>{t('winners.error')}</strong>
        <button type="button" className="outline-action" onClick={() => void Promise.all([tournament.refetch(), standings.refetch()])}>
          {t('winners.retry')}
        </button>
      </div>
    );
  }
  if (!tournament.data || !standings.data) {
    return <p className="tab-state" role="status">{t('winners.loading')}</p>;
  }
  // A completed division may have no places: nobody in it was eligible (BRK-006 items 3 and 4).
  if (divisions.length === 0) {
    return <p className="tab-state" role="status">{t('winners.empty')}</p>;
  }
  return (
    <div className="winners-list">
      {divisions.map((division) => (
        <Podium key={division.id} division={division} />
      ))}
    </div>
  );
}

/** One division's podium (DSH-017 items 2 and 3): a step per place somebody took; players sharing a place share it. */
function Podium({ division }: { division: Division }) {
  const { t } = useTranslation('dashboard');
  const headingId = `winners-${division.id}`;
  return (
    <section className="group-card winners-card" aria-labelledby={headingId} data-division-id={division.id}>
      <h3 id={headingId} className="winners-title">
        <Trophy aria-hidden="true" />
        {division.name}
      </h3>
      <ol className="winners-podium">
        {PLACES.map((place) => {
          const players = division.placings.filter((p) => p.place === place);
          if (players.length === 0) return null;
          return (
            <li key={place} className="winners-step" data-place={place}>
              <span className="sr-only">{t('winners.place', { place })}</span>
              <span className="winners-names">
                {players.map((p) => (
                  <strong key={p.playerId}>{p.name}</strong>
                ))}
              </span>
              <span className="winners-block" aria-hidden="true">{place}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
