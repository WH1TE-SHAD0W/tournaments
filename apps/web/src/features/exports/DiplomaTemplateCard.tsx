import '../admin/admin-dialog.css';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Eye, RefreshCw, Save, Trash2, Upload, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { currentConsoleTournamentId } from '@/lib/console-scope';
import { formatDateTime } from '@/lib/format';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, RpcNetworkError, isNoAnswer } from '@/lib/rpc';
import {
  DIPLOMA_ACCEPT,
  DIPLOMA_MAX_BYTES,
  DIPLOMA_PLACES,
  checkDiplomaFiles,
  deleteDiplomaTemplate,
  diplomaTemplateKey,
  fetchDiplomaTemplate,
  fetchDraftPreview,
  fetchSavedPreview,
  placeField,
  saveDiplomaDraft,
  type DiplomaDraft,
  type DiplomaPlace,
  type SavedDiplomaTemplate,
} from './diploma-template-api';
import { openForPrinting, type ServerFile } from './exports-api';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

type Files = Partial<Record<DiplomaPlace, File>>;
type SlotErrors = Partial<Record<DiplomaPlace, string>>;

/** The place a refusal names (`place1` to `place3`), or null when it is about the whole upload. */
function placeOf(error: unknown): DiplomaPlace | null {
  if (!(error instanceof RpcError)) return null;
  return DIPLOMA_PLACES.find((place) => placeField(place) === error.field) ?? null;
}

/**
 * ADM-015 items 1, 4 and 6: the tournament's diploma template, composed from this screen's export cards and the file
 * picker of the players import (ADR 0015: v0 has no design for it). Without a template (or while replacing it) the
 * card shows the three upload slots; the server checks and analyses the files, a refusal shows on its slot or on the
 * card, then the admin opens the preview with the sample name and only then saves. A saved template offers its
 * preview, replacing it and deleting it after a confirmation.
 */
export function DiplomaTemplateCard() {
  const tournamentId = currentConsoleTournamentId();
  // The template belongs to one tournament; outside a chosen tournament's console address there is none to show.
  if (tournamentId === null) return null;
  return <TemplateCard tournamentId={tournamentId} />;
}

