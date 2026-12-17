import type { RefereeMatch, RefereeMatches } from './matches-query';

/**
 * What the referee's list shows, as data (SCO-002). Pure: no React, no clock. The screen only renders it.
 *
 * - `own`: the match this device holds (lock `own`), shown above the tables and never listed twice.
 * - `startable`: a called or queued match; the referee can open it and start it.
 * - `live`: in play and held by another device, or held with no lock; read only, with the referee name.
 * - `expired`: in play, lock expired; read only too (taking it over is SCO-004, not this screen).
 */
export type RowKind = 'startable' | 'live' | 'expired';

export interface ListRow {
  match: RefereeMatch;
  kind: RowKind;
}

export interface TableSection {
  id: string;
  label: string;
  status: RefereeMatches['tables'][number]['status'];
  rows: ListRow[];
}

export interface ListModel {
  /** Every match the server sent, the own one included. */
  total: number;
  own: RefereeMatch[];
  /** Tables with at least one row to show, in the server's order. */
  tables: TableSection[];
  rest: ListRow[];
}

/** The kind of a match, or `'own'` for the match this device holds. */
export function rowKind(match: RefereeMatch): RowKind | 'own' {
  if (match.status !== 'in_play') return 'startable';
  if (match.lock === 'own') return 'own';
  if (match.lock === 'expired') return 'expired';
  return 'live';
}

export function buildListModel(data: RefereeMatches | undefined): ListModel {
  if (!data) return { total: 0, own: [], tables: [], rest: [] };
  const own: RefereeMatch[] = [];
  const place = (match: RefereeMatch): ListRow | null => {
    const kind = rowKind(match);
    if (kind === 'own') {
      own.push(match);
      return null;
    }
    return { match, kind };
  };
  const present = (row: ListRow | null): row is ListRow => row !== null;
  const tables = data.tables
    .map((tb) => ({ id: tb.id, label: tb.label, status: tb.status, rows: tb.matches.map(place).filter(present) }))
    .filter((tb) => tb.rows.length > 0);
  const rest = data.rest.map(place).filter(present);
  const total = data.tables.reduce((n, tb) => n + tb.matches.length, 0) + data.rest.length;
  return { total, own, tables, rest };
}
