import type { PublicBracketDivision } from '../dashboard/playoffs/bracket-api';
import { layoutBracket } from '../dashboard/playoffs/bracket-layout';
import { BRACKET_CARD, BRACKET_COLUMN, BRACKET_GAP, BRACKET_UNIT } from '../dashboard/playoffs/PlayoffsTab';

/** The room a bracket has at 1920×1080 between the title and the footer; the diagram is scaled to fit it. */
export const TV_BRACKET_AREA = { width: 1720, height: 700 } as const;
/** The bracket's own head (division tag and title) and the third-place block under the final, in diagram pixels. */
const BRACKET_HEAD = 72;
const BRACKET_THIRD = BRACKET_CARD + 44;

/** How much the diagram is scaled so a whole bracket fits the TV: larger for a small bracket, smaller for a big one. */
export function tvBracketZoom(division: PublicBracketDivision): number {
  const rounds = division.rounds.filter((r) => r.matches.length > 0);
  const layout = layoutBracket(rounds);
  const width = (layout.columns.length - 1) * (BRACKET_COLUMN + BRACKET_GAP) + BRACKET_COLUMN;
  const height = BRACKET_HEAD + layout.height * BRACKET_UNIT + (division.thirdPlace ? BRACKET_THIRD : 0);
  const zoom = Math.min(1.6, TV_BRACKET_AREA.width / width, TV_BRACKET_AREA.height / height);
  return Math.max(0.4, Math.round(zoom * 100) / 100);
}
