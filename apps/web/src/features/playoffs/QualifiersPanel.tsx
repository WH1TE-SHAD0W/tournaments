import { useTranslation } from 'react-i18next';
import { CircleCheck, Scale } from 'lucide-react';
import { PanelHeading } from '../admin/shared';
import type { PlayerRef, QualifiersView } from './playoffs-api';
import { openTies, seedLabel } from './playoffs-model';
import { PlayerName } from '@/components/PlayerName';
import { playerNameText } from '@/lib/player-name';

/**
 * BRK-002 item 2: the qualifiers in seed order and the cut line, in the admin preview.
 * Owner's decision of 2026-12-18 (#413): players who go through are green (`--success`) with a green cut line after the
 * last of them; players tied for the last spot are orange (`--primary`) below it. Each mark also has an icon and a text
 * label, so colour is never the only signal. Built from the prototype's panel (`admin-panel`, `PanelHeading`), its
 * player rows (`admin-group-player`, `admin-seed-pill`) and its status dot (`admin-bracket-status`).
 */
export function QualifiersPanel({ view }: { view: QualifiersView }) {
  const { t } = useTranslation('playoffs');
  const tie = view.lastSpotTie;
  const ties = openTies(view);
  const drawnTies = view.groupTies.filter((g) => !g.heldBack);
  const settledDecider = tie?.decider?.status === 'settled' ? tie.decider : null;
  const nameById = new Map<string, string>();
  for (const p of [...view.qualifiers, ...(tie?.players ?? [])]) nameById.set(p.playerId, playerNameText(p));

  const rule = view.everyone ? t('qualifiers.ruleEveryone') : view.rule.mode === 'per_group' ? t('qualifiers.rulePerGroup', { n: view.rule.count }) : t('qualifiers.ruleTotal', { n: view.rule.count });

  return (
    <section className="admin-panel bracket-qualifiers" aria-label={t('qualifiers.title')}>
      <PanelHeading eyebrow={t('qualifiers.eyebrow')} title={t('qualifiers.title')} />
      <p className="bracket-rule">{rule}</p>

      {view.qualifiers.length === 0 && !tie && ties.length === 0 && <p className="bracket-muted">{t('qualifiers.empty')}</p>}

      <ol className="bracket-qualifier-list" aria-label={t('qualifiers.title')}>
        {view.qualifiers.map((q) => (
          <li className="admin-group-player bracket-through" key={q.playerId} data-mark="through">
            <span className="admin-seed-pill">{seedLabel(q.seed)}</span>
            <span className="admin-group-player-name">
              <strong><PlayerName player={q} /></strong>
              <small>
                {q.groupName}
                {' · '}
                {q.seedFinal ? t('qualifiers.seed', { seed: q.seed }) : t('qualifiers.seedRange', { from: q.seed, to: q.seedTo })}
                {q.withdrawn ? ` · ${t('qualifiers.withdrawn')}` : ''}
              </small>
            </span>
            <span className="bracket-mark bracket-mark-through">
              <CircleCheck aria-hidden="true" />
              {t('qualifiers.through')}
            </span>
          </li>
        ))}
      </ol>

      {/* BRK-002 item 4: with everyone advancing there is no cut line. */}
      {!view.everyone && (
        <div className="bracket-cut-line" role="separator" aria-label={t('qualifiers.cutLine', { n: view.cutLine.total })}>
          <span>{t('qualifiers.cutLine', { n: view.cutLine.total })}</span>
        </div>
      )}

      {ties.map((open) => {
        const label = open.groupId === null ? t('qualifiers.tieLabel') : t('qualifiers.groupTieLabel');
        return (
        <div className="bracket-tie-block" key={open.key}>
          <p className="bracket-tie-heading">
            <Scale aria-hidden="true" />
            {open.groupName === null ? '' : `${open.groupName} · `}
            {open.spots === null ? t('qualifiers.tieBlockOpen') : t('qualifiers.tieBlock', { spots: open.spots })}
          </p>
          <ul className="bracket-qualifier-list" aria-label={open.groupName === null ? label : `${label}: ${open.groupName}`}>
            {open.players.map((p: PlayerRef) => (
              <li className="admin-group-player bracket-tied" key={p.playerId} data-mark="tie">
                <span className="admin-seed-pill" aria-hidden="true">
                  <Scale />
                </span>
                <span className="admin-group-player-name">
                  <strong><PlayerName player={p} /></strong>
                  <small>{p.groupName}</small>
                </span>
                <span className="bracket-mark bracket-mark-tie">
                  <Scale aria-hidden="true" />
                  {label}
                </span>
              </li>
            ))}
          </ul>
        </div>
        );
      })}

      {settledDecider && (
        <p className="bracket-muted" role="status">
          {t(`qualifiers.deciderResult.${settledDecider.kind}`, {
            names: (settledDecider.chosen ?? []).map((id) => nameById.get(id) ?? '').filter(Boolean).join(', '),
          })}
        </p>
      )}

      {/* RUL-010 item 5, BRK-003 item 3: how a tie inside a group was decided, and who of it goes through. */}
      {(view.settledGroupTies ?? []).map((g) => {
        const names = g.players.filter((p) => g.decider.chosen?.includes(p.playerId)).map(playerNameText).join(', ');
        return names === '' ? null : (
          <p className="bracket-muted" role="status" key={`${g.groupId}-${g.players.map((p) => p.playerId).join()}`}>
            {t(`qualifiers.groupDeciderResult.${g.decider.kind}`, { group: g.groupName, names })}
          </p>
        );
      })}

      {/* BRK-004 item 7 (ADM-019 item 4): one row per group with a skipped club player and who moved up in their
          place. The club mark itself is never named here, only the skip (PRV-001 item 5). */}
      {(view.skipped ?? []).length > 0 && (
        <div className="bracket-group-ties bracket-skipped">
          <strong>{t('qualifiers.skipped.title')}</strong>
          {(view.skipped ?? []).map((group) => (
            <p key={group.groupId}>
              {t('qualifiers.skipped.line', {
                group: group.groupName,
                pairs: group.pairs
                  .map((pair) =>
                    pair.movedUp
                      ? t('qualifiers.skipped.pair', { skipped: playerNameText(pair.skipped), movedUp: playerNameText(pair.movedUp) })
                      : t('qualifiers.skipped.noneMovedUp', { skipped: playerNameText(pair.skipped) }),
                  )
                  .join(', '),
              })}
            </p>
          ))}
        </div>
      )}

      {drawnTies.length > 0 && (
        <div className="bracket-group-ties">
          <strong>{t('qualifiers.groupTieTitle')}</strong>
          {drawnTies.map((g) => (
            <p key={`${g.groupId}-${g.positionFrom}`}>
              {t('qualifiers.groupTieLine', { group: g.groupName, from: g.positionFrom, to: g.positionTo, names: g.players.map(playerNameText).join(', ') })}
            </p>
          ))}
        </div>
      )}

      {view.cutLine.groups.length > 0 && (
        <ul className="bracket-group-lines">
          {view.cutLine.groups.map((g) => (
            <li key={g.groupId}>
              {t('qualifiers.groupLine', { group: g.groupName, qualifying: g.qualifying, size: g.size })}
              {g.undecided > 0 ? ` · ${t('qualifiers.groupUndecided', { n: g.undecided })}` : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
