import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { RpcError } from '@/lib/rpc';
import { BuffetPlayerDialog } from './BuffetPlayerDialog';
import { BuffetScanner } from './BuffetScanner';
import { BuffetShell } from './BuffetShell';
import { BuffetSignIn } from './BuffetSignIn';
import { BuffetTable } from './BuffetTable';
import { buffetKeys, fetchBuffetSession, signOutBuffet } from './buffet-api';

/**
 * `/t/<id>/buffet` (BUF-004 to BUF-006, PLT-014 item 1): the PIN screen without a buffet session of this tournament,
 * the table with one. A session that ends (the PIN changed, BUF-002 item 2; another role signed in, BUF-011) sends the
 * page back to the PIN screen and says so.
 */
export function BuffetPage({ tournamentId }: { tournamentId: string }) {
  const { t } = useTranslation('buffet');
  const { t: tc } = useTranslation('common');
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanUnavailable, setScanUnavailable] = useState(false);
  const session = useQuery({
    queryKey: buffetKeys.session(tournamentId),
    queryFn: () => fetchBuffetSession(tournamentId),
    retry: false,
    refetchOnWindowFocus: true,
  });

  const signedOut = session.error instanceof RpcError && session.error.status === 401;
  const sessionEnded = useCallback(() => {
    setOpen(null);
    setScanning(false);
    setEnded(true);
    queryClient.removeQueries({ queryKey: buffetKeys.all(tournamentId) });
    void queryClient.invalidateQueries({ queryKey: buffetKeys.session(tournamentId) });
  }, [queryClient, tournamentId]);

  // Both sign-outs of this page end here: the table's button and the header's entry (DSH-015 item 4).
  const signedOutHere = useCallback(async () => {
    setOpen(null);
    setScanning(false);
    setEnded(false);
    setSignOutFailed(false);
    // The session is asked again: without one it is the PIN screen, and the table is gone before its rows are dropped.
    await queryClient.resetQueries({ queryKey: buffetKeys.session(tournamentId) });
    queryClient.removeQueries({ queryKey: buffetKeys.all(tournamentId), type: 'inactive' });
  }, [queryClient, tournamentId]);

  return (
    <BuffetShell tournamentId={tournamentId} signedIn={session.isSuccess} onSignedOut={signedOutHere}>
      {session.isPending && <p role="status" className="text-sm text-muted-foreground">{t('session.checking')}</p>}
      {(signedOut || (session.isError && !signedOut)) && (
        <BuffetSignIn
          tournamentId={tournamentId}
          ended={ended}
          onSignedIn={() => {
            setEnded(false);
            void queryClient.invalidateQueries({ queryKey: buffetKeys.all(tournamentId) });
          }}
        />
      )}
      {session.isSuccess && (
        <>
          {signOutFailed && <p role="alert" className="text-sm text-[color:var(--danger)]">{tc('header.signOutFailed')}</p>}
          <BuffetTable
            tournamentId={tournamentId}
            serverName={session.data.name}
            onOpen={setOpen}
            onScan={() => {
              setScanUnavailable(false);
              setScanning(true);
            }}
            scanUnavailable={scanUnavailable}
            onSessionEnded={sessionEnded}
            onSignOut={() => {
              setSignOutFailed(false);
              // A failed sign-out changes nothing: the session is still there, so the table must not look signed out.
              signOutBuffet(tournamentId).then(signedOutHere, () => setSignOutFailed(true));
            }}
          />
          {scanning && (
            <BuffetScanner
              tournamentId={tournamentId}
              onFound={(id) => {
                setScanning(false);
                setOpen(id);
              }}
              onUnavailable={() => {
                setScanning(false);
                setScanUnavailable(true);
              }}
              onClose={() => setScanning(false)}
              onSessionEnded={sessionEnded}
            />
          )}
          {open && <BuffetPlayerDialog tournamentId={tournamentId} playerId={open} onClose={() => setOpen(null)} onSessionEnded={sessionEnded} />}
        </>
      )}
    </BuffetShell>
  );
}
