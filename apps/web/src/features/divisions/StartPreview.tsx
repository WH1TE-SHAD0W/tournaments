import './start-preview.css';

import { AlertTriangle, ChevronDown, ChevronUp, Lock, Pin, Plus, Trophy, UserMinus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LeftOutPlayer, StartPlayer } from './start-preview-api';
import { groupLetter, moveSeed, toggleSeed } from './start-preview-model';
import type { StartPreviewState } from './use-start-preview';
import { PlayerName } from '@/components/PlayerName';

/**
 * DIV-004 item 6 (#1478): the players a start leaves out because they are not present (ADM-021), by name, composed from
 * the preview's own list; with nobody present it says why the start is off.
 */
export function StartLeftOut({ players, nobodyPresent }: { players: readonly LeftOutPlayer[]; nobodyPresent: boolean }) {
  const { t } = useTranslation('divisions');
  if (players.length === 0) return null;
  const title = t('screen.stage.preview.leftOutTitle', { count: players.length });
  return (
    <div className="start-preview" data-testid="start-left-out">
      {nobodyPresent && (
        <ul className="start-preview-warnings" role="status">
          <li>
            <AlertTriangle aria-hidden="true" />
            {t('screen.stage.error.notPresent')}
          </li>
        </ul>
      )}
      <div className="start-preview-section-head">
        <div>
          <h3>{title}</h3>
          <p>{t('screen.stage.preview.leftOutHint')}</p>
        </div>
      </div>
      <ul className="start-preview-list" aria-label={title}>
        {players.map((player) => (
          <li key={player.id}>
            <span className="start-preview-rank" aria-hidden="true">
              <UserMinus />
            </span>
            <span className="start-preview-name">
              <strong><PlayerName player={player} /></strong>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The start preview as the body of the start confirmation (#1113; DIV-004 item 2, DIV-006, DIV-011), ported from the
 * design's launch preview drawer: groups, matches and qualifiers, the lock notice, warnings, pinned and pre-assigned
 * players, and the seed picker (an ordered list of picked players; everyone else is drawn at random). The design's
 * drag-to-reorder becomes up and down buttons (keyboard and touch); a row is picked with its own button.
 */
export function StartPreview({
  preview,
  picked,
  onPick,
  busy,
  playerCount,
}: {
  preview: StartPreviewState;
  picked: readonly string[];
  onPick: (next: string[]) => void;
  busy: boolean;
  /** DIV-004 item 3: the server's count of the players the start takes; until it answers, the preview's own count. */
  playerCount?: number;
}) {
  const { t } = useTranslation('divisions');
  const { plan, players, fixedIds, seeds } = preview;
  const byId = new Map(players.map((player) => [player.id, player]));
  const seeded = new Set(seeds);
  const random = players.filter((player) => !seeded.has(player.id) && !fixedIds.has(player.id));
  const fixed = players.filter((player) => fixedIds.has(player.id));
  const meta = (player: StartPlayer) => {
    const sex = t(player.sex === 'M' ? 'screen.stage.preview.sexM' : player.sex === 'F' ? 'screen.stage.preview.sexF' : 'screen.stage.preview.sexNone');
    return player.age === null ? t('screen.stage.preview.playerMetaNoAge', { sex }) : t('screen.stage.preview.playerMeta', { age: player.age, sex });
  };

  if (preview.loading) {
    return (
      <p className="admin-field-hint" role="status">
        {t('screen.stage.preview.loading')}
      </p>
    );
  }
  if (preview.failed) {
    return (
      <div className="start-preview-error" role="alert">
        <p className="admin-form-error">{t('screen.stage.preview.loadError')}</p>
        <button type="button" className="admin-text-button" onClick={preview.retry} disabled={busy}>
          {t('screen.stage.preview.retry')}
        </button>
      </div>
    );
  }

  return (
    <div className="start-preview" data-testid="start-preview">
      <dl className="start-preview-stats">
        <div>
          <dd>{plan.sizes.length}</dd>
          <dt>{t('screen.stage.preview.groups')}</dt>
        </div>
        <div>
          <dd>{plan.matches}</dd>
          <dt>{t('screen.stage.preview.matches')}</dt>
        </div>
        <div>
          <dd className="start-preview-accent">{plan.qualifiers}</dd>
          <dt>{t('screen.stage.preview.qualifiers')}</dt>
        </div>
      </dl>

      {/* DIV-005 item 5: whether a bracket follows, and how many advance. */}
      <p className="start-preview-notice">
        <Trophy aria-hidden="true" />
        <span>{plan.playoff ? t('screen.stage.preview.playoff', { count: plan.qualifiers }) : t('screen.stage.preview.noPlayoff')}</span>
      </p>

      <p className="start-preview-notice">
        <Lock aria-hidden="true" />
        <span>{t('screen.stage.preview.lock', { count: playerCount ?? players.length })}</span>
      </p>

      {preview.keep && <p className="start-preview-notice start-preview-keep">{t('screen.stage.preview.keep')}</p>}

      {(plan.uneven || preview.redraw || preview.noRoom || plan.blocked || preview.club.groups.length > 0 || preview.club.division) && (
        <ul className="start-preview-warnings" role="status">
          {/* ADM-019 item 3 (DIV-004 item 5): club players over a quarter of a group. A warning only: the admin may
              start anyway and regroup by hand (DIV-007). */}
          {preview.club.groups.map((group) => (
            <li key={`club-${group}`}>
              <AlertTriangle aria-hidden="true" />
              {t('screen.stage.preview.clubGroup', { letter: groupLetter(group) })}
            </li>
          ))}
          {preview.club.division && (
            <li>
              <AlertTriangle aria-hidden="true" />
              {t('screen.stage.preview.clubDivision', { clubs: preview.club.division.clubCount, limit: preview.club.division.limit })}
            </li>
          )}
          {plan.uneven && (
            <li>
              <AlertTriangle aria-hidden="true" />
              {t('screen.stage.preview.uneven')}
            </li>
          )}
          {preview.redraw && (
            <li>
              <AlertTriangle aria-hidden="true" />
              {t('screen.stage.preview.redraw')}
            </li>
          )}
          {plan.blocked && (
            <li>
              <AlertTriangle aria-hidden="true" />
              {t('screen.stage.error.placedNoRoom')}
            </li>
          )}
          {preview.noRoom && (
            <li>
              <AlertTriangle aria-hidden="true" />
              {t('screen.stage.preview.noRoom')}
            </li>
          )}
        </ul>
      )}

      {players.length === 0 ? (
        <p className="start-preview-empty">{t('screen.stage.preview.empty')}</p>
      ) : (
        <>
          <div className="start-preview-section-head">
            <div>
              <h3>{t('screen.stage.preview.seedsTitle', { count: seeds.length })}</h3>
              <p>{t('screen.stage.preview.seedsHint')}</p>
            </div>
            {seeds.length > 0 && (
              <button type="button" className="admin-text-button" onClick={() => onPick([])} disabled={busy}>
                {t('screen.stage.preview.clearSeeds')}
              </button>
            )}
          </div>
          {seeds.length === 0 ? (
            <p className="start-preview-empty">{t('screen.stage.preview.seedsNone')}</p>
          ) : (
            <ol className="start-preview-list start-preview-seeded" aria-label={t('screen.stage.preview.seedsTitle', { count: seeds.length })}>
              {seeds.map((id, index) => {
                const player = byId.get(id)!;
                const group = preview.seedGroupOf[index];
                return (
                  <li key={id}>
                    <span className={`start-preview-rank ${index < plan.sizes.length ? 'start-preview-top' : ''}`}>{t('screen.stage.preview.rank', { rank: index + 1 })}</span>
                    <span className="start-preview-name">
                      <strong><PlayerName player={player} /></strong>
                      <small>{meta(player)}</small>
                    </span>
                    <span className={`start-preview-group ${group === null ? 'start-preview-group-none' : ''}`}>
                      {group === null || group === undefined ? t('screen.stage.preview.noPlace') : t('screen.stage.preview.group', { letter: groupLetter(group) })}
                    </span>
                    <span className="start-preview-moves">
                      <button type="button" className="admin-icon-button" aria-label={t('screen.stage.preview.up', { name: player.name })} disabled={busy || index === 0} onClick={() => onPick(moveSeed(picked.filter((seed) => seeded.has(seed)), id, -1))}>
                        <ChevronUp aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="admin-icon-button"
                        aria-label={t('screen.stage.preview.down', { name: player.name })}
                        disabled={busy || index === seeds.length - 1}
                        onClick={() => onPick(moveSeed(picked.filter((seed) => seeded.has(seed)), id, 1))}
                      >
                        <ChevronDown aria-hidden="true" />
                      </button>
                      <button type="button" className="admin-icon-button" aria-label={t('screen.stage.preview.unseedLabel', { name: player.name })} disabled={busy} onClick={() => onPick(toggleSeed(picked, id))}>
                        <X aria-hidden="true" />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ol>
          )}

          {random.length > 0 && (
            <>
              <div className="start-preview-section-head">
                <h3>{preview.keep ? t('screen.stage.preview.poolTitle', { count: random.length }) : t('screen.stage.preview.randomTitle', { count: random.length })}</h3>
              </div>
              <ul className="start-preview-list" aria-label={preview.keep ? t('screen.stage.preview.poolTitle', { count: random.length }) : t('screen.stage.preview.randomTitle', { count: random.length })}>
                {random.map((player) => (
                  <li key={player.id}>
                    <button
                      type="button"
                      className="start-preview-pick"
                      aria-label={t('screen.stage.preview.seedLabel', { name: player.name })}
                      disabled={busy}
                      onClick={() => onPick(toggleSeed(picked, player.id))}
                    >
                      <span className="start-preview-rank" aria-hidden="true">
                        {t('screen.stage.preview.unseeded')}
                      </span>
                      <span className="start-preview-name" aria-hidden="true">
                        <strong><PlayerName player={player} /></strong>
                        <small>{meta(player)}</small>
                      </span>
                      {preview.keep && preview.keptGroupOf.has(player.id) && (
                        <span className="start-preview-group" aria-hidden="true">
                          {t('screen.stage.preview.group', { letter: groupLetter(preview.keptGroupOf.get(player.id)!) })}
                        </span>
                      )}
                      <span className="start-preview-seed" aria-hidden="true">
                        <Plus />
                        {t('screen.stage.preview.seed')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {fixed.length > 0 && (
            <>
              <div className="start-preview-section-head">
                <div>
                  <h3>{t('screen.stage.preview.fixedTitle', { count: fixed.length })}</h3>
                  <p>{t('screen.stage.preview.fixedHint')}</p>
                </div>
              </div>
              <ul className="start-preview-list" aria-label={t('screen.stage.preview.fixedTitle', { count: fixed.length })}>
                {fixed.map((player) => (
                  <li key={player.id}>
                    <span className="start-preview-rank" aria-hidden="true">
                      <Pin />
                    </span>
                    <span className="start-preview-name">
                      <strong><PlayerName player={player} /></strong>
                      <small>{meta(player)}</small>
                    </span>
                    <span className="start-preview-group">{t('screen.stage.preview.group', { letter: groupLetter(preview.fixedGroupOf.get(player.id) ?? 0) })}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
