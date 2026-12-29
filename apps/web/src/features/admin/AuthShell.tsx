import './sign-in.css';

import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BrandLogo } from '@/components/BrandLogo';
import { ThemeToggle } from '@/components/ThemeToggle';

/** Page shell shared by the admin sign-in and password reset screens (composed from the prototype's referee PIN screen). */
export function AuthShell({
  kicker,
  title,
  subtitle,
  note,
  children,
}: {
  kicker: string;
  title: string;
  subtitle: string;
  note?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation('admin');
  return (
    <main className="admin-signin">
      <header className="admin-signin-header">
        <Link className="admin-signin-brand" to="/" aria-label={t('signIn.homeLabel')}>
          <BrandLogo className="admin-signin-mark" />
          <span>{t('signIn.brand')}</span>
        </Link>
        <ThemeToggle className="ml-auto" />
      </header>

      <section className="admin-signin-layout">
        <div className="admin-signin-aside">
          <div className="admin-signin-kicker">{kicker}</div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
          {note && (
            <div className="admin-signin-note">
              <ShieldCheck aria-hidden="true" />
              <span>{note}</span>
            </div>
          )}
        </div>
        {children}
      </section>
    </main>
  );
}
