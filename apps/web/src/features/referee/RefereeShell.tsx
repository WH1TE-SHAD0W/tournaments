import { useTournamentId } from "@/lib/tournament-path";
import "./referee.css";
import "./referee-list.css";
import "./referee-polish.css";

import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { SignInLinks } from "../tournament-site/SignInLinks";
import { WifiOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BrandLogo } from "@/components/BrandLogo";

/** The referee pages' frame: the header of the prototype (brand, event, offline badge, public link). */
export function RefereeShell({ offline = false, children }: { offline?: boolean; children: ReactNode }) {
  const { t } = useTranslation("referee");
  const commonT = useTranslation("common");
  const tournamentId = useTournamentId();
  return (
    <main className="referee-app">
      <header className="ref-header">
        <Link className="brand" to="/t/$tournamentId/tables" params={{ tournamentId }} aria-label={commonT.t("app.title")}>
          <BrandLogo className="brand-mark" />
          <span>{t("pin.brand_name")}<span className="brand-period">{t("pin.period")}</span></span>
        </Link>
        <div className="ref-header-actions">
          <SignInLinks tournamentId={tournamentId} />
          {offline && <span className="ref-offline-badge" role="status"><WifiOff />{t("list.offline")}</span>}
          <Link className="ref-public-link" to="/t/$tournamentId/tables" params={{ tournamentId }}>{t("list.link_public")}</Link>
        </div>
      </header>
      {children}
    </main>
  );
}
