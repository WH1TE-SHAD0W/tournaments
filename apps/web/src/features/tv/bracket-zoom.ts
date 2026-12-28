import type { PublicBracketDivision } from '../dashboard/playoffs/bracket-api';
import { SHEET, sheetGeometry } from '../dashboard/playoffs/bracket-sheet';

/** The room a bracket has at 1920×1080 between the title and the footer; the diagram is scaled to fit it. */
export const TV_BRACKET_AREA = { width: 1720, height: 700 } as const;
/** The bracket's own head (division tag and title) and its round names, in diagram pixels. */
const BRACKET_HEAD = 72 + 22;
/** Under the board (#1053): the podium's three boxes, and the third-place pair, each with its label. */
const PODIUM = 18 + 18 + 3 * SHEET.box;
const BRACKET_THIRD = 18 + 18 + SHEET.tag + 2 * SHEET.box;

/** How much the diagram is scaled so a whole bracket fits the TV: larger for a small bracket, smaller for a big one. */
export function tvBracketZoom(division: PublicBracketDivision): number {
  const geometry = sheetGeometry(division.rounds.filter((r) => r.matches.length > 0));
  const height = BRACKET_HEAD + geometry.height + PODIUM + (division.thirdPlace ? BRACKET_THIRD : 0);
  const zoom = Math.min(1.6, TV_BRACKET_AREA.width / geometry.width, TV_BRACKET_AREA.height / height);
  return Math.max(0.4, Math.round(zoom * 100) / 100);
}

/** The room of the projector mode's page (DSH-007 item 18), with its narrower margins and lower header. */
export const TV_PROJECTOR_BRACKET_AREA = { width: 1890, height: 915 } as const;
/** There the podium and the third-place pair stand in a column of their own beside the board (tv-projector.css). */
const PROJECTOR_SIDE = { width: SHEET.gap + SHEET.column, height: 270 } as const;
const ROUND_NAMES = 22;

/** The same for the projector mode, where the division is in the page's heading and the results stand beside the board. */
export function tvProjectorBracketZoom(division: PublicBracketDivision): number {
  const geometry = sheetGeometry(division.rounds.filter((r) => r.matches.length > 0));
  const width = geometry.width + PROJECTOR_SIDE.width;
  const height = Math.max(ROUND_NAMES + geometry.height, PROJECTOR_SIDE.height);
  const zoom = Math.min(2.2, TV_PROJECTOR_BRACKET_AREA.width / width, TV_PROJECTOR_BRACKET_AREA.height / height);
  return Math.max(0.4, Math.floor(zoom * 100) / 100);
}
