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
 * The admin console uses it too (ADM-020 item 4): `menuOnly` entries stand in the "Menu" only (the console's sign-out
 * is its own button on a wide screen), and `label` names the links.
 * Entries take the `sign-in-link` class. No v0 design: small muted text links in the header's secondary text, and a
 * panel in the theme's surface and border variables (ADR 0015).
 */
export function HeaderMenu({ children, signOuts, menuOnly, label }: { children: ReactNode; signOuts?: ReactNode; menuOnly?: ReactNode; label?: string }) {
  const { t } = useTranslation('common');
  const linksLabel = label ?? t('header.label');
  const row = useRef<HTMLElement>(null);
  const signOutPicked = useRef(false);
  const hasSignOuts = Boolean(signOuts);
  useLayoutEffect(() => {
    // The last sign-out took its own menu away: a keyboard user continues from the link before it.
    if (!hasSignOuts && signOutPicked.current && document.activeElement === document.body) row.current?.querySelector<HTMLElement>(':scope > a:last-of-type')?.focus();
    signOutPicked.current = false;
  }, [hasSignOuts]);
  return (
    <>
      <nav ref={row} className="sign-in-links sign-in-links-wide" aria-label={linksLabel}>
        {children}
        {signOuts && (
          <span
            className="contents"
            onClick={() => (signOutPicked.current = true)}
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
          /* Icon-only on a narrow phone header; the name stays for screen readers (and shows from 430 px). */
          <summary className="sign-in-link sign-in-summary" aria-label={t('header.menu')}>
            <Menu aria-hidden="true" />
            <span className="sign-in-summary-text">{t('header.menu')}</span>
            <ChevronDown aria-hidden="true" className="sign-in-chevron" />
          </summary>
        }
      >
        <nav className="sign-in-menu-list" aria-label={linksLabel}>
          {children}
          {menuOnly}
          {signOuts}
        </nav>
      </Disclosure>
    </>
  );
}
