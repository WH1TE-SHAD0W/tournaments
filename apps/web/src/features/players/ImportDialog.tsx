import { playerNameText } from '@/lib/player-name';
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileUp, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { isNoAnswer, RpcError, RpcNetworkError } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { executeImport, previewImport, type ImportInput, type ImportPreviewRow, type ImportResult } from './import-api';
import { checkImportText, decodeImportBytes, importCounts, IMPORT_MAX_FILE_BYTES, IMPORT_MAX_ROWS, type ImportTextFailure } from './import-model';
import { memberStateOf, type AdminPlayer } from './players-api';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/** A preview answer and the exact input it classified: it can be saved only while the input is still the same. */
interface Preview {
  input: ImportInput;
  rows: ImportPreviewRow[];
}

/** The saved import's answer and the screen's own text for it. */
interface Saved {
  result: ImportResult;
}

/**
 * The import dialog (REG-007 AC2, #373): the admin pastes a list or chooses a CSV or text file, sees the preview of every
 * row, then confirms the save. Nothing is saved before the confirmation; the server classifies the rows again on save, so
 * the answer of the save is the truth. The text lives in this dialog only: it is never stored, logged or put in a URL. A
 * saved import is refused again if the text changes; a lost answer is sent again with the same request id (the RPC client
 * keeps it for the same body), so the server imports once. Closing with a text typed or a preview shown asks first.
 */
