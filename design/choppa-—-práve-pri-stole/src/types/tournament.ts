export enum MatchStatus {
  CALLED = 'VYHLÁSENÝ',
  LIVE = 'SET PREBIEHA',
  FINISHED = 'UKONČENÝ',
}

export interface QueuedMatch {
  id: string;
  player1: string;
  player2: string;
  group: string;
}

export interface TableMatch {
  tableNumber: number;
  player1: string;
  player2: string;
  sets1: number;
  sets2: number;
  points1: number;
  points2: number;
  currentSet: number;
  bestOf: 3 | 5;
  serving: 1 | 2;
  referee?: string;
  setDurationSec: number;
  matchDurationSec: number;
  group: string;
  status: MatchStatus;
  queue: QueuedMatch[];
}

export type TablesPerPage = 2 | 4 | 6;
export type WallTheme = 'dark' | 'light';

export interface TournamentMeta {
  brand: string;
  eventCode: string;
  venue: string;
  dateLabel: string;
  yearCode: string;
  title: string;
  subtitle: string;
  presentCount: number;
  playingCount: number;
  completedMatches: number;
  totalMatches: number;
}
