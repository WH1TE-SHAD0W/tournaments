import { useTranslation } from 'react-i18next';
import { roundName } from '../dashboard/playoffs/bracket-layout';
import { isDecided, playoffSize, type PlayoffPart, type PlayoffParts } from './playoff-parts';

const WIDTH = 240;
const PAD = { x: 10, top: 30, bottom: 10 } as const;

/** DSH-007 item 18: the whole bracket in small, with a frame around the part on screen. A picture; nothing to press. */
export function PlayoffMap({ parts, index, label, compact }: { parts: PlayoffParts; index: number; label: string; compact: boolean }) {
  const { t } = useTranslation('tv');
  const { layout } = parts;
  const part: PlayoffPart = parts.parts[index]!;
  // Beside the matches the map is a tall, narrow column; on the last page it stands over the podium.
  const height = compact ? 220 : 900;
  const step = (WIDTH - 2 * PAD.x) / layout.columns.length;
  const unit = (height - PAD.top - PAD.bottom) / Math.max(1, layout.height);
  const node = { width: Math.max(18, Math.min(34, step * 0.68)), height: Math.max(8, Math.min(compact ? 26 : 44, unit * 0.62)) };
  const x = (column: number) => PAD.x + column * step + (step - node.width) / 2;
  const y = (centre: number) => PAD.top + centre * unit;
  const lastRound = Math.max(...layout.columns);
  const shown = [...part.left, ...part.right];
  const isShown = (id: string) => shown.some((p) => p.match.id === id);
  const columns = new Set(shown.map((p) => p.column));
  const frame = {
    left: Math.min(...shown.map((p) => x(p.column))) - 5,
    right: Math.max(...shown.map((p) => x(p.column))) + node.width + 5,
    top: Math.min(...shown.map((p) => y(p.centre))) - node.height / 2 - 5,
    bottom: Math.max(...shown.map((p) => y(p.centre))) + node.height / 2 + 5,
  };
  const size = playoffSize(layout);
  return (
    <div className="tv-playoff-map flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border-[3px] border-projector-match-line bg-projector-card">
      <div className="shrink-0 border-b-2 border-projector-divider px-2.5 py-1.5">
        <div className="flex items-center justify-between gap-1 leading-none">
          <span className="font-projector text-base font-extrabold uppercase tracking-wide text-projector-muted min-[1600px]:text-xl">{t('playoff.map', { size })}</span>
          {parts.parts.length > 1 && (
            <span className="font-projector text-lg font-extrabold tabular-nums text-projector-figure min-[1600px]:text-2xl">{t('projector.pageOf', { page: index + 1, pages: parts.parts.length })}</span>
          )}
        </div>
        <div className="mt-1 font-projector text-lg font-extrabold uppercase leading-none text-projector-text min-[1600px]:text-2xl">{label}</div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-2">
        <svg viewBox={`0 0 ${WIDTH} ${height}`} className="h-full w-full" role="img" aria-label={t('playoff.mapLabel', { size, round: label, page: index + 1, pages: parts.parts.length })}>
          {layout.columns.map((round, column) => (
            <text key={round} x={x(column) + node.width / 2} y={16} textAnchor="middle" className={`font-projector text-[19px] font-extrabold ${columns.has(column) ? 'fill-projector-figure' : 'fill-projector-faint'}`}>
              {roundName(round, lastRound) === 'round' ? round : t(`playoff.short.${roundName(round, lastRound) as 'final'}`)}
            </text>
          ))}
          {layout.connectors.map((c) => {
            const from = x(c.fromColumn) + node.width;
            const to = x(c.toColumn);
            const active = isShown(c.from) && isShown(c.to);
            return (
              <path
                key={c.from}
                d={`M${from} ${y(c.fromCentre)}H${(from + to) / 2}V${y(c.toCentre)}H${to}`}
                fill="none"
                className={active ? 'stroke-projector-accent' : 'stroke-projector-separator'}
                strokeWidth={active ? 2.2 : 1.1}
              />
            );
          })}
          <rect className="tv-playoff-frame fill-projector-accent stroke-projector-accent" x={frame.left} y={frame.top} width={frame.right - frame.left} height={frame.bottom - frame.top} rx={6} fillOpacity={0.22} strokeWidth={3.5} />
          {layout.matches.map(({ match, column, centre }) => {
            const live = match.status === 'in_play';
            const colour = isShown(match.id)
              ? `${live ? 'fill-projector-live' : 'fill-projector-accent'} stroke-projector-text`
              : live
                ? 'fill-projector-live stroke-projector-live'
                : isDecided(match)
                  ? 'fill-projector-separator stroke-projector-separator'
                  : 'fill-projector-score-idle stroke-projector-separator';
            return <rect key={match.id} data-match-id={match.id} x={x(column)} y={y(centre) - node.height / 2} width={node.width} height={node.height} rx={2.5} className={colour} strokeWidth={isShown(match.id) ? 1.8 : 0.9} />;
          })}
        </svg>
      </div>
    </div>
  );
}
