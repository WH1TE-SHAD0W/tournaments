import './sign-in-links.css';
import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Menu } from 'lucide-react';

/**
 * A native disclosure (keyboard and screen readers work) with a panel of entries, closed when an entry is picked or on
 * Escape. `summary` is what stays visible.
 */
function Disclosure({ className, summary, children }: { className: string; summary: ReactNode; children: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const closeOnPick = (event: MouseEvent) => {
    if (!menu.current || !(event.target instanceof Element)) return;
    const picked = event.target.closest('a, button');
    if (!picked) return;
    menu.current.open = false;
    // A link leaves the page; a button stays on it, so the focus goes back to the menu it was picked from.
    if (picked instanceof HTMLButtonElement) menu.current.querySelector('summary')?.focus();
  };
  return (
    <details
      ref={menu}
      className={className}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !menu.current?.open) return;
        menu.current.open = false;
        menu.current.querySelector('summary')?.focus();
      }}
      onClick={closeOnPick}
    >
      {summary}
      {children}
    </details>
  );
}

/**
 * The header's quiet links (DSH-012 items 1 and 2): a row on a wide screen, and one "Menu" below 1200 px, where the row
 * would not fit beside the tabs and the live badge. CSS shows one of the two. `signOuts` are the sign-out entries of a
 * tournament header (DSH-015 item 2): last in the "Menu", and in a small "Odhlásiť sa" menu after the row's links.
 * Entries take the `sign-in-link` class. No v0 design: small muted text links in the header's secondary text, and a
 * panel in the theme's surface and border variables (ADR 0015).
 */
export function HeaderMenu({ children, signOuts }: { children: ReactNode; signOuts?: ReactNode }) {
  const { t } = useTranslation('common');
  const row = useRef<HTMLElement>(null);
  const signOutFocused = useRef(false);
  const hasSignOuts = Boolean(signOuts);
  useLayoutEffect(() => {
    // The last sign-out took its own menu away: a keyboard user continues from the link before it.
    if (!hasSignOuts && signOutFocused.current) row.current?.querySelector<HTMLElement>(':scope > a:last-of-type')?.focus();
    signOutFocused.current = false;
  }, [hasSignOuts]);
  return (
    <>
      <nav ref={row} className="sign-in-links sign-in-links-wide" aria-label={t('header.label')}>
        {children}
        {signOuts && (
          <span
            className="contents"
            onFocus={() => (signOutFocused.current = true)}
            onBlur={(event) => {
              // Removing the focused element is not the user leaving it (some browsers report it as a blur).
              if (event.target.isConnected && event.relatedTarget) signOutFocused.current = false;
            }}
          >
            <Disclosure
              className="sign-out-menu"
              summary={
                <summary className="sign-in-link sign-in-summary">
                  {t('header.signOut')}
                  <ChevronDown aria-hidden="true" className="sign-in-chevron" />
                </summary>
              }
            >
              <div className="sign-out-menu-list">{signOuts}</div>
            </Disclosure>
          </span>
        )}
      </nav>
      <Disclosure
        className="sign-in-menu"
        summary={
          /* Icon-only on a narrow phone header; the name stays for screen readers (and shows from 400 px). */
          <summary className="sign-in-link sign-in-summary" aria-label={t('header.menu')}>
            <Menu aria-hidden="true" />
            <span className="sign-in-summary-text">{t('header.menu')}</span>
            <ChevronDown aria-hidden="true" className="sign-in-chevron" />
          </summary>
        }
      >
        <nav className="sign-in-menu-list" aria-label={t('header.label')}>
          {children}
          {signOuts}
        </nav>
      </Disclosure>
    </>
  );
}
