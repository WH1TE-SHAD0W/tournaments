import { playerNameText } from '@/lib/player-name';

/** The two players of a match as the console's answers name them: real names, and nicknames when there are any. */
export interface MatchNames {
  playerA: string | null;
  playerB: string | null;
  nicknameA?: string | null;
  nicknameB?: string | null;
}

/** The two names as plain text, for a select's options and list lines. */
export function matchNamesText(match: MatchNames, unknown: string): { a: string; b: string } {
  return {
    a: match.playerA === null ? unknown : playerNameText({ name: match.playerA, nickname: match.nicknameA }),
    b: match.playerB === null ? unknown : playerNameText({ name: match.playerB, nickname: match.nicknameB }),
  };
}