function TemplateCard({ tournamentId }: { tournamentId: string }) {
  const { t } = useTranslation('exports-screen');
  const queryClient = useQueryClient();
  const key = diplomaTemplateKey(tournamentId);
  const template = useQuery({
    queryKey: key,
    queryFn: () => fetchDiplomaTemplate(queryClient, tournamentId),
    retry: false,
  });

  const [replacing, setReplacing] = useState(false);
  const [files, setFiles] = useState<Files>({});
  const [slotErrors, setSlotErrors] = useState<SlotErrors>({});
  const [draft, setDraft] = useState<DiplomaDraft | null>(null);
  const [previewed, setPreviewed] = useState(false);
  const [busy, setBusy] = useState<'check' | 'preview' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // After a step replaces the control that was pressed, focus goes to the card's heading, not to the page's top.
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    if (focusTick > 0) heading.current?.focus();
  }, [focusTick]);
  const refocus = () => setFocusTick((n) => n + 1);

  const errorText = (failure: unknown, step?: 'check' | 'preview' | 'save'): string => {
    if (failure instanceof RpcNetworkError) return t('errors.NETWORK');
    // A check that outlasts the tunnel's time limit comes back as a gateway error (502 to 524): the analysis did not
    // finish in time, which is what DIPLOMA_ANALYSIS_UNAVAILABLE says.
    if (step === 'check' && failure instanceof RpcError && failure.status >= 502 && failure.status <= 524) {
      return translateErrorCode('DIPLOMA_ANALYSIS_UNAVAILABLE');
    }
    if (failure instanceof RpcError) {
      // A draft the server no longer accepts (expired, or its files gone): the files must be checked again.
      if (failure.field === 'draft') return t('diplomaTemplate.expired');
      return translateErrorCode(failure.code);
    }
    return translateErrorCode('INTERNAL_ERROR');
  };

  const resetUpload = () => {
    setFiles({});
    setSlotErrors({});
    setDraft(null);
    setPreviewed(false);
    setError(null);
  };

  const choose = (place: DiplomaPlace, file: File | undefined) => {
    setNotice(null);
    setError(null);
    setDraft(null);
    setPreviewed(false);
    setSlotErrors((current) => ({ ...current, [place]: undefined }));
    if (file && file.size > DIPLOMA_MAX_BYTES) {
      setFiles((current) => ({ ...current, [place]: undefined }));
      setSlotErrors((current) => ({ ...current, [place]: translateErrorCode('DIPLOMA_FILE_INVALID') }));
      return;
    }
    setFiles((current) => ({ ...current, [place]: file }));
  };

  const run = async (step: 'check' | 'preview' | 'save', action: () => Promise<void>) => {
    setBusy(step);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (failure) {
      const place = placeOf(failure);
      if (place !== null) {
        setSlotErrors({ [place]: errorText(failure, step) });
      } else {
        setError(errorText(failure, step));
        if (failure instanceof RpcError && failure.field === 'draft') {
          setDraft(null);
          setPreviewed(false);
          refocus();
        }
        // The saved template is gone (another admin deleted it): read its state again.
        if (step === 'preview' && failure instanceof RpcError && failure.status === 404 && failure.field !== 'draft') {
          void queryClient.invalidateQueries({ queryKey: key });
        }
      }
    } finally {
      setBusy(null);
    }
  };

  const check = () =>
    run('check', async () => {
      setSlotErrors({});
      const [first, second, third] = [files[1], files[2], files[3]];
      if (!first || !second || !third) return;
      setDraft(await checkDiplomaFiles(queryClient, tournamentId, { 1: first, 2: second, 3: third }));
      refocus();
    });

  const preview = (load: () => Promise<ServerFile>) =>
    run('preview', async () => {
      const outcome = await openForPrinting(load);
      if (outcome === 'saved') setNotice(t('diplomaTemplate.previewSaved'));
      setPreviewed(true);
    });

  const save = (current: DiplomaDraft) =>
    run('save', async () => {
      const saved = await saveDiplomaDraft(queryClient, tournamentId, current.draft);
      queryClient.setQueryData<SavedDiplomaTemplate | null>(key, saved);
      resetUpload();
      setReplacing(false);
      setNotice(t('diplomaTemplate.savedNow'));
      refocus();
    });

  const state = (() => {
    if (template.isPending) return <p role="status">{t('diplomaTemplate.loading')}</p>;
    if (template.isError) {
      return (
        <div className="exports-error" role="alert">
          <span>{t('diplomaTemplate.statusError')}</span>
          <button type="button" className="admin-secondary-button" onClick={() => void template.refetch()}>
            {t('diplomaTemplate.retry')}
          </button>
        </div>
      );
    }
    return null;
  })();

  const saved = template.data ?? null;
  const uploading = template.isSuccess && (saved === null || replacing);
  const allChosen = DIPLOMA_PLACES.every((place) => files[place] !== undefined);
  const working = busy !== null;

  return (
    <>
      <article className="admin-export-card" aria-labelledby="diploma-template-heading" aria-busy={busy === 'check'}>
        <div className="admin-export-icon">
          <Award aria-hidden="true" />
        </div>
        <span className="admin-export-type">{t('diplomaTemplate.type')}</span>
        <h2 id="diploma-template-heading" ref={heading} tabIndex={-1}>
          {t('diplomaTemplate.name')}
        </h2>
        <p>{t('diplomaTemplate.description')}</p>
        {state}
        {template.isSuccess && !uploading && saved && (
          <p className="exports-waiting">{t('diplomaTemplate.saved', { date: formatDateTime(saved.updatedAt) })}</p>
        )}
        {uploading && saved === null && <p className="exports-waiting">{t('diplomaTemplate.none')}</p>}

        {uploading && draft === null && (
          <div className="exports-diploma-slots">
            {DIPLOMA_PLACES.map((place) => (
              <UploadSlot
                key={place}
                place={place}
                file={files[place]}
                error={slotErrors[place]}
                disabled={working}
                onChoose={(file) => choose(place, file)}
              />
            ))}
            <p className="exports-hint">{t('diplomaTemplate.fileHint')}</p>
            <p className="exports-hint">{t('diplomaTemplate.gemini')}</p>
          </div>
        )}

        {busy === 'check' && (
          <p className="exports-waiting" role="status">
            {t('diplomaTemplate.analysing')}
          </p>
        )}
        {draft !== null && (
          <p className="exports-waiting" role="status">
            {t('diplomaTemplate.checked')}
          </p>
        )}
        {draft !== null && !previewed && <p className="exports-hint">{t('diplomaTemplate.previewFirst')}</p>}
        {error && (
          <p className="exports-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="exports-hint" role="status">
            {notice}
          </p>
        )}

        {uploading && draft === null && (
          <div className="exports-actions">
            <button
              type="button"
              className="admin-secondary-button"
              disabled={!allChosen || working}
              onClick={() => void check()}
            >
              <Upload aria-hidden="true" />
              {busy === 'check' ? t('diplomaTemplate.checking') : t('diplomaTemplate.check')}
            </button>
            {replacing && (
              <button
                type="button"
                className="admin-secondary-button"
                disabled={working}
                onClick={() => {
                  resetUpload();
                  setReplacing(false);
                  refocus();
                }}
              >
                {t('diplomaTemplate.cancel')}
              </button>
            )}
          </div>
        )}

        {draft !== null && (
          <div className="exports-actions">
            <button
              type="button"
              className="admin-secondary-button"
              disabled={working}
              onClick={() => void preview(() => fetchDraftPreview(queryClient, tournamentId, draft.draft))}
            >
              <Eye aria-hidden="true" />
              {busy === 'preview' ? t('diplomaTemplate.busy') : t('diplomaTemplate.preview')}
            </button>
            <button
              type="button"
              className="admin-secondary-button"
              disabled={!previewed || working}
              onClick={() => void save(draft)}
            >
              <Save aria-hidden="true" />
              {busy === 'save' ? t('diplomaTemplate.saving') : t('diplomaTemplate.save')}
            </button>
            <button
              type="button"
              className="admin-secondary-button"
              disabled={working}
              onClick={() => {
                resetUpload();
                setReplacing(false);
                refocus();
              }}
            >
              {t('diplomaTemplate.cancel')}
            </button>
          </div>
        )}

        {template.isSuccess && !uploading && saved && (
          <div className="exports-actions">
            <button
              type="button"
              className="admin-secondary-button"
              disabled={working}
              onClick={() => void preview(() => fetchSavedPreview(queryClient, tournamentId))}
            >
              <Eye aria-hidden="true" />
              {busy === 'preview' ? t('diplomaTemplate.busy') : t('diplomaTemplate.preview')}
            </button>
            <button
              type="button"
              className="admin-secondary-button"
              disabled={working}
              onClick={() => {
                resetUpload();
                setNotice(null);
                setReplacing(true);
                refocus();
              }}
            >
              <RefreshCw aria-hidden="true" />
              {t('diplomaTemplate.replace')}
            </button>
            <button
              ref={opener}
              type="button"
              className="admin-danger-button"
              disabled={working}
              onClick={() => {
                setNotice(null);
                setConfirming(true);
              }}
            >
              <Trash2 aria-hidden="true" />
              {t('diplomaTemplate.remove')}
            </button>
          </div>
        )}
      </article>
      {/* Outside the card, so the card's heading and text rules do not reach the dialog. */}
      {confirming && (
        <DeleteDialog
          tournamentId={tournamentId}
          onCancel={() => {
            setConfirming(false);
            opener.current?.focus();
          }}
          onDone={() => {
            setConfirming(false);
            queryClient.setQueryData<SavedDiplomaTemplate | null>(key, null);
            resetUpload();
            setReplacing(false);
            setNotice(t('diplomaTemplate.removedNow'));
            refocus();
          }}
          onRefresh={() => void queryClient.invalidateQueries({ queryKey: key })}
        />
      )}
    </>
  );
}

