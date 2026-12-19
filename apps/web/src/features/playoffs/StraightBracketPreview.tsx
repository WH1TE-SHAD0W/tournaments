import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowDownUp, CircleAlert, Dices, Lock, Shuffle } from 'lucide-react';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey } from '../admin/admin-api';
import { BracketBoard } from './BracketBoard';
import { ConfirmBracketDialog } from './ConfirmBracketDialog';
import { FinalPlacingsPanel } from './FinalPlacingsPanel';
import { PlayoffMatchesPanel } from './PlayoffMatchesPanel';
import { confirmBracket, drawStraightBracket, swapStraightBracket, type BracketMode, type BracketPreviewView } from './playoffs-api';
import { seedLabel, straightConfirmBlock } from './playoffs-model';

const MODES: readonly BracketMode[] = ['byes', 'play_in'];

/**
 * A division straight to its bracket (DIV-005 item 4, BRK-004 items 4 to 6, #893). Composed (ADR 0015) from the
 * bracket preview's own parts: the seed-draw panel (`bracket-seed-draw` with the dice button) for the random draw, the
 * mode buttons, `BracketBoard` and the confirmation, and the prototype's seed swap bar (`admin-seed-swap` in
 * `BracketView`, admin-screens.tsx: two seed selects, the swap icon and "Vymeniť nasadenie"), which BRK-004 item 5
 * brings back for this bracket only. Once a bracket match is started or finished the swap bar is replaced by the
 * lock note (item 6). After the confirmation the playoff matches and the final placings follow, as for any bracket.
 */
