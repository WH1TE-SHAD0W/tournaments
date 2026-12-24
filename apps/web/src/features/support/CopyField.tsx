import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** How long the copy stays confirmed. */
const CONFIRM_MS = 2500;

/**
 * One detail of the bank transfer with its "Kopírovať" button (SPN-012 item 3). When the browser refuses the
 * clipboard, a line says so and the text stays selectable by hand.
 */
export function CopyField({ label, shown, copied, what }: { label: string; shown: string; copied: string; what: 'recipient' | 'iban' }) {
  const { t } = useTranslation('sponsors');
  const [state, setState] = useState<'idle' | 'done' | 'refused'>('idle');

  useEffect(() => {
    if (state !== 'done') return;
    const timer = window.setTimeout(() => setState('idle'), CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(copied);
      setState('done');
    } catch {
      setState('refused');
    }
  }

  return (
    <div className="support-field">
      <dt>{label}</dt>
      <dd>
        <span className="support-value">{shown}</span>
        <button type="button" className="support-copy" onClick={copy} aria-label={t(`support.copyLabel.${what}`)}>
          {state === 'done' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {state === 'done' ? t('support.copied') : t('support.copy')}
        </button>
        {/* The button already shows the confirmation; the line says it to a screen reader, and shows a refusal. */}
        <p className={state === 'done' ? 'sr-only' : 'support-status'} role="status">
          {state === 'done' ? t('support.copied') : state === 'refused' ? t('support.copyFailed') : ''}
        </p>
      </dd>
    </div>
  );
}
