import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatIban } from '@tournaments/rules';
import type { PublicTournamentInfo } from '../dashboard/useTournament';
import { PayQr } from '../support/PayQr';
import { TV_LAYOUT_QUERY } from './TvFit';

/** The code's size with its white margin: at least 480 px without it for every text a code can carry (SPN-013 item 2). */
export const TV_QR_SIZE = 600;

/** The organiser's text takes at most this many lines (SPN-013 Default). */
const TEXT_LINES = 2;

/**
 * The support page of the TV rotation (SPN-013): the bank-transfer QR code, large and centred, with the caption, the
 * recipient and the IBAN under it. The organiser's text stands above the code and is left out, never cut, when it needs
 * more than two lines or the page would not fit its room, so the code never gets smaller for it.
 */
export function TvSupport({ support, tournamentName }: { support: NonNullable<PublicTournamentInfo['support']>; tournamentName: string }) {
  const { t } = useTranslation('sponsors');
  const page = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLParagraphElement>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const root = page.current;
    const line = text.current;
    const room = root?.closest<HTMLElement>('.tv-fit');
    if (!root || !line || !room || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      // Below the TV layout the page scrolls, so only the two lines count.
      const tvLayout = typeof window.matchMedia !== 'function' || window.matchMedia(TV_LAYOUT_QUERY).matches;
      const lineHeight = parseFloat(getComputedStyle(line).lineHeight) || 0;
      const withinLines = lineHeight === 0 || line.scrollHeight <= lineHeight * TEXT_LINES + 1;
      // The page's height without the text, plus the text's own, so the answer does not depend on whether it is shown.
      const shown = root.dataset.text !== 'off';
      const own = line.offsetHeight + (parseFloat(getComputedStyle(line).marginBottom) || 0);
      const height = root.offsetHeight + (shown ? 0 : own);
      setFits(withinLines && (!tvLayout || height <= room.clientHeight));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(room);
    observer.observe(root);
    measure();
    return () => observer.disconnect();
  }, [support]);
  return (
    <div ref={page} className="tv-support" data-text={fits ? 'on' : 'off'}>
      {support.text && (
        <p ref={text} className="tv-support-text" aria-hidden={fits ? undefined : true}>
          {support.text}
        </p>
      )}
      <PayQr
        iban={support.iban}
        recipient={support.recipient}
        note={t('support.note', { name: tournamentName })}
        size={TV_QR_SIZE}
        label={t('support.qrLabel')}
      />
      <p className="tv-support-scan">{t('support.scan')}</p>
      <strong className="tv-support-recipient">{support.recipient}</strong>
      <span className="tv-support-iban">{formatIban(support.iban)}</span>
    </div>
  );
}
