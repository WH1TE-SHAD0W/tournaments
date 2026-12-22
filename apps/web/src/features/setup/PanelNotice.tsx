import './panel-notice.css';

import { useEffect } from 'react';
import { CircleAlert } from 'lucide-react';
import type { ShownNotice } from './panel-notice';

/** How long a confirmation stays; panel-notice.css fades it out in the last 300 ms. */
const STATUS_MS = 6000;

/**
 * The result of a panel's save, inside that panel by its save button (ADM-002 item 1 Default), in the console's `admin-notice`
 * box. It never takes the focus and never scrolls the page. The `role="status"` region is always in the document, so a
 * screen reader hears a confirmation put into it. A confirmation goes away by itself; an error stays until the next action.
 */
export function PanelNotice({ notice, onDone }: { notice: ShownNotice; onDone: () => void }) {
  const confirmation = notice?.tone === 'status' ? notice : null;
  const failure = notice !== null && notice.tone !== 'status' ? notice : null;

  useEffect(() => {
    if (!confirmation) return;
    const timer = setTimeout(onDone, STATUS_MS);
    return () => clearTimeout(timer);
    // The id is the notice: a new result starts a new timer, a re-render does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmation?.id]);

  return (
    <>
      <div className="setup-panel-status" role="status">
        {confirmation && (
          <p key={confirmation.id} className="admin-notice setup-panel-confirmation">
            {confirmation.text}
          </p>
        )}
      </div>
      {failure && (
        <p key={failure.id} className="admin-notice admin-notice-error" role="alert">
          {failure.tone === 'stale' && <CircleAlert aria-hidden="true" />}
          {failure.text}
        </p>
      )}
    </>
  );
}