export function ImportDialog({ players, onClose, onSaved }: { players: readonly AdminPlayer[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [parentConfirmed, setParentConfirmed] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [askClose, setAskClose] = useState(false);
  /** Set when the save's answer was lost: the import may be saved already, and the lists are read again. */
  const [unknownSave, setUnknownSave] = useState(false);
  const stayButton = useRef<HTMLButtonElement>(null);

  /** What the admin sees when the text cannot be read. */
  function textFailureText(failure: ImportTextFailure): string {
    if (failure === 'empty') return t('import.file.empty');
    if (failure === 'tooLarge') return t('import.file.tooLarge');
    return t('import.file.binary');
  }

  const current: ImportInput = { content: text, parentConfirmed };
  // The preview counts only while the text and the checkbox are the ones it classified.
  const fresh = preview !== null && preview.input.content === text && preview.input.parentConfirmed === parentConfirmed;
  const shown = fresh ? preview : null;
  const counts = shown ? importCounts(shown.rows) : null;
  const canSave = counts !== null && counts.importable > 0 && !saving;
  const dirty = text.trim() !== '' && saved === null;

  // REG-007 AC2: the focus starts on the dialog's heading; Escape and Tab are read at the document.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  // The ask-close prompt takes the focus on its safe default, "Zostať".
  useEffect(() => {
    if (askClose) stayButton.current?.focus();
  }, [askClose]);

  function requestClose() {
    if (saving) return;
    if (askClose) {
      setAskClose(false);
      return;
    }
    if (dirty) {
      setAskClose(true);
      return;
    }
    onClose();
  }

  // Bound at commit (layout effect), so a key pressed right after a render never runs the previous render's handler.
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        requestClose();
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
  });

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    // A file this large is refused before it is read (the text limit is 100,000 characters; 400,000 bytes covers any encoding).
    if (file.size > IMPORT_MAX_FILE_BYTES) {
      setFileError(textFailureText('tooLarge'));
      return;
    }
    const decoded = decodeImportBytes(new Uint8Array(await file.arrayBuffer()));
    if (!decoded.ok) {
      setFileError(textFailureText(decoded.failure));
      return;
    }
    setFileError(null);
    setText(decoded.text);
    setFileName(file.name);
    setConfirming(false);
    setSaveError(null);
  }

  function editText(value: string) {
    setText(value);
    setFileName(null);
    setConfirming(false);
    setSaveError(null);
    setSaved(null);
  }

  async function runPreview() {
    const failure = checkImportText(text);
    if (failure) {
      setPreviewError(textFailureText(failure));
      return;
    }
    const input = current;
    setPreviewing(true);
    setPreviewError(null);
    setConfirming(false);
    try {
      const rows = await adminRequest(queryClient, () => previewImport(input));
      setPreview({ input, rows });
    } catch (error) {
      setPreview(null);
      setPreviewError(errorText(error));
    } finally {
      setPreviewing(false);
    }
  }

  async function runSave() {
    if (!shown) return;
    const input = shown.input;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await adminRequest(queryClient, () => executeImport(input));
      // The import is saved: the text is not saved again by a second click, and the lists are read again.
      setSaved({ result });
      setPreview(null);
      setConfirming(false);
      onSaved();
    } catch (error) {
      setSaveError(errorText(error, true));
      if (outcomeUnknown(error)) {
        // No answer: the import may be saved already, so the lists are read again and closing says so.
        setUnknownSave(true);
        onSaved();
      }
    } finally {
      setSaving(false);
    }
  }

  /** An answer that does not say whether the import was saved: no answer, or a request still running or a gateway failure. */
  function outcomeUnknown(error: unknown): boolean {
    if (isNoAnswer(error)) return true;
    if (!(error instanceof RpcError)) return false;
    return error.code === 'REQUEST_IN_PROGRESS' || error.code === 'CONFLICT' || error.status >= 520;
  }

  /** The server's words for a refusal or a lost answer. A lost answer says it is not known whether the import was saved. */
  function errorText(error: unknown, isSave = false): string {
    if (error instanceof RpcNetworkError) return isSave ? t('import.result.unknown') : t('states.error.network');
    if (error instanceof RpcError) {
      if (error.code === 'VALIDATION_ERROR' && error.field === 'content') return t('import.file.rows', { max: IMPORT_MAX_ROWS });
      return translateErrorCode(error.code);
    }
    return t('states.error.general');
  }

  function playerName(id: string): string | null {
    const match = players.find((player) => player.id === id);
    return match ? playerNameText(match) : null;
  }

  /** The Slovak words of a row's reason code; a code this screen does not know says the row cannot be imported. */
  function reasonLabel(code: string | undefined): string {
    switch (code) {
      case 'MISSING_FIELDS': return t('import.reason.MISSING_FIELDS');
      case 'NAME_INVALID': return t('import.reason.NAME_INVALID');
      case 'AGE_INVALID': return t('import.reason.AGE_INVALID');
      case 'SEX_INVALID': return t('import.reason.SEX_INVALID');
      case 'CLUB_INVALID': return t('import.reason.CLUB_INVALID');
      case 'NICKNAME_INVALID': return t('import.reason.NICKNAME_INVALID');
      case 'NICKNAME_TAKEN': return t('import.reason.NICKNAME_TAKEN');
      case 'PARENT_CONFIRMATION_REQUIRED': return t('import.reason.PARENT_CONFIRMATION_REQUIRED');
      case 'REGISTRATION_FULL': return t('import.reason.REGISTRATION_FULL');
      default: return t('import.reason.INVALID_ROW');
    }
  }

  /** The sex as the list shows it: the word for a valid value; the typed text only for a row that is refused. */
  function sexText(row: ImportPreviewRow): string {
    if (row.status !== 'invalid' && (row.sex === 'M' || row.sex === 'F' || row.sex === 'other')) return t(`sex.${row.sex}`);
    return row.sex ?? t('import.empty');
  }

  function reasonText(row: ImportPreviewRow): string {
    if (row.status === 'valid') return t('import.status.valid');
    if (row.status === 'invalid') return reasonLabel(row.reason);
    if (row.matchesPlayerId) {
      const name = playerName(row.matchesPlayerId);
      return name ? t('import.reason.duplicateOfPlayer', { name }) : t('import.reason.duplicateOfUnknownPlayer');
    }
    return t('import.reason.duplicateOfRow', { row: row.matchesRowNumber ?? 0 });
  }

  return (
    <div className="admin-dialog-backdrop">
      <section ref={dialog} tabIndex={-1} className="admin-dialog admin-import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title" aria-describedby="import-intro">
        <header className="admin-dialog-heading">
          <FileUp aria-hidden="true" />
          <h2 id="import-title" ref={heading} tabIndex={-1}>
            {t('import.title')}
          </h2>
          <button type="button" className="admin-icon-button" aria-label={t('form.close')} onClick={requestClose} disabled={saving}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div className="admin-dialog-text">
          <p id="import-intro">{t('import.intro')}</p>

          {askClose && (
            <div className="admin-import-ask" role="alertdialog" aria-label={t('import.askClose.title')}>
              <p>{unknownSave ? t('import.askClose.unknown') : t('import.askClose.text')}</p>
              <div className="admin-dialog-actions">
                <button type="button" className="admin-secondary-button" ref={stayButton} onClick={() => setAskClose(false)}>
                  {t('import.askClose.stay')}
                </button>
                <button type="button" className="admin-primary-button" onClick={onClose}>
                  {t('import.askClose.leave')}
                </button>
              </div>
            </div>
          )}

          {saved === null && (
            <>
              <label className="admin-field">
                <span>{t('import.text.label')}</span>
                <textarea
                  rows={6}
                  value={text}
                  placeholder={t('import.text.placeholder')}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) => editText(event.target.value)}
                  disabled={saving}
                />
              </label>
              <div className="admin-import-file">
                <label className="admin-secondary-button">
                  {t('import.file.choose')}
                  <input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" className="sr-only" onChange={(event) => void chooseFile(event)} disabled={saving} />
                </label>
                {fileName && <span>{t('import.file.chosen', { name: fileName })}</span>}
              </div>
              {fileError && (
                <p className="admin-form-error" role="alert">
                  {fileError}
                </p>
              )}
              <label className="admin-import-consent">
                <input type="checkbox" checked={parentConfirmed} onChange={(event) => setParentConfirmed(event.target.checked)} disabled={saving} />
                <span>{counts ? t('import.consent.withCount', { count: counts.underSixteen }) : t('import.consent.label')}</span>
              </label>
              <p className="admin-review-quiet">{t('import.consent.hint')}</p>
              {previewError && (
                <p className="admin-form-error" role="alert">
                  {previewError}
                </p>
              )}
              <div className="admin-dialog-actions">
                <button type="button" className="admin-primary-button" onClick={() => void runPreview()} disabled={previewing || saving || text.trim() === ''}>
                  {previewing ? t('import.preview.loading') : t('import.preview.button')}
                </button>
              </div>
            </>
          )}

          {shown && counts && (
            <section className="admin-import-preview" aria-label={t('import.preview.region')} aria-live="polite">
              <p className="admin-import-counts">
                {t('import.counts', { total: counts.total, valid: counts.valid, duplicate: counts.duplicate, invalid: counts.invalid, importable: counts.importable })}
              </p>
              <div className="admin-import-table-wrap" role="region" tabIndex={0} aria-label={t('import.preview.table')}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('import.columns.row')}</th>
                      <th scope="col">{t('import.columns.name')}</th>
                      <th scope="col">{t('import.columns.nickname')}</th>
                      <th scope="col">{t('import.columns.age')}</th>
                      <th scope="col">{t('import.columns.sex')}</th>
                      <th scope="col">{t('import.columns.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.rows.map((row) => (
                      <tr key={row.rowNumber} data-status={row.status}>
                        <td>{row.rowNumber}</td>
                        <td className="admin-import-name">
                          {row.name || t('import.empty')}
                          {/* ADM-019 item 2, ADM-022 item 7: the fourth cell said "áno" or "sstz": the state this player is imported with. */}
                          {memberStateOf(row) !== 'off' && <span className="admin-club-badge">{t(`state.${memberStateOf(row)}`)}</span>}
                        </td>
                        {/* REG-007 item 6: the fifth cell; the player is then public under it. */}
                        <td className="admin-import-name">{row.nickname || t('import.empty')}</td>
                        <td>{row.age ?? row.ageText ?? t('import.empty')}</td>
                        <td>{sexText(row)}</td>
                        <td>
                          <span className={row.status === 'invalid' ? 'admin-form-error' : undefined}>{reasonText(row)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {confirming ? (
                <div className="admin-import-ask" role="group" aria-label={t('import.confirm.title')}>
                  <p>{t('import.confirm.adds', { count: counts.importable })}</p>
                  {counts.duplicate > 0 && <p>{t('import.confirm.duplicates', { count: counts.duplicate })}</p>}
                  <p>{counts.invalid > 0 ? t('import.confirm.skips', { count: counts.invalid }) : t('import.confirm.skipsNone')}</p>
                  <p>{t('import.confirm.full')}</p>
                  {saveError && (
                    <p className="admin-form-error" role="alert">
                      {saveError}
                    </p>
                  )}
                  <div className="admin-dialog-actions">
                    <button type="button" className="admin-secondary-button" onClick={() => setConfirming(false)} disabled={saving}>
                      {t('import.confirm.back')}
                    </button>
                    <button type="button" className="admin-primary-button" onClick={() => void runSave()} disabled={saving}>
                      {saving ? t('import.confirm.saving') : saveError ? t('import.confirm.retry') : t('import.confirm.save', { count: counts.importable })}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="admin-dialog-actions">
                  <button type="button" className="admin-primary-button" onClick={() => setConfirming(true)} disabled={!canSave}>
                    {t('import.confirm.open')}
                  </button>
                </div>
              )}
            </section>
          )}

          {saved && (
            <section className="admin-import-result" aria-live="polite" aria-label={t('import.result.region')}>
              <p>
                {t('import.result.summary', {
                  imported: saved.result.importedCount,
                  duplicate: saved.result.duplicateCount,
                  waitlisted: saved.result.waitlistedCount,
                  skipped: saved.result.errors.length,
                })}
              </p>
              {saved.result.errors.length > 0 && (
                <ul className="admin-import-skipped">
                  {saved.result.errors.map((error) => (
                    <li key={error.rowNumber}>{t('import.result.skippedRow', { row: error.rowNumber, reason: reasonLabel(error.reason) })}</li>
                  ))}
                </ul>
              )}
              <div className="admin-dialog-actions">
                <button type="button" className="admin-primary-button" onClick={onClose}>
                  {t('import.result.close')}
                </button>
              </div>
            </section>
          )}
        </div>
      </section>
    </div>
  );
}
