"use client";
import { SignInLinks } from "@/features/tournament-site/SignInLinks";
import { useTournamentId } from "@/lib/tournament-path";

import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { QRCodeSVG } from "qrcode.react";
import { ArrowLeft, ArrowRight, Check, Copy, QrCode } from "lucide-react";
import {
  buildPersonalLink,
  extractTokenFromPersonalLink,
  isPersonalLinkStored,
  storePersonalLink,
  useStoredPersonalLink,
} from "@/lib/personal-link";
import type { PublicNameChoice, RegistrationStatus } from "@/lib/registration-handover";
import { BrandLogo } from "@/components/BrandLogo";
import { ThemeToggle } from "@/components/ThemeToggle";

type PlayerInfo = {
  id?: string;
  name: string;
  divisionId?: string | null;
  division?: string;
  group?: string;
  token?: string;
  // REG-005 AC3: the status the server gave at registration; absent after a reload.
  status?: RegistrationStatus | null;
  // REG-008 item 1: the name the public pages show, as chosen on the form; absent after a reload.
  publicName?: PublicNameChoice | null;
};

export function RegistrationConfirmation({ player }: { player: PlayerInfo }) {
  const { t } = useTranslation("confirmation");
  const { t: tc } = useTranslation("common");
  const tournamentId = useTournamentId();
  const [copied, setCopied] = useState(false);

  // REG-003 item 1: personal link carries ?token=<token> and is persisted/read from localStorage
  const propToken = extractTokenFromPersonalLink(player.token);
  const { personalLink: storedPersonalLink, token: storedToken } = useStoredPersonalLink();

  useEffect(() => {
    if (propToken) {
      storePersonalLink(propToken);
    }
  }, [propToken]);

  const effectiveToken = propToken ?? storedToken ?? "";
  // The browser may refuse to keep the link (blocked or full storage): then the player must save it by hand.
  const notSaved = Boolean(effectiveToken) && storedToken !== effectiveToken && !isPersonalLinkStored(effectiveToken);
  const profilePath = useMemo(() => {
    if (propToken) return buildPersonalLink(propToken);
    return storedPersonalLink || "/player";
  }, [propToken, storedPersonalLink]);

  const personalUrl = useMemo(() => {
    if (typeof window === "undefined" || !effectiveToken) return "";
    return `${window.location.origin}${profilePath}`;
  }, [effectiveToken, profilePath]);

  const copyLink = async () => {
    if (!personalUrl) return;
    try {
      await navigator.clipboard.writeText(personalUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  // The line says what the status was when the player registered; the admin can change it later, so it never
  // claims to be the current one. With no status known (after a reload) the page makes no claim either.
  const status = player.status ?? null;
  const variant = status ?? "unknown";

  const firstName = player.name ? player.name.split(" ")[0] : t("defaultPlayerName");

  return (
    <main className="player-flow-shell confirmation-shell min-h-screen bg-background text-foreground p-6 flex flex-col justify-between">
      <header className="player-flow-header flex items-center justify-between gap-2.5 border-b pb-4 mb-6">
        <Link className="brand flex items-center gap-2 font-bold text-lg min-h-11 -my-2" to="/" aria-label={tc("header.home")}>
          <BrandLogo className="brand-mark" />
          <span>{t("footerBrand")}<span className="brand-period text-primary">{t("footerPeriod")}</span></span>
        </Link>
        <div className={`register-top-label flex items-center gap-2 max-[360px]:hidden! text-xs font-semibold px-3 py-1 rounded-full max-sm:gap-1 max-sm:px-2 max-sm:text-[10px] ${status === "active" ? "bg-emerald-500/10 text-confirm-text" : "bg-muted text-muted-foreground"}`}>
          <span className={`registration-complete-mark shrink-0 w-4 h-4 rounded-full text-white flex items-center justify-center ${status === "active" ? "bg-emerald-500" : "bg-muted-foreground"}`}><Check className="w-3 h-3" /></span> <span className="max-[520px]:sr-only">{status === "active" ? t("completeMark") : t("recordedMark")}</span>
        </div>
        <div className="flex items-center gap-1">
          <SignInLinks tournamentId={tournamentId} />
          <Link className="register-back-link flex min-w-11 items-center justify-center gap-1 whitespace-nowrap text-sm text-muted-foreground hover:text-foreground min-h-11 -my-3" to="/t/$tournamentId/register" params={{ tournamentId }}>
          <ArrowLeft className="w-4 h-4 max-[360px]:hidden" /> {t("backLink")}
        </Link>
          <ThemeToggle className="max-[520px]:-mr-2" />
        </div>
      </header>

      <div className="confirmation-layout grid grid-cols-1 md:grid-cols-2 gap-8 max-w-4xl mx-auto w-full my-auto">
        <section className="confirmation-message flex flex-col justify-center gap-4">
          <span className="confirmation-check w-12 h-12 rounded-full bg-primary/10 text-accent-text flex items-center justify-center text-xl">
            <Check className="w-6 h-6" />
          </span>
          <p className="player-eyebrow text-xs font-semibold text-muted-foreground tracking-wider uppercase">{t(`eyebrow_${variant}`)}</p>
          <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight">
            {t("welcomePrefix")}<br />
            <span className="text-accent-text">{firstName}{t("periodSuffix")}</span>
          </h1>
          {/* REG-003 item 6: only for a confirmed registration; high on the page so a phone shows it. */}
          {status === "active" && (
            <div className="confirmation-check-in p-4 rounded-xl border border-primary/40 bg-primary/10">
              <h2 className="text-base font-bold">{t("checkInTitle")}</h2>
              <p className="text-sm leading-relaxed mt-1">{t("checkInText")}</p>
            </div>
          )}
          <p className="confirmation-copy text-muted-foreground text-sm leading-relaxed">{t(`confirmationCopy_${variant}`)}</p>
          
          {status && (
            <div className="registration-status flex items-center gap-3 p-3 rounded-xl border bg-card/50" role="status">
              <div>
                <span className="text-[10px] text-muted-foreground font-semibold block">{t("statusLabel")}</span>
                <strong className="text-sm font-bold">{t(`status_${status}`)}</strong>
              </div>
            </div>
          )}

          {player.publicName && (
            <div className="registration-public-name flex items-center gap-3 p-3 rounded-xl border bg-card/50">
              <div className="min-w-0">
                <span className="text-[10px] text-muted-foreground font-semibold block">{t("publicNameLabel")}</span>
                <strong className="text-sm font-bold break-words">{player.publicName.name}</strong>
                <span className="text-xs text-muted-foreground block mt-0.5">{t(player.publicName.isNickname ? "publicName_nickname" : "publicName_shown")}</span>
              </div>
            </div>
          )}

          <div className="confirmation-assignment flex items-center gap-4 p-4 rounded-xl border bg-card/50">
            <div>
              <span className="text-[10px] text-muted-foreground font-semibold block">{t("divisionLabel")}</span>
              <strong className="text-sm font-bold">{player.division || player.divisionId || t("defaultDivision")}</strong>
            </div>
            <div className="w-px h-8 bg-border" />
            <div>
              <span className="text-[10px] text-muted-foreground font-semibold block">{t("groupLabel")}</span>
              <strong className="text-sm font-bold">{player.group || t("defaultGroup")}</strong>
            </div>
            <div className="w-px h-8 bg-border" />
            <div>
              <span className="text-[10px] text-muted-foreground font-semibold block">{t("playerIdLabel")}</span>
              <strong className="text-sm font-bold font-mono">{"—"}</strong>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <Link
              className="confirmation-profile-link py-3 px-4 rounded-lg bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 hover:bg-primary/90 transition-colors text-sm"
              to="/t/$tournamentId/player"
              params={{ tournamentId }}
              search={effectiveToken ? { token: effectiveToken } : undefined}
            >
              {t("openProfileLink")} <ArrowRight className="w-4 h-4" />
            </Link>
            <Link className="confirmation-dashboard-link py-3 px-4 rounded-lg border font-semibold flex items-center justify-center gap-2 hover:bg-muted/50 transition-colors text-sm" to="/t/$tournamentId/tables" params={{ tournamentId }}>
              {t("dashboardLink")}
            </Link>
          </div>
        </section>

        <section className="player-qr-card flex flex-col items-center p-6 rounded-2xl border bg-card text-card-foreground shadow-sm">
          <div className="qr-card-top w-full flex items-center justify-between mb-4">
            <div>
              <span className="registration-step text-[10px] text-muted-foreground font-semibold block">{t("qrCardStep")}</span>
              <h2 className="text-lg font-bold">{t("qrCardTitle")}</h2>
            </div>
            <span className="qr-icon p-2 rounded-lg bg-muted text-muted-foreground"><QrCode className="w-5 h-5" /></span>
          </div>

          <div className="qr-code-frame p-4 rounded-xl bg-white border shadow-inner flex items-center justify-center my-2">
            {personalUrl ? (
              <QRCodeSVG value={personalUrl} size={190} level="M" includeMargin bgColor="#FFFFFF" fgColor="#0B0B10" aria-label={t("qrCardTitle")} />
            ) : (
              <div className="qr-loading text-xs text-muted-foreground p-8">{t("qrLoading")}</div>
            )}
          </div>

          <div className="qr-scan-label flex items-center gap-2 text-[10px] font-semibold text-muted-foreground tracking-wider my-3">
            <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" /> {t("qrScanLabel")}
          </div>

          <div className="qr-link-row w-full flex items-center gap-2 p-2 rounded-lg border bg-background mb-2">
            <div className="qr-link-copy flex-1 overflow-hidden">
              <span className="text-[9px] text-muted-foreground font-semibold block">{t("personalLinkTitle")}</span>
              <code className="text-xs font-mono truncate block text-foreground">{personalUrl || "…"}</code>
            </div>
            {/* The 44x44 hit area (PLT-010 item 3) is the button; the 32x32 chip inside is the prototype's look, and the negative margin keeps the row's height. */}
            <button onClick={copyLink} aria-label={copied ? t("copiedAria") : t("copyAria")} className="qr-copy-button group -m-1.5 flex size-11 shrink-0 items-center justify-center text-foreground">
              <span className="p-2 rounded-md bg-muted group-hover:bg-muted/80 transition-colors">{copied ? <Check className="w-4 h-4 text-confirm-text" /> : <Copy className="w-4 h-4" />}</span>
            </button>
          </div>

          {notSaved && <p className="link-not-saved-message text-xs text-danger-text font-medium mb-2" role="alert">{t("linkNotSaved")}</p>}
          {copied && <p className="copied-message text-xs text-confirm-text font-medium mb-2" role="status">{t("linkCopied")}</p>}
          <p className="qr-card-note text-xs text-muted-foreground text-center mt-2">{t("qrNote")}</p>
        </section>
      </div>

      <footer className="player-flow-footer flex flex-col md:flex-row items-center justify-between text-xs text-muted-foreground border-t pt-4 mt-8">
        <span>{t("footerSeries")}</span>
        <span>{t("footerVenue")}</span>
      </footer>
    </main>
  );
}
