import './bracket-sheet.css';
import { Fragment, type CSSProperties, type ReactNode } from 'react';
import type { LayoutMatch, Slot } from './bracket-layout';
import { pairFrame, SHEET, type SheetGeometry, type SheetPair } from './bracket-sheet';

export interface SheetMatchFrame {
  /** The pair's element: it spans the tag line and both boxes. */
  style: CSSProperties;
  /** The top of each slot's box inside that element. */
  slotTop: Record<Slot, number>;
}

/**
 * The tournament sheet (#1053, #1054), shared by the public Playoffs tab, the TV and the admin bracket preview: round
 * columns with their names, the pair brackets and elbow lines in one SVG, the draw numbers down the left, and one
 * element per match that the caller draws (`renderMatch`) at the frame it is given. Composed from the prototype's
 * bracket cards and its `.eyebrow` labels; lines in the theme's border colour, a finalist's path in `--primary`.
 */
export function BracketSheet<M extends LayoutMatch>({
  geometry,
  columnLabel,
  renderMatch,
  pathConnectors,
  pathSlots,
  footer,
}: {
  geometry: SheetGeometry<M>;
  columnLabel: (round: number) => string;
  renderMatch: (pair: SheetPair<M>, frame: SheetMatchFrame) => ReactNode;
  /** Connectors on a finalist's path, as `from>to`. */
  pathConnectors?: ReadonlySet<string>;
  /** For each match on a path, the slots that hold the finalist there. */
  pathSlots?: ReadonlyMap<string, ReadonlySet<Slot>>;
  /** What is drawn under the board in the final's column (the podium, the third-place match), given that column's place. */
  footer?: (style: CSSProperties) => ReactNode;
}) {
  const { layout, pairs, connectors, entries, width, height, columnX } = geometry;
  const lastColumn = Math.max(0, layout.columns.length - 1);
  return (
    <div className="bracket-board sheet-board" style={{ width }}>
      <div className="bracket-columns">
        {layout.columns.map((round, column) => (
          <div
            key={round}
            className="bracket-column"
            role="group"
            aria-label={columnLabel(round)}
            data-round={round}
            style={{ left: columnX(column), width: SHEET.column }}
          >
            <span className="bracket-round-name" aria-hidden="true">{columnLabel(round)}</span>
          </div>
        ))}
      </div>
      <div className="bracket-canvas" style={{ height }}>
        <svg className="bracket-lines" width={width} height={height} aria-hidden="true">
          {connectors.map((c) => {
            const onPath = pathConnectors?.has(`${c.from}>${c.to}`) === true;
            const finalist = onPath ? [...(pathSlots?.get(c.from) ?? [])] : [];
            return (
              <g key={`${c.from}-${c.to}`}>
                <path className="bracket-pair" d={c.pair} />
                {finalist.map((slot) => (
                  <path key={slot} className="bracket-pair bracket-pair-path" d={c.stub[slot]} />
                ))}
                <path className={onPath ? 'bracket-path' : undefined} data-from={c.from} data-to={c.to} data-slot={c.slot} d={c.line} />
              </g>
            );
          })}
        </svg>
        {entries.map((e) => (
          <span
            key={`${e.matchId}:${e.slot}`}
            className="sheet-draw"
            data-draw={e.number}
            aria-hidden="true"
            style={{ left: e.x - SHEET.draw, top: e.y - SHEET.box / 2, width: SHEET.draw - 4, height: SHEET.box }}
          >
            {e.number}
          </span>
        ))}
        {pairs.map((pair) => <Fragment key={pair.placed.match.id}>{renderMatch(pair, pairFrame(pair))}</Fragment>)}
      </div>
      {footer?.({ marginLeft: columnX(lastColumn), width: SHEET.column })}
    </div>
  );
}
