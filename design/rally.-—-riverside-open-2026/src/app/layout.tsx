import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'RALLY. — Riverside Open 2026',
  description:
    'Registrácia hráčov na stolnotenisový turnaj Riverside Open 2026. Registrácia ešte nie je spustená.',
  openGraph: {
    title: 'RALLY. — Riverside Open 2026',
    description:
      'Registrácia hráčov na stolnotenisový turnaj Riverside Open 2026. Registrácia ešte nie je spustená.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'RALLY. — Riverside Open 2026',
    description:
      'Registrácia hráčov na stolnotenisový turnaj Riverside Open 2026. Registrácia ešte nie je spustená.',
  },
};

export const viewport: Viewport = {
  themeColor: '#0B0C0E',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="sk" className="dark">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700&family=JetBrains+Mono:wght@500;600;700&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-dvh bg-[#0B0C0E] text-[#F8FAFC] flex flex-col selection:bg-[#FF5A00]/25 selection:text-white">
        {children}
      </body>
    </html>
  );
}
