import { useTranslation } from 'react-i18next';
import { useLiveConnection } from '@/lib/live';

/**
 * The one place that shows the state of the live connection (DSH-001 item 2). It reads
 * `useLiveConnection()`: connected, offline (a socket is wanted but there is none) or nothing while no
 * live data is on screen. The offline badge with the time (#295) and the polling (#294) build on this.
 */
export function ConnectionBadge() {
  const { t } = useTranslation('dashboard');
  const { connected, wanted } = useLiveConnection();
  const state = connected ? 'connected' : wanted ? 'offline' : 'idle';
  return (
    <span className="sync-state" data-state={state} role="status" aria-live="polite">
      <span className="sync-dot" aria-hidden="true" />
      {state === 'idle' ? '' : t(`connection.${state}`)}
    </span>
  );
}
