import type { PublicBracketDivision, PublicBracketMatch } from '../dashboard/playoffs/bracket-api';
import { layoutBracket, type BracketLayout, type PlacedMatch } from '../dashboard/playoffs/bracket-layout';

/** A match nobody waits for any more. */
const FINAL = new Set<string>(['completed', 'walkover', 'retired', 'cancelled']);
export const isDecided = (match: PublicBracketMatch) => FINAL.has(match.status);

/** Up to this many matches of the round being played stand on one page, as in the design. */
export const PLAYOFF_PART_MATCHES = 4;

export type PlacedPlayoffMatch = PlacedMatch<PublicBracketMatch>;

/** One page of the projector's bracket: matches of the round being played, and the matches their winners go to. */
export interface PlayoffPart {
  left: PlacedPlayoffMatch[];
  right: PlacedPlayoffMatch[];
  /** The last page of a bracket: the semifinals with the final, the third-place match and the podium. */
  finals: boolean;
  /** Matches of a later round that can be played already, as byes brought both players there. */
  ahead: boolean;
}

export interface PlayoffParts {
  layout: BracketLayout<PublicBracketMatch>;
  parts: PlayoffPart[];
}

/**
 * DSH-007 item 18: a bracket in the parts the projector shows. The page follows the first round with a match not
 * finished; a round of more than four matches is split into parts of up to four, and matches that lead to the same next
 * match stay together. From the semifinals on, also once everything is played, one page shows the end of the bracket.
 * Matches are joined by the bracket's own links, so byes and a play-in round are drawn as they are. A match of a later
 * round that has both players and is on none of these pages gets a page after them: every match that can be played shows.
 */
export function playoffParts(division: Pick<PublicBracketDivision, 'rounds'>): PlayoffParts {
  const layout = layoutBracket(division.rounds.filter((r) => r.matches.length > 0));
  const last = layout.columns.length - 1;
  const columnOf = (column: number) => layout.matches.filter((p) => p.column === column).sort((a, b) => a.centre - b.centre);
  // Only a final: it stands alone with the podium.
  if (last <= 0) return { layout, parts: [{ left: [], right: columnOf(0), finals: true, ahead: false }] };

  const playing = layout.columns.findIndex((_, column) => columnOf(column).some((p) => !isDecided(p.match)));
  const column = playing < 0 ? last - 1 : Math.min(playing, last - 1);
  const finals = column === last - 1;

  const partsOf = (matches: PlacedPlayoffMatch[], ahead: boolean): PlayoffPart[] =>
    chunk(matches).map((left) => {
      const next = new Set(left.map((p) => p.match.nextMatchId));
      const right = finals ? columnOf(last) : layout.matches.filter((p) => next.has(p.match.id)).sort((a, b) => a.centre - b.centre);
      return { left, right, finals, ahead };
    });
  const parts = partsOf(columnOf(column), false);
  for (let later = column + 1; later <= last; later += 1) {
    const shown = new Set(parts.flatMap((p) => [...p.left, ...p.right]).map((p) => p.match.id));
    parts.push(...partsOf(columnOf(later).filter(({ match }) => !shown.has(match.id) && !isDecided(match) && match.playerA !== null && match.playerB !== null), true));
  }
  return { layout, parts };
}

/** Matches of one round in pages of up to four; those that lead to the same match stay on one page. */
function chunk(matches: PlacedPlayoffMatch[]): PlacedPlayoffMatch[][] {
  const chunks: PlacedPlayoffMatch[][] = [];
  for (const placed of matches) {
    const open = chunks.at(-1);
    const next = placed.match.nextMatchId;
    const siblings = matches.filter((p) => next !== null && p.match.nextMatchId === next).length || 1;
    const started = open?.some((p) => next !== null && p.match.nextMatchId === next);
    if (open && open.length < PLAYOFF_PART_MATCHES && (started || open.length + siblings <= PLAYOFF_PART_MATCHES)) open.push(placed);
    else chunks.push([placed]);
  }
  return chunks;
}

/** How many players the bracket was drawn for: every place that no match fills. */
export function playoffSize({ matches }: BracketLayout<PublicBracketMatch>): number {
  return matches.reduce((sum, p) => sum + (p.slots ? Number(!p.slots.A.fed) + Number(!p.slots.B.fed) : 2), 0);
}
