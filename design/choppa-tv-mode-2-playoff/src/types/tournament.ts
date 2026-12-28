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

export type BracketSize = 4 | 8 | 16 | 32;

export interface BracketMatch {
  id: string;
  roundIndex: number;
  matchIndex: number;
  isThirdPlace?: boolean;
  roundLabel: string;
  tableNumber: number | null;
  seed1?: number;
  seed2?: number;
  player1: string | null;
  player2: string | null;
  // Sets won
  score1: number | null;
  score2: number | null;
  // Current set points (for live matches)
  points1: number | null;
  points2: number | null;
  currentSet: number;
  serving: 1 | 2;
  // Completed set scores e.g. ["11:8", "9:11", "11:6"]
  setHistory: string[];
  status: MatchStatus;
}

export interface KnockoutBracketState {
  size: BracketSize;
  categoryLabel: string;
  systemLabel: string;
  rounds: BracketMatch[][];
  thirdPlace: BracketMatch;
}

export interface PlayoffSlideDescriptor {
  id: string;
  anchorRoundIndex: number;
  startMatchIndex: number;
  matchCount: number;
  sliceIndex: number;
  totalSlices: number;
  label: string;
}

export type BoardView = 'tables' | 'playoff';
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
