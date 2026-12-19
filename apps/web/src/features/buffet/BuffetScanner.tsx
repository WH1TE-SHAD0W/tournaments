import '../admin/admin-dialog.css';
import '../dashboard/dashboard.css';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { QrCode, X } from 'lucide-react';
import { RpcError } from '@/lib/rpc';
import { buffetKeys, fetchBuffetPlayer } from './buffet-api';
import { createFrameDecoder, scannedPlayerId, type FrameDecoder } from './qr-decode';

/** How often a camera frame is read while scanning. */
export const SCAN_INTERVAL_MS = 250;

type ScanState = 'starting' | 'scanning' | 'checking' | 'unknown';

/**
 * The buffet's QR scanner (BUF-009): the phone's back camera in the admin dialog frame (ADR 0015). A decoded player id
 * is looked up (BUF-007 item 1) and opens the same popup as a search click; a code that is not a player of this
 * tournament, or not an id at all, says "unknown code" and confirms nothing. No camera, or permission refused: the
 * page shows the search instead (`onUnavailable`). The stream stops whenever the scanner closes (item 5).
 */
export function BuffetScanner({
  tournamentId,
  onFound,
  onUnavailable,
  onClose,
  onSessionEnded,
}: {
  tournamentId: string;
  onFound: (playerId: string) => void;
  onUnavailable: () => void;
  onClose: () => void;
  onSessionEnded: () => void;
}) {
  const { t } = useTranslation('buffet');
  const queryClient = useQueryClient();
  const video = useRef<HTMLVideoElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<ScanState>('starting');
  const paused = useRef(false);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let live = true;

    const stop = () => {
      live = false;
      if (timer !== null) clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };

    const tick = (decode: FrameDecoder) => {
      timer = setTimeout(async () => {
        if (!live) return;
        if (!paused.current && video.current) {
          const text = await decode(video.current).catch(() => null);
          if (live && text !== null) await handle(text);
        }
        if (live) tick(decode);
      }, SCAN_INTERVAL_MS);
    };

    const handle = async (text: string) => {
      const id = scannedPlayerId(text);
      if (!id) {
        setState('unknown');
        return;
      }
      paused.current = true;
      setState('checking');
      try {
        const player = await fetchBuffetPlayer(tournamentId, id);
        if (!live) return;
        queryClient.setQueryData([...buffetKeys.all(tournamentId), 'player', id], player);
        stop();
        onFound(id);
      } catch (error) {
        if (!live) return;
        if (error instanceof RpcError && error.status === 401) {
          stop();
          onSessionEnded();
          return;
        }
        setState('unknown');
        paused.current = false;
      }
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        onUnavailable();
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch {
        if (live) onUnavailable();
        return;
      }
      if (!live) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      if (video.current) {
        video.current.srcObject = stream;
        try {
          await video.current.play();
        } catch {
          // Autoplay of a muted inline video is allowed on phones; a refusal only delays the first frame.
        }
      }
      const decoder = await createFrameDecoder();
      if (!live) return;
      setState('scanning');
      tick(decoder.decode);
    })();

    return stop;
    // The scanner runs once per opening; the callbacks are read when a code is found.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tournamentId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="admin-dialog-backdrop">
      <section role="dialog" aria-modal="true" aria-labelledby="buffet-scan-title" className="admin-dialog">
        <div className="admin-dialog-heading">
          <QrCode aria-hidden="true" style={{ color: 'var(--primary)' }} />
          <h2 id="buffet-scan-title">{t('scan.title')}</h2>
          <button ref={closeButton} type="button" className="icon-button" aria-label={t('scan.close')} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>
        <div className="overflow-hidden rounded-md border border-border bg-background">
          <video ref={video} className="block aspect-square w-full object-cover" muted playsInline aria-label={t('scan.video')} />
        </div>
        <div className="admin-dialog-text">
          <p role={state === 'unknown' ? 'alert' : 'status'} className={state === 'unknown' ? 'admin-form-error' : undefined}>
            {t(`scan.state.${state}`)}
          </p>
        </div>
      </section>
    </div>
  );
}
