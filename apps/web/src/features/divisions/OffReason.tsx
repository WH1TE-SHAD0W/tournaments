import { useState, type ReactNode } from 'react';

/**
 * A small bubble that says why a card's quick action is off (#1211). The button inside stays focusable and hoverable
 * (it is `aria-disabled`, not `disabled`, which gets no pointer events in Chromium and WebKit), so the bubble shows on
 * hover and on keyboard focus; Escape hides it until the pointer or focus leaves (WCAG 1.4.13). The bubble is the
 * button's `aria-describedby` target. With no reason, the button is rendered as it is and no bubble exists.
 */
export function OffReason({ tipId, reason, children }: { tipId: string; reason: string | null; children: ReactNode }) {
  const [dismissed, setDismissed] = useState(false);
  if (reason === null) return <>{children}</>;
  return (
    <span
      className="admin-off-reason"
      data-dismissed={dismissed ? 'true' : undefined}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setDismissed(true);
      }}
      onMouseLeave={() => setDismissed(false)}
      onBlur={() => setDismissed(false)}
    >
      {children}
      <span id={tipId} role="tooltip" className="admin-off-reason-tip">
        {reason}
      </span>
    </span>
  );
}
