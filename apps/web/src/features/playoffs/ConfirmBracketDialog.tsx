import { useTranslation } from 'react-i18next';
import { Trophy } from 'lucide-react';
import { PlayoffsConfirmDialog } from './PlayoffsConfirmDialog';

/** BRK-004 item 3: the in-app confirmation before the bracket is created (the shared playoffs dialog). */
export function ConfirmBracketDialog({
  modeName,
  busy,
  error,
  onCancel,
  onConfirm,
  finalText,
}: {
  modeName: string;
  /** What can no longer change afterwards; a straight division's bracket still takes swaps (BRK-004 item 5). */
  finalText?: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('playoffs');
  return (
    <PlayoffsConfirmDialog
      titleId="bracket-confirm-title"
      icon={<Trophy aria-hidden="true" />}
      title={t('confirm.dialogTitle', { mode: modeName })}
      cancelLabel={t('confirm.cancel')}
      submitLabel={t('confirm.submit')}
      busyLabel={t('confirm.saving')}
      busy={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      <p>{t('confirm.dialogMatches')}</p>
      <p>{finalText ?? t('confirm.dialogFinal')}</p>
    </PlayoffsConfirmDialog>
  );
}
