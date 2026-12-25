import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, Link2, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { buildPersonalLink } from '@/lib/personal-link';
import { playerNameText } from '@/lib/player-name';
import { RpcError, isUnanswered } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { renewPersonalLink, type AdminPlayer, type PersonalLink } from './players-api';

/** A link to show once: whose it is and what made it; a null token means its first answer was lost (REG-007 item 11). */
export type ShownLink = PersonalLink & { name: string; after: 'add' | 'renew' };

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/** The console's dialog shell, as in `WithdrawDialog`: the focus starts on `first`, Tab stays inside, Escape closes unless busy. */
function DialogShell({ title, busy, first, onClose, children }: { title: string; busy: boolean; first: RefObject<HTMLButtonElement | null>; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation('players');
  const dialog = useRef<HTMLElement>(null);

  // While a request runs every button is off, so the dialog itself holds the focus; afterwards a button gets it back.
  useEffect(() => {
    (busy ? dialog : first).current?.focus();
  }, [busy, first]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busy) onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialog.current) return;
      const items = Array.from(dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      const active = document.activeElement;
      const outside = !dialog.current.contains(active);
      const edge = event.shiftKey ? items[0] : items[items.length - 1];
      if (items.length > 0 && active !== edge && !outside) return;
      event.preventDefault();
      (items.length === 0 ? dialog.current : event.shiftKey ? items[items.length - 1] : items[0]).focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  return (
    <div className="admin-dialog-backdrop">
      <section ref={dialog} tabIndex={-1} className="admin-dialog admin-link-dialog" role="dialog" aria-modal="true" aria-labelledby="personal-link-title" aria-describedby="personal-link-text">
        <header className="admin-dialog-heading">
          <Link2 aria-hidden="true" />
          <h2 id="personal-link-title">{title}</h2>
          <button type="button" className="admin-icon-button" aria-label={t('link.close')} onClick={onClose} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

/**
 * "Nový odkaz" asks first (REG-007 item 9): the old link stops working. A lost answer keeps the dialog open; the same
 * request sent again keeps its request id, so the server makes one link and answers the repeat without it (item 11).
 */
export function NewLinkDialog({
  player,
  onCancel,
  onDone,
}: {
  player: AdminPlayer;
  onCancel: () => void;
  /** The link to show, or null when the player is no longer in the tournament. */
  onDone: (link: ShownLink | null) => void;
}) {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const cancel = useRef<HTMLButtonElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const name = playerNameText(player);
  /** A double tap is one request: its repeat would be answered without the link and hide the one just shown. */
  const inFlight = useRef(false);
  /** An earlier attempt got no answer: it may have made the link, so a later refusal cannot say that the old one works. */
  const unsure = useRef(false);

  const renew = useMutation({
    gcTime: 0, // the answer holds the link: not kept after the dialog has closed (REG-007 item 8)
    mutationFn: () => adminRequest(queryClient, () => renewPersonalLink(player.id)),
    onMutate: () => setFailure(null),
    onSuccess: (link) => onDone({ ...link, name, after: 'renew' }),
    onError: (error) => {
      if (error instanceof RpcError && error.code === 'NOT_FOUND') onDone(null);
      // CONFLICT: the stored reply cannot be read, so the first request may have made the link already.
      else if (unsure.current || isUnanswered(error) || !(error instanceof RpcError) || error.code === 'CONFLICT') {
        unsure.current = true;
        setFailure(t('link.noAnswer'));
      } else setFailure(`${t('link.refused')} ${translateErrorCode(error.code)}`);
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const busy = renew.isPending;

  function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    renew.mutate();
  }

  return (
    <DialogShell title={t('link.confirm.title', { name })} busy={busy} first={cancel} onClose={onCancel}>
      <div id="personal-link-text" className="admin-dialog-text">
        <p>{t('link.confirm.text')}</p>
      </div>
      {failure && (
        <p className="admin-form-error" role="alert">
          {failure}
        </p>
      )}
      <div className="admin-dialog-actions">
        <button type="button" className="admin-secondary-button" ref={cancel} onClick={onCancel} disabled={busy}>
          {t('link.confirm.cancel')}
        </button>
        <button type="button" className="admin-primary-button" onClick={submit} disabled={busy}>
          {busy ? t('link.confirm.submitting') : t('link.confirm.submit')}
        </button>
      </div>
    </DialogShell>
  );
}

/**
 * The player's personal link, once (REG-007 item 8): text, QR code and a copy button, the parts of the registration's
 * confirmation page. The link lives only in this dialog's props: never in the browser's storage or the address.
 */
export function PersonalLinkDialog({ link, onClose }: { link: ShownLink; onClose: () => void }) {
  const { t } = useTranslation('players');
  const done = useRef<HTMLButtonElement>(null);
  const [copy, setCopy] = useState<'copied' | 'failed' | null>(null);
  const url = link.token === null ? null : `${window.location.origin}${buildPersonalLink(link.token, link.tournamentId)}`;

  async function copyLink(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  }

  return (
    <DialogShell title={t('link.shown.title', { name: link.name })} busy={false} first={done} onClose={onClose}>
      <div id="personal-link-text" className="admin-dialog-text">
        <p>{url === null ? t(`link.lost.${link.after}`) : t('link.shown.onlyNow')}</p>
      </div>
      {url !== null && (
        <>
          <div className="self-center rounded-xl border bg-white p-2">
            <QRCodeSVG value={url} size={190} level="M" includeMargin bgColor="#FFFFFF" fgColor="#0B0B10" role="img" aria-label={t('link.shown.qr')} />
          </div>
          <div className="admin-link-text">
            <span>{t('link.shown.linkLabel')}</span>
            <code>{url}</code>
          </div>
          {copy && (
            <p className={copy === 'failed' ? 'admin-form-error' : 'admin-link-copied'} role={copy === 'failed' ? 'alert' : 'status'}>
              {t(copy === 'failed' ? 'link.shown.copyFailed' : 'link.shown.copied')}
            </p>
          )}
        </>
      )}
      <div className="admin-dialog-actions">
        {url !== null && (
          <button type="button" className="admin-secondary-button" onClick={() => void copyLink(url)}>
            <Copy aria-hidden="true" />
            {t('link.shown.copy')}
          </button>
        )}
        <button type="button" className="admin-primary-button" ref={done} onClick={onClose}>
          {t('link.shown.done')}
        </button>
      </div>
    </DialogShell>
  );
}
