import './sign-in-links.css';
import { useRef, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Menu } from 'lucide-react';

/**
 * The header's quiet links (DSH-012 items 1 and 2): a row on a wide screen, and one "Menu" (a native disclosure, so it
 * works with keyboard and screen readers) below 1200 px, where the row would not fit beside the tabs and the live
 * badge. CSS shows one of the two. The menu closes when an entry is picked or on Escape. Entries take the
 * `sign-in-link` class. No v0 design: small muted text links in the header's secondary text, and a panel in the
 * theme's surface and border variables (ADR 0015).
 */
export function HeaderMenu({ children }: { children: ReactNode }) {
  const { t } = useTranslation('common');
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
    <>
      <nav className="sign-in-links sign-in-links-wide" aria-label={t('header.label')}>
        {children}
      </nav>
      <details
        ref={menu}
        className="sign-in-menu"
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !menu.current?.open) return;
          menu.current.open = false;
          menu.current.querySelector('summary')?.focus();
        }}
      >
        {/* Icon-only on a narrow phone header; the name stays for screen readers (and shows from 400 px). */}
        <summary className="sign-in-link sign-in-summary" aria-label={t('header.menu')}>
          <Menu aria-hidden="true" />
          <span className="sign-in-summary-text">{t('header.menu')}</span>
          <ChevronDown aria-hidden="true" className="sign-in-chevron" />
        </summary>
        <nav className="sign-in-menu-list" aria-label={t('header.label')} onClick={closeOnPick}>
          {children}
        </nav>
      </details>
    </>
  );
}