/** One place's file: the picker of the players import, the chosen file's name and the refusal of that file. */
function UploadSlot({
  place,
  file,
  error,
  disabled,
  onChoose,
}: {
  place: DiplomaPlace;
  file: File | undefined;
  error: string | undefined;
  disabled: boolean;
  onChoose: (file: File | undefined) => void;
}) {
  const { t } = useTranslation('exports-screen');
  const placeName = t(`diplomaTemplate.places.${place}`);
  const errorId = `diploma-slot-${place}-error`;
  return (
    <div className="exports-diploma-slot" role="group" aria-label={placeName}>
      <strong>{placeName}</strong>
      <div className="admin-import-file">
        <label className="admin-secondary-button">
          {file ? t('diplomaTemplate.change') : t('diplomaTemplate.choose')}
          <input
            type="file"
            accept={DIPLOMA_ACCEPT}
            className="sr-only"
            aria-label={t('diplomaTemplate.chooseLabel', { place: placeName })}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            disabled={disabled}
            onChange={(event) => {
              onChoose(event.target.files?.[0]);
              // The same file may be chosen again after a refusal.
              event.target.value = '';
            }}
          />
        </label>
        {file && <span>{file.name}</span>}
      </div>
      {error && (
        <p id={errorId} className="exports-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The confirmation before deleting (ADM-015 item 1), composed from the removal dialog of this screen: what goes, that
 * printing falls back to the built-in layout, that it cannot be undone; the focus starts on Cancel, Tab stays inside,
 * Escape closes it unless the request is on its way. A failure keeps it open with the reason and reads the state again.
 */
function DeleteDialog({
  tournamentId,
  onCancel,
  onDone,
  onRefresh,
}: {
  tournamentId: string;
  onCancel: () => void;
  onDone: () => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation('exports-screen');
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const remove = useMutation({
    mutationFn: () => deleteDiplomaTemplate(queryClient, tournamentId),
    onSuccess: onDone,
    onError: (error) => {
      onRefresh();
      if (isNoAnswer(error) || (error instanceof RpcError && (error.code === 'REQUEST_IN_PROGRESS' || error.status >= 520))) {
        setFailure(t('diplomaTemplate.dialog.noAnswer'));
        return;
      }
      const reason = error instanceof RpcError ? translateErrorCode(error.code) : translateErrorCode('INTERNAL_ERROR');
      setFailure(`${t('diplomaTemplate.dialog.refused')} ${reason}`);
    },
  });
  const busy = remove.isPending;

  useEffect(() => {
    cancel.current?.focus();
  }, []);

  useEffect(() => {
    if (busy) dialog.current?.focus();
    else if (failure) cancel.current?.focus();
  }, [busy, failure]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busy) onCancel();
        return;
      }
      if (event.key !== 'Tab') return;
      const sheet = dialog.current;
      if (!sheet) return;
      const items = Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        sheet.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !(active instanceof Node) || !sheet.contains(active);
      if (event.shiftKey && (active === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  return (
    <div className="admin-dialog-backdrop">
      <section
        ref={dialog}
        tabIndex={-1}
        className="admin-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="diploma-template-delete-title"
        aria-describedby="diploma-template-delete-text"
      >
        <header className="admin-dialog-heading">
          <Trash2 aria-hidden="true" />
          <h2 id="diploma-template-delete-title">{t('diplomaTemplate.dialog.title')}</h2>
          <button
            type="button"
            className="admin-icon-button"
            aria-label={t('diplomaTemplate.dialog.close')}
            onClick={onCancel}
            disabled={busy}
          >
            <X aria-hidden="true" />
          </button>
        </header>
        <div id="diploma-template-delete-text" className="admin-dialog-text">
          <p>{t('diplomaTemplate.dialog.what')}</p>
          <p>{t('diplomaTemplate.dialog.irreversible')}</p>
        </div>
        {failure && (
          <p className="admin-form-error" role="alert">
            {failure}
          </p>
        )}
        <div className="admin-dialog-actions">
          <button type="button" className="admin-secondary-button" ref={cancel} onClick={onCancel} disabled={busy}>
            {t('diplomaTemplate.dialog.cancel')}
          </button>
          <button type="button" className="admin-danger-button" disabled={busy} onClick={() => remove.mutate()}>
            {busy ? t('diplomaTemplate.dialog.submitting') : t('diplomaTemplate.dialog.confirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