export function StraightBracketPreview({
  divisionId,
  divisionName,
  preview,
}: {
  divisionId: string;
  divisionName: string;
  preview: BracketPreviewView;
}) {
  const { t } = useTranslation('playoffs');
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<BracketMode | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [first, setFirst] = useState(1);
  const [second, setSecond] = useState(2);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: adminKey('playoffs', divisionId) });
  const straight = preview.straight ?? { drawn: false, locked: false, confirmed: false };

  const failure = (error: unknown) => {
    if (error instanceof RpcNetworkError) return t('preview.noAnswer');
    const code = error instanceof RpcError ? error.code : 'INTERNAL_ERROR';
    if (code === 'STALE_VERSION') return t('confirm.stale');
    if (code === 'MATCH_LOCKED') return t('straight.locked');
    return translateErrorCode(code);
  };
  const onFailed = (error: unknown) => {
    setNotice({ tone: 'error', text: failure(error) });
    refresh();
  };

  const draw = useMutation({
    mutationFn: () => drawStraightBracket(queryClient, divisionId),
    onSuccess: () => {
      setNotice({ tone: 'ok', text: t('straight.drawDone') });
      refresh();
    },
    onError: onFailed,
  });
  const swap = useMutation({
    mutationFn: (input: { seedA: number; seedB: number; version: string }) => swapStraightBracket(queryClient, divisionId, input),
    onSuccess: () => {
      setNotice({ tone: 'ok', text: t('straight.swapDone') });
      refresh();
    },
    onError: onFailed,
  });
  const confirm = useMutation({
    mutationFn: (input: { mode: BracketMode; version: string }) => confirmBracket(queryClient, divisionId, input),
    onSuccess: () => {
      setConfirmOpen(false);
      setNotice({ tone: 'ok', text: t('confirm.done') });
      refresh();
    },
    onError: (error) => {
      // A lost answer keeps the dialog open, so the same confirmation is sent again with the same request id.
      if (error instanceof RpcNetworkError) return;
      setConfirmOpen(false);
      onFailed(error);
    },
  });

  const block = straightConfirmBlock(preview);
  const activeMode = mode ?? preview.defaultMode;
  const nameById = new Map(preview.qualifiers.map((q) => [q.playerId, q.name]));
  const nameOf = (id: string) => nameById.get(id) ?? '';
  const modeName = (m: BracketMode) => t(`mode.${m}`);
  const seeds = preview.qualifiers;
  const status = straight.confirmed ? 'confirmed' : preview.canConfirm ? 'settled' : 'seed_draw_pending';
  const canSwap = seeds.length >= 2 && preview.version !== null && !straight.locked;

  return (
    <>
      {notice && (
        <div className={`bracket-notice bracket-notice-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          <strong>{notice.text}</strong>
        </div>
      )}
      {straight.confirmed && (
        <div className="bracket-notice bracket-notice-ok" role="status">
          <strong>{t('preview.confirmedTitle')}</strong>
          <span>{t('preview.confirmedDetail')}</span>
        </div>
      )}

      {!straight.confirmed && (
        <div className="admin-panel bracket-seed-draw">
          <div>
            <strong>{t('straight.title')}</strong>
            <span>{t('straight.detail')}</span>
          </div>
          <button type="button" className="admin-small-primary" disabled={draw.isPending} onClick={() => draw.mutate()}>
            <Dices aria-hidden="true" />
            {straight.drawn ? t('straight.redrawButton') : t('straight.drawButton')}
          </button>
        </div>
      )}

      <section className="admin-bracket-section" aria-labelledby="bracket-title">
        <header>
          <div>
            <span className="admin-eyebrow">{t('preview.eyebrow', { division: divisionName.toUpperCase(), count: seeds.length })}</span>
            <h2 id="bracket-title">{t('preview.title')}</h2>
          </div>
          <span className={`admin-bracket-status bracket-status-${status}`}>
            <i />
            {t(`preview.status.${status}`)}
          </span>
        </header>

        {seeds.length > 0 && (
          <ol className="bracket-qualifier-list bracket-straight-order" aria-label={t('straight.order')}>
            {seeds.map((q) => (
              <li className="admin-group-player" key={q.playerId}>
                <span className="admin-seed-pill">{seedLabel(q.seed)}</span>
                <span className="admin-group-player-name">
                  <strong>{q.name}</strong>
                </span>
              </li>
            ))}
          </ol>
        )}

        {seeds.length >= 2 &&
          (straight.locked ? (
            <p className="bracket-confirm-why" role="status">
              <Lock aria-hidden="true" />
              {t('straight.locked')}
            </p>
          ) : (
            <div className="admin-seed-swap">
              <div>
                <strong>{t('straight.swapTitle')}</strong>
                <span>{t('straight.swapDetail')}</span>
              </div>
              <label>
                <span className="sr-only">{t('straight.firstSeed')}</span>
                <select value={first} onChange={(event) => setFirst(Number(event.target.value))}>
                  {seeds.map((q) => (
                    <option value={q.seed} key={q.playerId}>
                      {t('straight.seedOption', { seed: q.seed, name: q.name })}
                    </option>
                  ))}
                </select>
              </label>
              <ArrowDownUp aria-hidden="true" />
              <label>
                <span className="sr-only">{t('straight.secondSeed')}</span>
                <select value={second} onChange={(event) => setSecond(Number(event.target.value))}>
                  {seeds.map((q) => (
                    <option value={q.seed} key={q.playerId}>
                      {t('straight.seedOption', { seed: q.seed, name: q.name })}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="admin-small-primary"
                disabled={!canSwap || first === second || swap.isPending}
                onClick={() => swap.mutate({ seedA: first, seedB: second, version: preview.version ?? '' })}
              >
                <Shuffle aria-hidden="true" />
                {t('straight.swapButton')}
              </button>
            </div>
          ))}

        {!straight.confirmed && (
          <>
            <div className="bracket-modes" role="group" aria-label={t('mode.label')}>
              {MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={m === activeMode ? 'admin-small-primary' : 'admin-secondary-button'}
                  aria-pressed={m === activeMode}
                  onClick={() => setMode(m)}
                >
                  {modeName(m)}
                  {m === preview.defaultMode ? ` · ${t('mode.default')}` : ''}
                </button>
              ))}
            </div>
            <p className="bracket-muted">{activeMode === 'byes' ? t('mode.byesDetail') : t('mode.play_inDetail')}</p>
            {preview.brackets ? (
              <BracketBoard bracket={preview.brackets[activeMode]} nameOf={nameOf} />
            ) : (
              <p className="bracket-muted">{t('mode.notReady')}</p>
            )}
            <div className="bracket-confirm">
              {block !== null && (
                <p className="bracket-confirm-why" id="bracket-confirm-why">
                  <CircleAlert aria-hidden="true" />
                  {t(`confirm.blocked.${block}`)}
                </p>
              )}
              <button
                type="button"
                className="admin-small-primary"
                disabled={block !== null || confirm.isPending}
                aria-describedby={block !== null ? 'bracket-confirm-why' : undefined}
                onClick={() => {
                  confirm.reset();
                  setConfirmOpen(true);
                }}
              >
                {t('confirm.button')}
              </button>
            </div>
          </>
        )}
      </section>

      {straight.confirmed && (
        <PlayoffMatchesPanel
          divisionId={divisionId}
          onSaved={(text) => {
            setNotice({ tone: 'ok', text });
            refresh();
          }}
        />
      )}
      {straight.confirmed && <FinalPlacingsPanel divisionId={divisionId} divisionName={divisionName} />}

      {confirmOpen && preview.version && (
        <ConfirmBracketDialog
          modeName={modeName(activeMode)}
          finalText={t('straight.dialogFinal')}
          busy={confirm.isPending}
          error={confirm.isError ? failure(confirm.error) : null}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => confirm.mutate({ mode: activeMode, version: preview.version ?? '' })}
        />
      )}
    </>
  );
}
