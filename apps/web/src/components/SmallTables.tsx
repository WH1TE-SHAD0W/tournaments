import './small-tables.css';
import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { playerNameText, type NamedPlayer } from '@/lib/player-name';

/** A small table as the standings read carries it (DSH-004 item 6): figures by player id, no names. */
export interface SmallTableData {
  rows: ReadonlyArray<{
    playerId: string;
    played: number;
    won: number;
    lost: number;
    setsFor: number;
    setsAgainst: number;
    pointsFor: number;
    pointsAgainst: number;
  }>;
  steps: ReadonlyArray<{ by: 'wins' | 'sets' | 'points'; playerIds: readonly string[] }>;
  after: ReadonlyArray<'group_matches' | 'organiser' | 'organiser_decided' | 'eligible' | 'shared'>;
}

/** A difference with its sign; the minus is the typographic one, as wide as the plus. */
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

/**
 * The small tables that decided a tie in a group (DSH-004 item 6, DIV-013 item 4), under the group's table on the public
 * Groups tab and on the console's groups page. The names, places and order come from the group's own rows, so the two
 * tables cannot disagree, and `renderTable` draws them with the group table's own columns. Under each table a line says
 * what decided. Two players an earlier table left level get one line with their match instead of a table.
 * `tables` is undefined only when an older server answers (a rollback): then nothing is shown.
 */
export function SmallTables<Row extends NamedPlayer & { playerId: string }>({
  standings,
  tables = [],
  renderTable,
}: {
  standings: readonly Row[];
  tables?: readonly SmallTableData[];
  renderTable: (rows: Row[]) => ReactNode;
}) {
  const { t } = useTranslation('groups');
  if (tables.length === 0) return null;
  return (
    <div className="small-tables" data-testid="small-tables">
      {tables.map((table) => {
        const figures = new Map(table.rows.map((row) => [row.playerId, row]));
        // In the group's order: the figures of the matches among these players replace the group's.
        const rows = standings.flatMap((row) => {
          const own = figures.get(row.playerId);
          return own ? [{ ...row, ...own }] : [];
        });
        const key = rows.map((row) => row.playerId).join();
        const after = table.after.map((outcome) => t(`smallTable.after.${outcome}`)).join(' ');
        const [first, second] = rows;
        if (rows.length === 2 && first && second) {
          return (
            <p key={key} className="small-tables-line">
              {table.after.length > 0
                ? t('smallTable.pairLevel', { first: playerNameText(first), second: playerNameText(second), after })
                : t('smallTable.pair', { first: playerNameText(first), second: playerNameText(second), won: first.setsFor, lost: first.setsAgainst })}
            </p>
          );
        }
        const steps = table.steps.map(({ by, playerIds }) => {
          const ids = new Set(playerIds);
          const players = rows
            .filter((row) => ids.has(row.playerId))
            .map((row) => {
              const value = by === 'wins' ? String(row.won) : signed(by === 'sets' ? row.setsFor - row.setsAgainst : row.pointsFor - row.pointsAgainst);
              return t('smallTable.figure', { name: playerNameText(row), value });
            });
          return t(`smallTable.by.${by}`, { players: players.join(', ') });
        });
        return (
          <Fragment key={key}>
            <h4>{t('smallTable.title')}</h4>
            {renderTable(rows)}
            <p className="small-tables-line">{table.after.length > 0 ? after : steps.join(' ')}</p>
          </Fragment>
        );
      })}
    </div>
  );
}
