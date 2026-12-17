"use client";

import { useState, useEffect, useRef, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, ChevronDown, CircleHelp, ShieldCheck, Table2, Trophy } from "lucide-react";
import { api } from "@/lib/api";
import { RpcError } from "@/lib/rpc";
import { handOverPersonalToken, storePersonalLink } from "@/lib/personal-link";

declare global {
  interface Window {
    turnstile?: {
      render: (container: string | HTMLElement, options: {
        sitekey: string;
        callback: (token: string) => void;
        'expired-callback'?: () => void;
        'error-callback'?: () => void;
        theme?: 'light' | 'dark' | 'auto';
      }) => string;
      reset: (widgetId?: string) => void;
    };
  }
}

export function PlayerRegistration() {
  const navigate = useNavigate();
  const { t } = useTranslation("registration");
  const [name, setName] = useState("");
  const [age, setAge] = useState("");
  const [sex, setSex] = useState("");
  const [parentConsent, setParentConsent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [errors, setErrors] = useState<{ name?: string; age?: string; sex?: string; parentConsent?: string; turnstile?: string; form?: string }>({});
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const widgetIdRef = useRef<string | undefined>(undefined);
  const [tournamentInfo, setTournamentInfo] = useState<{ name: string; venue: string; date: string }>({
    name: "Rally Open",
    venue: "Slovensko",
    date: "2026-12-29",
  });

  const siteKey = (import.meta as unknown as { env: Record<string, string> }).env.VITE_TURNSTILE_SITE_KEY || "1x00000000000000000000AA";

  useEffect(() => {
    fetch('/api/tournament')
      .then(res => res.json())
      .then(data => {
        if (data && typeof data === 'object' && 'name' in data) {
          setTournamentInfo({
            name: (data as { name: string }).name,
            venue: (data as { venue: string }).venue || "Slovensko",
            date: (data as { date: string }).date || "2026-12-29",
          });
        }
      })
      .catch(() => {});

    // Load Cloudflare Turnstile script dynamically
    const scriptId = "cloudflare-turnstile-script";
    if (window.turnstile) {
      renderWidget();
    } else if (!document.getElementById(scriptId)) {
      const script = document.createElement("script");
      script.id = scriptId;
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      script.onload = () => {
        renderWidget();
      };
      document.body.appendChild(script);
    } else {
      renderWidget();
    }

    function renderWidget() {
      if (window.turnstile) {
        try {
          widgetIdRef.current = window.turnstile.render("#turnstile-container", {
            sitekey: siteKey,
            callback: (token: string) => {
              setTurnstileToken(token);
              setErrors(curr => ({ ...curr, turnstile: undefined }));
            },
            'expired-callback': () => {
              setTurnstileToken("");
            },
            'error-callback': () => {
              setTurnstileToken("");
              setErrors(curr => ({ ...curr, turnstile: t("errors.turnstileFailed") }));
            },
            theme: 'auto',
          });
        } catch (_err) {
          // Ignore duplicate renders or container issues during hot reload
        }
      }
    }
  }, [siteKey, t]);

  const numericAge = age ? Number(age) : NaN;
  const isUnder16 = !isNaN(numericAge) && numericAge < 16;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: typeof errors = {};
    const cleanName = name.trim().replace(/\s+/g, " ");
    
    if (!cleanName || cleanName.length > 80) {
      nextErrors.name = t("errors.nameRequired");
    }
    if (!age || isNaN(numericAge) || !Number.isInteger(numericAge) || numericAge < 4 || numericAge > 100) {
      nextErrors.age = t("errors.ageRequired");
    }
    if (!sex) {
      nextErrors.sex = t("errors.sexRequired");
    }
    if (isUnder16 && !parentConsent) {
      nextErrors.parentConsent = t("errors.parentConsentRequired");
    }
    if (!turnstileToken) {
      nextErrors.turnstile = t("errors.turnstileRequired");
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    // A second tap while the first attempt is on its way must not send a second request.
    if (submittingRef.current) return;

    const urlParams = new URLSearchParams(window.location.search);
    const registrationKey = urlParams.get("t") || "";

    submittingRef.current = true;
    setSubmitting(true);
    // Turnstile tokens work once: whatever the answer, ask the widget for a new one.
    const renewToken = () => {
      setTurnstileToken("");
      try {
        window.turnstile?.reset(widgetIdRef.current);
      } catch (_err) {
        // The widget may be gone; the next submit then asks for the check again.
      }
    };
    try {
      const serverSex = sex === "Muž" ? "M" : sex === "Žena" ? "F" : "other";
      const res = await api.api.register.$post({
        json: {
          t: registrationKey,
          name: cleanName,
          age: numericAge,
          sex: serverSex,
          parentConsent: isUnder16 ? parentConsent : undefined,
          cfTurnstileToken: turnstileToken,
        },
      });

      const data = (await res.json()) as { personalToken?: string };
      const token = data.personalToken || "";
      if (token) {
        // The token goes to local storage only; it never enters the address (REG-003, web rules item 8).
        // It is also handed over in memory, so the confirmation page has it when the browser keeps nothing.
        handOverPersonalToken(token);
        storePersonalLink(token);
        navigate({ to: "/register/confirmation" });
      } else {
        navigate({ to: "/player" });
      }
    } catch (err) {
      // No answer (connection lost, timeout, 429, 502 to 504): keep the token, so that trying again
      // sends the same request and the server can replay the result if it did get the first one.
      const noAnswer = !(err instanceof RpcError) || err.status === 429 || (err.status >= 502 && err.status <= 504);
      if (!noAnswer) renewToken();
      setErrors(errorsFor(err));
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const errorsFor = (err: unknown): typeof errors => {
    if (!(err instanceof RpcError)) {
      return { form: t("errors.connectionError") };
    }
    if (err.status === 429) {
      const seconds = err.retryAfter;
      if (seconds === undefined) return { form: t("errors.rateLimited") };
      return {
        form: seconds >= 60
          ? t("errors.rateLimitedMinutes", { minutes: Math.ceil(seconds / 60) })
          : t("errors.rateLimitedSeconds", { seconds: Math.max(1, seconds) }),
      };
    }
    switch (err.code) {
      case "REGISTRATION_CLOSED":
        return { form: t("errors.registrationClosed") };
      case "REGISTRATION_FULL":
        return { form: t("errors.registrationFull") };
      case "TURNSTILE_FAILED":
        return { turnstile: t("errors.turnstileFailed") };
      case "VALIDATION_ERROR":
        if (err.field === "name") return { name: t("errors.invalidName") };
        if (err.field === "age") return { age: t("errors.invalidAge") };
        if (err.field === "sex") return { sex: t("errors.invalidSex") };
        if (err.field === "parentConsent") return { parentConsent: t("errors.parentConsentRequiredApi") };
        return { form: t("errors.registrationError") };
      default:
        return err.status >= 502 && err.status <= 504
          ? { form: t("errors.connectionError") }
          : { form: t("errors.registrationError") };
    }
  };

  return (
    <main className="player-flow-shell min-h-screen bg-background text-foreground flex flex-col justify-between p-4 md:p-8">
      <header className="player-flow-header flex items-center justify-between border-b pb-4 mb-8">
        <Link className="brand flex items-center gap-2 font-bold text-xl" to="/">
          <span className="brand-mark flex gap-1"><span className="w-2 h-2 rounded-full bg-primary" /><span className="w-2 h-2 rounded-full bg-primary" /><span className="w-2 h-2 rounded-full bg-primary" /></span>
          <span>{t("brandName")}<span className="brand-period text-primary">{t("brandPeriod")}</span></span>
        </Link>
        <div className="register-top-label flex items-center gap-2 text-sm font-medium text-muted-foreground"><span className="register-live-dot w-2 h-2 rounded-full bg-emerald-500 animate-pulse" /> {t("title")}</div>
        <Link className="register-back-link flex items-center gap-1 text-sm text-primary hover:underline" to="/"><ArrowLeft className="w-4 h-4" /> {t("liveTourney")}</Link>
      </header>
      <div className="registration-layout grid grid-cols-1 lg:grid-cols-2 gap-12 max-w-6xl mx-auto w-full items-center">
        <section className="registration-intro flex flex-col gap-6">
          <div className="registration-edition flex items-center gap-3 text-sm font-semibold tracking-wider text-muted-foreground">
            <span>{tournamentInfo.name}</span>
            <span className="registration-edition-rule h-px w-12 bg-border" />
            <span>{tournamentInfo.date.slice(0, 4)}</span>
          </div>
          <p className="player-eyebrow text-xs font-bold tracking-widest text-primary uppercase">{t("editionSubtitle")}</p>
          <h1 className="text-4xl md:text-6xl font-extrabold tracking-tight leading-none">{t("headlineFirst")}<br /><span className="text-primary">{t("headlineSecond")}</span></h1>
          <p className="registration-description text-muted-foreground text-lg">{t("description")}</p>
          <div className="registration-fact-list flex flex-col gap-4 mt-2">
            <div className="registration-fact flex items-start gap-4">
              <span className="registration-fact-icon p-3 rounded-lg bg-primary/10 text-primary"><Trophy className="w-6 h-6" /></span>
              <div><strong className="block text-base">{t("fact1Title")}</strong><span className="text-sm text-muted-foreground">{t("fact1Desc")}</span></div>
            </div>
            <div className="registration-fact flex items-start gap-4">
              <span className="registration-fact-icon p-3 rounded-lg bg-primary/10 text-primary"><Table2 className="w-6 h-6" /></span>
              <div><strong className="block text-base">{t("fact2Title")}</strong><span className="text-sm text-muted-foreground">{t("fact2Desc")}</span></div>
            </div>
          </div>
          <div className="registration-graphic relative h-24 overflow-hidden rounded-xl border bg-card/50" aria-hidden="true">
            <span className="absolute inset-x-0 top-1/2 border-b border-dashed border-muted-foreground/30" />
            <span className="absolute inset-y-0 left-1/2 border-r border-muted-foreground/30" />
            <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-primary/60 shadow-lg" />
          </div>
          <span className="registration-vertical-label text-xs tracking-widest text-muted-foreground uppercase">{tournamentInfo.venue}</span>
        </section>

        <section className="registration-form-wrap bg-card p-8 rounded-2xl border shadow-sm">
          <div className="registration-form-heading mb-6">
            <span className="registration-step text-xs font-bold text-primary tracking-wider uppercase block mb-1">{t("step")}</span>
            <h2 className="text-2xl font-bold">{t("formHeading")}</h2>
            <p className="text-sm text-muted-foreground mt-1">{t("formSubheading")}</p>
          </div>
          <form className="player-registration-form flex flex-col gap-4" onSubmit={submit} noValidate>
            {errors.form && <div className="p-3 rounded-lg bg-destructive/10 text-destructive text-sm font-medium" role="alert">{errors.form}</div>}
            
            <div className="player-form-field flex flex-col gap-1.5">
              <label htmlFor="player-name" className="text-sm font-semibold flex justify-between">
                <span>{t("nameLabel")}</span>
                <span className="text-xs text-muted-foreground uppercase">{t("nameRequiredBadge")}</span>
              </label>
              <input
                id="player-name"
                name="name"
                autoComplete="name"
                placeholder={t("namePlaceholder")}
                value={name}
                onChange={(event) => { setName(event.target.value); setErrors((current) => ({ ...current, name: undefined })) }}
                aria-invalid={Boolean(errors.name)}
                aria-describedby={errors.name ? "player-name-error" : "player-name-hint"}
                className="px-3 py-2 rounded-lg border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
              {errors.name ? <span className="field-error text-xs text-destructive" id="player-name-error">{errors.name}</span> : <span className="field-hint text-xs text-muted-foreground" id="player-name-hint">{t("nameHint")}</span>}
            </div>

            <div className="registration-form-row grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="player-form-field flex flex-col gap-1.5">
                <label htmlFor="player-age" className="text-sm font-semibold flex justify-between">
                  <span>{t("ageLabel")}</span>
                  <span className="text-xs text-muted-foreground uppercase">{t("ageRequiredBadge")}</span>
                </label>
                <input
                  id="player-age"
                  name="age"
                  inputMode="numeric"
                  type="number"
                  min="4"
                  max="100"
                  placeholder={t("agePlaceholder")}
                  value={age}
                  onChange={(event) => { setAge(event.target.value); setErrors((current) => ({ ...current, age: undefined, parentConsent: undefined })) }}
                  aria-invalid={Boolean(errors.age)}
                  aria-describedby={errors.age ? "player-age-error" : "player-age-hint"}
                  className="px-3 py-2 rounded-lg border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                />
                {errors.age ? <span className="field-error text-xs text-destructive" id="player-age-error">{errors.age}</span> : <span className="field-hint text-xs text-muted-foreground" id="player-age-hint">{t("ageHint")}</span>}
              </div>

              <div className="player-form-field flex flex-col gap-1.5">
                <label htmlFor="player-sex" className="text-sm font-semibold flex justify-between">
                  <span>{t("sexLabel")}</span>
                  <span className="text-xs text-muted-foreground uppercase">{t("sexRequiredBadge")}</span>
                </label>
                <div className="player-select-wrap relative">
                  <select
                    id="player-sex"
                    name="sex"
                    value={sex}
                    onChange={(event) => { setSex(event.target.value); setErrors((current) => ({ ...current, sex: undefined })) }}
                    aria-invalid={Boolean(errors.sex)}
                    aria-describedby={errors.sex ? "player-sex-error" : undefined}
                    className="w-full px-3 py-2 rounded-lg border bg-background text-foreground appearance-none focus:outline-none focus:ring-2 focus:ring-primary pr-10"
                  >
                    <option value="" disabled>{t("sexSelect")}</option>
                    <option value="Muž">{t("sexMale")}</option>
                    <option value="Žena">{t("sexFemale")}</option>
                    <option value="Neuvádza">{t("sexOther")}</option>
                  </select>
                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                </div>
                {errors.sex && <span className="field-error text-xs text-destructive" id="player-sex-error">{errors.sex}</span>}
              </div>
            </div>

            {isUnder16 && (
              <div className="player-form-field flex flex-col gap-1.5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/20">
                <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={parentConsent}
                    onChange={(e) => { setParentConsent(e.target.checked); setErrors(curr => ({ ...curr, parentConsent: undefined })) }}
                    className="w-4 h-4 rounded border-primary text-primary focus:ring-primary"
                  />
                  <span>{t("parentConsentLabel")}</span>
                </label>
                {errors.parentConsent && <span className="field-error text-xs text-destructive">{errors.parentConsent}</span>}
              </div>
            )}

            <div className="player-form-field flex flex-col gap-1.5 my-2">
              <div id="turnstile-container" className="flex justify-center" />
              {errors.turnstile && <span className="field-error text-xs text-destructive text-center" role="alert">{errors.turnstile}</span>}
            </div>

            <button className="registration-submit w-full mt-4 py-3 px-4 rounded-lg bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 hover:bg-primary/90 transition-colors disabled:opacity-50" type="submit" disabled={submitting} aria-busy={submitting}>
              <span suppressHydrationWarning>{t("submitBtn")}</span> <ArrowRight className="w-5 h-5" />
            </button>
          </form>
          <div className="registration-security-note flex items-center gap-2 text-xs text-muted-foreground mt-6 pt-4 border-t">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            <span>{t("securityNote")}</span>
          </div>
          <div className="registration-form-foot flex flex-col md:flex-row items-center justify-between text-xs text-muted-foreground mt-4 gap-2">
            <span className="flex items-center gap-1"><CircleHelp className="w-3.5 h-3.5" /> {t("helpText")}</span>
            <span>{tournamentInfo.name} {t("bulletSeparator")} {tournamentInfo.date.slice(0, 4)}</span>
          </div>
        </section>
      </div>
      <footer className="player-flow-footer flex flex-col md:flex-row items-center justify-between text-xs text-muted-foreground border-t pt-4 mt-8">
        <span>{t("footerSeries")}</span>
        <span>{t("footerWish")}</span>
      </footer>
    </main>
  );
}
