import { useTournamentId } from "@/lib/tournament-path";
import "./referee.css";
import "./referee-list.css";
import "./referee-polish.css";

import type { ReactNode } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import { SignInLinks } from "../tournament-site/SignInLinks";
import { WifiOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BrandLogo } from "@/components/BrandLogo";
import { ThemeToggle } from "@/components/ThemeToggle";

/**
 * The referee pages' frame: the header of the prototype (brand, event, offline badge, public link). `signedIn`: the page
 * has seen a referee session, so the header offers its sign-out even without a note (DSH-015 item 6).
 */
export function RefereeShell({ offline = false, signedIn, children }: { offline?: boolean; signedIn: boolean; children: ReactNode }) {
  const { t } = useTranslation("referee");
  const commonT = useTranslation("common");
  const tournamentId = useTournamentId();
  const router = useRouter();
  const pin = { to: "/t/$tournamentId/referee/pin", params: { tournamentId } } as const;
  return (
    <main className="referee-app">
      <header className="ref-header">
        <Link className="brand" to="/" aria-label={commonT.t("app.title")}>
          <BrandLogo className="brand-mark" />
          <span>{t("pin.brand_name")}<span className="brand-period">{t("pin.period")}</span></span>
        </Link>
        <div className="ref-header-actions">
          <SignInLinks
            tournamentId={tournamentId}
            held={signedIn ? "referee" : null}
            // The PIN screen's code is fetched before the session ends, so the scoring screen is gone at once; what waits
            // is sent or discarded by the sign-out itself (SCO-013 item 5).
            beforeSignOut={(role) => (role === "referee" ? router.preloadRoute(pin) : undefined)}
            // The session is over, so the "points are waiting" question cannot keep the referee here.
            onSignedOut={(role) => (role === "referee" ? router.navigate({ ...pin, replace: true, ignoreBlocker: true }) : undefined)}
          />
          {offline && <span className="ref-offline-badge" role="status"><WifiOff /><span className="max-[360px]:sr-only">{t("list.offline")}</span></span>}
          <Link className="ref-public-link" to="/t/$tournamentId/tables" params={{ tournamentId }}>{t("list.link_public")}</Link>
          <ThemeToggle />
        </div>
      </header>
      {children}
    </main>
  );
}
