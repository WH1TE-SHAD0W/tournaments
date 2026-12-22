import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Pencil } from 'lucide-react';
import { adminKey } from '../admin/admin-api';
import { fetchConsoleBracket, type ConsoleBracketMatch } from './playoffs-api';
import { MatchEditorDialog } from '../match-editor/MatchEditorDialog';
import { PlayerName } from '@/components/PlayerName';

/**
 * ADM-006 (#427): once the bracket is confirmed, its matches are listed with a button that opens the admin's match editor
 * (a result is set or changed there, with the knock-on preview). Read from the console's bracket (real names, statuses
 * and set results). No v0 design lists the bracket's matches for editing: the list is composed from the playoffs screen's
 * panel and data table (`admin-panel`, `admin-data-table`) and the admin buttons (ADR 0015).
 */
export function PlayoffMatchesPanel({ divisionId, onSaved }: { divisionId: string; onSaved: (text: string) => void }) {
  const { t } = useTranslation('playoffs');
  const { t: tAdmin } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const query = useQuery({ queryKey: adminKey('playoffs', divisionId, 'matches'), queryFn: ({ signal }) => fetchConsoleBracket(signal) });
  const division = query.data?.divisions.find((d) => d.id === divisionId);
  const rows: Array<{ label: string; match: ConsoleBracketMatch }> = division
    ? [
        ...division.rounds.flatMap((r) => r.matches.map((match) => ({ label: t('matches.round', { round: r.round }), match }))),
        ...(division.thirdPlace ? [{ label: t('matches.thirdPlace'), match: division.thirdPlace }] : []),
      ]
    : [];

  if (query.isError) return <p className="bracket-muted" role="alert">{t('matches.failed')}</p>;
  if (!division || rows.length === 0) return null;
  return (
    <section className="admin-panel bracket-matches" aria-labelledby="bracket-matches-title">
      <h2 id="bracket-matches-title">{t('matches.title')}</h2>
      <div className="admin-table-scroll">
        <table className="admin-data-table">
          <thead>
            <tr>
              <th scope="col">{t('matches.roundColumn')}</th>
              <th scope="col">{t('matches.players')}</th>
              <th scope="col">{t('matches.result')}</th>
              <th scope="col"><span className="sr-only">{tAdmin('matchEditor.open')}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, match }) => (
              <tr key={match.id}>
                <td>{label}</td>
                <td>
                  {match.playerA ? <PlayerName player={match.playerA} /> : t('matches.unknown')} {tAdmin('matchEditor.versus')}{' '}
                  {match.playerB ? <PlayerName player={match.playerB} /> : t('matches.unknown')}
                </td>
                <td>{match.setsWonA !== null && match.setsWonB !== null ? `${match.setsWonA}:${match.setsWonB}` : t(`matches.status.${match.status}`)}</td>
                <td>
                  {match.playerA && match.playerB && match.status !== 'cancelled' && (
                    <button type="button" className="admin-secondary-button" onClick={() => setEditing(match.id)}>
                      <Pencil aria-hidden="true" />
                      {tAdmin('matchEditor.open')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && (
        <MatchEditorDialog
          matchId={editing}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setEditing(null);
            void queryClient.invalidateQueries({ queryKey: adminKey('playoffs', divisionId) });
            onSaved(text);
          }}
        />
      )}
    </section>
  );
}
