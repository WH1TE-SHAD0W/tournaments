import "./referee.css";
import "./referee-polish.css";

import { useState, type FormEvent } from "react"
import { useNavigate, Link } from "@tanstack/react-router"
import { ShieldCheck, ArrowRight } from "lucide-react"
import { useTranslation } from "react-i18next"
import { markPinSession } from "@/lib/pin-session-marker"
import { SignInLinks } from "../tournament-site/SignInLinks"
import { getDeviceId } from "../../lib/device"
import { useTournament } from "../dashboard/useTournament"
import { scopeApiUrlToPage, useTournamentId } from "@/lib/tournament-path"

export function RefereePinScreen() {
  const { t } = useTranslation("referee")
  const commonT = useTranslation("common")
  const navigate = useNavigate()
  const tournamentId = useTournamentId();
  // The tournament's name from the public endpoint, as the dashboard and TV headers show it (#1020 F2).
  const tournamentName = useTournament().data?.name.toLocaleUpperCase("sk") ?? ""
  const eventPrefix = tournamentName ? <>{tournamentName} {t("pin.dot", "·")} </> : null
  const [pin, setPin] = useState("")
  const [error, setError] = useState("")
  const [isLoading, setIsLoading] = useState(false)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pin.length < 4 || pin.length > 8) {
      setError(t("pin.error_length", "PIN musí mať 4 až 8 číslic."))
      return
    }

    setIsLoading(true)
    setError("")

    try {
      const res = await fetch(scopeApiUrlToPage("/api/referee/signin"), {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Device-Id": getDeviceId() },
        body: JSON.stringify({ pin }),
      })

      if (res.status === 401) {
        setError(t("pin.error_invalid", "PIN nesúhlasí. Skontrolujte zadaný PIN."))
        setIsLoading(false)
        return
      }

      if (res.status === 429) {
        setError(t("pin.error_rate_limit", "Príliš veľa nesprávnych pokusov. Skúste znova o 10 minút."))
        setIsLoading(false)
        return
      }

      if (!res.ok) {
        setError(t("pin.error_general", "Pri prihlásení došlo k chybe. Skúste to znova."))
        setIsLoading(false)
        return
      }

      // DSH-012 item 8: this browser now holds a referee session of this tournament.
      markPinSession(tournamentId, "referee")
      navigate({ to: "/t/$tournamentId/referee", params: { tournamentId } })
    } catch {
      setError(t("pin.error_general", "Pri prihlásení došlo k chybe. Skúste to znova."))
      setIsLoading(false)
    }
  }

  return (
    <main className="referee-app">
      <header className="ref-header">
        <Link className="brand" to="/" aria-label={commonT.t("app.title", "Domov turnaja Rally")}>
          <span className="brand-mark">
            <span />
            <span />
            <span />
          </span>
          <span>
            {t("pin.brand_name", "RALLY")}
            <span className="brand-period">{t("pin.period", ".")}</span>
          </span>
        </Link>
        <div className="ref-header-event">
          <span className="ref-event-dot" />
          {eventPrefix}{commonT.t("terms.referee", "ROZHODCA")}
        </div>
        <div className="ref-header-actions">
          <SignInLinks tournamentId={tournamentId} />
        </div>
      </header>

      <section className="ref-pin-layout">
        <div className="ref-pin-aside">
          <div className="ref-kicker">{t("pin.kicker", "ROZHODCOVIA · PRÍSTUP K STOLOM")}</div>
          <h1>
            {t("pin.title_1", "Udržuj")}
            <br />
            <span>{t("pin.title_2", "hru v tempe.")}</span>
          </h1>
          <p>{t("pin.subtitle", "Prihlás sa k stolu, zapisuj sety a pomôž turnaju pokračovať podľa rozpisu.")}</p>
          <div className="ref-pin-aside-line">
            <span />
            <span />
            <span />
          </div>
          <div className="ref-pin-note">
            <ShieldCheck />
            <span>{t("pin.note", "Jeden spoločný PIN pre všetkých rozhodcov")}</span>
          </div>
        </div>

        <form className="ref-pin-card" onSubmit={handleSubmit}>
          <div className="ref-card-overline">
            {eventPrefix}{t("pin.overline", "ROZHODCOVSKÝ PULT")}
          </div>
          <h2>{t("pin.heading", "Prihlásenie rozhodcu")}</h2>
          <p>{t("pin.description", "Zadaj spoločný turnajový PIN pre prístup k stolom.")}</p>

          <label className="ref-label" htmlFor="ref-pin">
            {t("pin.label", "SPOLOČNÝ PIN")}
          </label>
          <input
            id="ref-pin"
            className="ref-pin-input"
            type="password"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            placeholder={t("pin.placeholder", "••••")}
            value={pin}
            onChange={(event) => {
              setPin(event.target.value.replace(/\D/g, "").slice(0, 8))
              setError("")
            }}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "pin-error" : "pin-hint"}
          />
          {error ? (
            <p id="pin-error" className="ref-form-error" role="alert">
              {error}
            </p>
          ) : (
            <p id="pin-hint" className="ref-pin-hint">
              {t("pin.hint", "4 až 8 číslic · spoločné pre celú halu")}
            </p>
          )}

          <button className="ref-primary-button ref-pin-submit" type="submit" disabled={isLoading}>
            {isLoading ? t("pin.submitting", "Overuje sa...") : t("pin.submit", "Pokračovať k stolom")} <ArrowRight />
          </button>
        </form>
      </section>
    </main>
  )
}
