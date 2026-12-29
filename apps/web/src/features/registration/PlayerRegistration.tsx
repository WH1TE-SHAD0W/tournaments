"use client";
import { SignInLinks } from "@/features/tournament-site/SignInLinks";
import { useTournamentId } from "@/lib/tournament-path";

import { useState, useEffect, useRef, useCallback, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, ChevronDown, CircleHelp, ShieldCheck, Table2, Trophy } from "lucide-react";
import { nicknameProblem } from "@tournaments/rules";
import { api } from "@/lib/api";
import { RpcError } from "@/lib/rpc";
import { handOverPersonalToken, storePersonalLink } from "@/lib/personal-link";
import { handOverPublicName, handOverRegistrationStatus } from "@/lib/registration-handover";
import { loadPublicConfig, reloadPublicConfig, TURNSTILE_TEST_SITE_KEY, turnstileKeyFor, type TurnstileKey } from "@/lib/public-config";
import { BrandLogo } from "@/components/BrandLogo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useTheme } from "@/lib/theme";
import "@/styles/registration-rally.css";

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
      remove: (widgetId: string) => void;
    };
  }
}

const TURNSTILE_SCRIPT_ID = "cloudflare-turnstile-script";
// Sent on the document when a script tag is done, so that the open form hears of any tag, also one it did not add.
const TURNSTILE_SCRIPT_DONE = "turnstile-script-done";
// A request that hangs gives no event for minutes, so after this long the form says so and offers to try again (#1576).
const TURNSTILE_WAIT_MS = 10_000;
// Each new try has its own address: a browser joins a request for the same address to the one that still hangs.
let scriptTries = 0;
const turnstileScriptUrl = () => {
  const url = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  scriptTries += 1;
  return scriptTries === 1 ? url : `${url}&try=${scriptTries}`;
};

type ContactFields = { phone: boolean; email: boolean };
const NO_CONTACT_FIELDS: ContactFields = { phone: false, email: false };
// Same limits as the server (REG-002 AC1): phone 6 to 20 characters of digits, spaces, +, - and brackets; email up to 254.
const PHONE_PATTERN = /^[0-9 +()-]{6,20}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// A field is shown only when the server says exactly `true`; anything else (an error, a reply without the key) is off.
// `closed` is true only when the server says so (`open` is exactly false). There is no key (REG-001, #1226): a `?t=` on
// an old printed link is ignored. No answer at all (offline) is "unknown": the form stays and a send tells.
type FormState = { fields: ContactFields; closed: boolean };
// `null` means no answer: the caller keeps what it has.
async function loadFormState(): Promise<FormState | null> {
  try {
    // The typed client: same timeout as every other call, and a non-2xx answer throws (treated as no answer).
    const res = await api.api.register.$get({ query: {} });
    const data = (await res.json()) as { open?: unknown; fields?: { phone?: unknown; email?: unknown } } | null;
    return {
      fields: { phone: data?.fields?.phone === true, email: data?.fields?.email === true },
      closed: data?.open === false,
    };
  } catch (_err) {
    return null;
  }
}

// `testSiteKey` defaults to Cloudflare's test key only in a development build (a build-time check, so a
// production bundle has no test key). Tests pass `null` to see the production answers.
export function PlayerRegistration({
  testSiteKey = (import.meta as unknown as { env: { DEV?: boolean } }).env.DEV === true ? TURNSTILE_TEST_SITE_KEY : null,
}: { testSiteKey?: string | null } = {}) {
  const navigate = useNavigate();
  const tournamentId = useTournamentId();
  const { t } = useTranslation("registration");
  const { t: tc } = useTranslation("common");
  const [name, setName] = useState("");
  // REG-008 item 1: the public name is the real one unless the player unticks the box and gives a nickname.
  const [showName, setShowName] = useState(true);
  const [nickname, setNickname] = useState("");
  const [age, setAge] = useState("");
  const [sex, setSex] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  // REG-002 AC1: the admin decides which optional contact fields the form shows (all off until the server says so).
  const [contactFields, setContactFields] = useState<ContactFields>(NO_CONTACT_FIELDS);
  // REG-001 AC3, REG-005 AC1: what the server says about the window and the cap, before and while sending.
  const [closed, setClosed] = useState(false);
  const [full, setFull] = useState(false);
  const [parentConsent, setParentConsent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [errors, setErrors] = useState<{ name?: string; nickname?: string; age?: string; sex?: string; phone?: string; email?: string; parentConsent?: string; turnstile?: string; form?: string }>({});
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const panelHeadingRef = useRef<HTMLHeadingElement>(null);
  const wasBlockedRef = useRef(false);
  const { theme } = useTheme();
  const widgetIdRef = useRef<string | undefined>(undefined);
  // What stands in the widget's place: a loading text, the widget, or, when it did not arrive in time (#1531, #1576),
  // the "could not load" message with a button to try again. A late script still replaces the message with the widget.
  const [widget, setWidget] = useState<"loading" | "drawn" | "failed">("loading");
  const [widgetAttempt, setWidgetAttempt] = useState(0);
  // DET-009 item 1, PRV-002 item 2: the notice about the SSTZ register goes only when the server says the check is off,
  // so a slow or failed answer never hides what happens with the name.
  const [registerCheck, setRegisterCheck] = useState(true);
  // Name, place and date come from the public tournament endpoint; until it answers, or if it never does,
  // nothing is shown in their place (no invented values).
  const [tournamentInfo, setTournamentInfo] = useState<{ name: string; venue: string; date: string } | null>(null);

  // The Turnstile site key comes from the server at run time (#699). A production build never uses Cloudflare's test key:
  // without a key the form says that registration is not ready and offers to try again (the server still decides).
  const [keyState, setKeyState] = useState<TurnstileKey | { status: "loading" }>({ status: "loading" });
  const askForKey = useCallback(
    (again: boolean) => {
      const load = again ? reloadPublicConfig : loadPublicConfig;
      void load().then((state) => setKeyState(turnstileKeyFor(state, testSiteKey)));
    },
    [testSiteKey],
  );
  useEffect(() => {
    askForKey(false);
  }, [askForKey]);
  const retryKey = () => {
    setKeyState({ status: "loading" });
    askForKey(true);
  };
  const siteKey = keyState.status === "key" ? keyState.siteKey : null;
  const widgetPossible = keyState.status === "key" || keyState.status === "loading";

  useEffect(() => {
    let cancelled = false;
    void api.api.public.tournament
      .$get()
      .then(async (res) => (await res.json()) as unknown)
      .then((data) => {
        if (cancelled) return;
        const { name, venue, date, registerCheck } = (data ?? {}) as { name?: unknown; venue?: unknown; date?: unknown; registerCheck?: unknown };
        setRegisterCheck(registerCheck !== false);
        if (typeof name === "string") {
          setTournamentInfo({ name, venue: typeof venue === "string" ? venue : "", date: typeof date === "string" ? date : "" });
        }
      })
      .catch(() => {});

    void loadFormState().then((state) => {
      if (cancelled || !state) return;
      setContactFields(state.fields);
      if (state.closed) setClosed(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // The Turnstile widget lives exactly as long as its container (REG-002 AC3, #1529): a ref callback, because its
  // clean-up runs while the element is still on the page, which `turnstile.remove` needs; an effect's runs too late.
  // Cloudflare cannot recolour a drawn widget, so a change of the app's theme draws a new one (PLT-012 item 5).
  const turnstileContainer = useCallback(
    (container: HTMLDivElement | null) => {
      if (!container || !siteKey) return;
      let widgetId: string | undefined;
      let drawn = false;
      const widgetFailed = () => {
        setWidget("failed");
        setErrors(curr => ({ ...curr, turnstile: undefined }));
      };
      const renderWidget = () => {
        // Two tags can both arrive (a stalled one and its replacement): one widget is enough.
        if (!window.turnstile || drawn) return;
        try {
          widgetId = window.turnstile.render(container, {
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
            theme,
          });
          widgetIdRef.current = widgetId;
          drawn = true;
          setWidget("drawn");
        } catch (_err) {
          widgetFailed();
        }
      };

      // Load Cloudflare's script once. Every visit listens for it itself, so that a form left and reopened while
      // it is still loading gets its widget (#1530).
      let timer: ReturnType<typeof setTimeout> | undefined;
      // The script is done, with or without Turnstile: an error, or a blocker's empty answer (#1531).
      const scriptSettled = () => {
        clearTimeout(timer);
        if (window.turnstile) renderWidget();
        else widgetFailed();
      };
      if (window.turnstile) {
        renderWidget();
      } else {
        document.addEventListener(TURNSTILE_SCRIPT_DONE, scriptSettled);
        // Only the message changes: the form keeps listening, so a script that arrives later still gives its widget.
        timer = setTimeout(widgetFailed, TURNSTILE_WAIT_MS);
        if (!document.getElementById(TURNSTILE_SCRIPT_ID)) {
          const tag = document.createElement("script");
          tag.id = TURNSTILE_SCRIPT_ID;
          // Without it the browser reports an error inside Cloudflare's script only as "Script error."
          // (PLT-006 AC1, #1548). WebKit still does so for an error thrown after the script has loaded.
          tag.crossOrigin = "anonymous";
          tag.src = turnstileScriptUrl();
          tag.async = true;
          tag.defer = true;
          const done = () => {
            if (!window.turnstile) {
              // A tag that "try again" replaced says nothing about the new one.
              if (!tag.isConnected) return;
              // A tag that brought no Turnstile goes, also when no form is open any more, so the next try loads it afresh.
              tag.remove();
            }
            document.dispatchEvent(new Event(TURNSTILE_SCRIPT_DONE));
          };
          tag.addEventListener("load", done);
          tag.addEventListener("error", done);
          document.body.appendChild(tag);
        }
      }

      return () => {
        clearTimeout(timer);
        document.removeEventListener(TURNSTILE_SCRIPT_DONE, scriptSettled);
        setWidget("loading");
        setTurnstileToken("");
        widgetIdRef.current = undefined;
        if (widgetId === undefined) return;
        try {
          window.turnstile?.remove(widgetId);
        } catch (_err) {
          // Cloudflare no longer knows the widget: nothing is left to remove.
        }
      };
    },
    [siteKey, t, theme],
  );

  const retryWidget = () => {
    // A tag that hangs is replaced; if it arrives after all, it still counts.
    if (!window.turnstile) document.getElementById(TURNSTILE_SCRIPT_ID)?.remove();
    // A new container: the ref callback cleans up the old try and starts the next.
    setWidgetAttempt((attempt) => attempt + 1);
  };

  // When a closed or full page replaces the form, focus moves to its heading; after "try again" it goes back to the form.
  useEffect(() => {
    const blocked = closed || full;
    if (blocked) panelHeadingRef.current?.focus();
    else if (wasBlockedRef.current) document.getElementById("player-name")?.focus();
    wasBlockedRef.current = blocked;
  }, [closed, full]);

  const numericAge = age ? Number(age) : NaN;
  const isUnder16 = !isNaN(numericAge) && numericAge < 16;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: typeof errors = {};
    const cleanName = name.trim().replace(/\s+/g, " ");
    
    if (!cleanName || cleanName.length > 80) {
      nextErrors.name = t("errors.nameRequired");
    }
    if (!showName) {
      // REG-008 items 2 and 12: the server's own checks; only whether the nickname is free is left to it.
      const problem = nicknameProblem(nickname);
      if (problem) nextErrors.nickname = t(problem === "offensive" ? "errors.nicknameNotAllowed" : "errors.nicknameLength");
    }
    if (!age || isNaN(numericAge) || !Number.isInteger(numericAge) || numericAge < 4 || numericAge > 100) {
      nextErrors.age = t("errors.ageRequired");
    }
    if (!sex) {
      nextErrors.sex = t("errors.sexRequired");
    }
    const cleanPhone = contactFields.phone ? phone.trim() : "";
    const cleanEmail = contactFields.email ? email.trim() : "";
    if (cleanPhone && !PHONE_PATTERN.test(cleanPhone)) {
      nextErrors.phone = t("errors.phoneInvalid");
    }
    if (cleanEmail && (cleanEmail.length > 254 || !EMAIL_PATTERN.test(cleanEmail))) {
      nextErrors.email = t("errors.emailInvalid");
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
          name: cleanName,
          showName,
          nickname: showName ? undefined : nickname,
          age: numericAge,
          sex: serverSex,
          // Blank means absent; a field that is off is never sent. Held in memory only, never stored in the browser.
          phone: cleanPhone || undefined,
          email: cleanEmail || undefined,
          parentConsent: isUnder16 ? parentConsent : undefined,
          cfTurnstileToken: turnstileToken,
        },
      });

      const data = (await res.json()) as { personalToken?: string; player?: { name?: unknown; status?: unknown } };
      handOverRegistrationStatus(data.player?.status);
      handOverPublicName(data.player?.name, !showName);
      const token = data.personalToken || "";
      if (token) {
        // The token goes to local storage only; it never enters the address (REG-003, web rules item 8).
        // It is also handed over in memory, so the confirmation page has it when the browser keeps nothing.
        handOverPersonalToken(token);
        storePersonalLink(token);
        navigate({ to: "/t/$tournamentId/register/confirmation", params: { tournamentId } });
      } else {
        navigate({ to: "/t/$tournamentId/player", params: { tournamentId } });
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
        // Closed in between (REG-001 AC3): the closed page replaces the form; what was typed is kept in memory.
        setClosed(true);
        return {};
      case "REGISTRATION_FULL":
        // Full in between (REG-005 AC1): the full page, with a way back to the form and its input.
        setFull(true);
        return {};
      case "NICKNAME_TAKEN":
        return { nickname: t("errors.nicknameTaken") };
      case "TURNSTILE_FAILED":
        return { turnstile: t("errors.turnstileFailed") };
      case "VALIDATION_ERROR":
        if (err.field === "name") return { name: t("errors.invalidName") };
        if (err.field === "nickname") return { nickname: t("errors.nicknameNotAllowed") };
        if (err.field === "age") return { age: t("errors.invalidAge") };
        if (err.field === "sex") return { sex: t("errors.invalidSex") };
        if (err.field === "phone" || err.field === "email") {
          // The server names the field: show it next to the field. It also refuses a field the admin switched
          // off meanwhile, so ask again which fields are on; a field that is gone cannot carry the message.
          const named = err.field;
          void loadFormState().then((state) => {
            // No answer: keep the fields as they are, so that what was typed is still sent on the next try.
            if (!state) return;
            setContactFields(state.fields);
            if (!state.fields[named]) setErrors((curr) => ({ ...curr, [named]: undefined, form: t("errors.contactFieldOff") }));
          });
          return named === "phone" ? { phone: t("errors.invalidPhone") } : { email: t("errors.invalidEmail") };
        }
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
      <header className="player-flow-header flex items-center justify-between gap-3 max-[520px]:gap-2 border-b pb-4 mb-8">
        <Link className="brand flex items-center gap-2 font-bold text-xl min-h-11 -my-2" to="/" aria-label={tc("header.home")}>
          <BrandLogo className="brand-mark" />
          <span>{t("brandName")}<span className="brand-period text-primary">{t("brandPeriod")}</span></span>
        </Link>
        <div className="register-top-label flex items-center gap-2 text-sm font-medium text-muted-foreground max-[520px]:hidden!"><span className="register-live-dot shrink-0 w-2 h-2 rounded-full bg-emerald-500 animate-pulse" /> {t("title")}</div>
        <div className="flex items-center gap-1">
          <SignInLinks tournamentId={tournamentId} />
          <Link className="register-back-link flex items-center gap-1 whitespace-nowrap text-sm text-accent-text hover:underline min-h-11 -my-3" to="/t/$tournamentId/tables" params={{ tournamentId }}><ArrowLeft className="w-4 h-4 max-[360px]:hidden" /> {t("liveTourney")}</Link>
          <ThemeToggle className="max-[520px]:-mr-2" />
        </div>
      </header>
      <div className="registration-layout grid grid-cols-1 lg:grid-cols-2 gap-12 max-w-6xl mx-auto w-full items-center">
        <section className="registration-intro flex flex-col gap-6">
          <div className="registration-edition flex items-center gap-3 text-sm font-semibold tracking-wider text-muted-foreground">
            <span>{tournamentInfo?.name}</span>
            <span className="registration-edition-rule h-px w-12 bg-border" />
            <span>{tournamentInfo?.date.slice(0, 4)}</span>
          </div>
          <p className="player-eyebrow text-xs font-bold tracking-widest text-accent-text uppercase">{t("editionSubtitle")}</p>
          <h1 className="text-4xl md:text-6xl font-extrabold tracking-tight leading-none">{t("headlineFirst")}<br /><span className="text-accent-text">{t("headlineSecond")}</span></h1>
          <p className="registration-description text-muted-foreground text-lg">{t("description")}</p>
          <div className="registration-fact-list flex flex-col gap-4 mt-2">
            <div className="registration-fact flex items-start gap-4">
              <span className="registration-fact-icon p-3 rounded-lg bg-primary/10 text-accent-text"><Trophy className="w-6 h-6" /></span>
              <div><strong className="block text-base">{t("fact1Title")}</strong><span className="text-sm text-muted-foreground">{t("fact1Desc")}</span></div>
            </div>
            <div className="registration-fact flex items-start gap-4">
              <span className="registration-fact-icon p-3 rounded-lg bg-primary/10 text-accent-text"><Table2 className="w-6 h-6" /></span>
              <div><strong className="block text-base">{t("fact2Title")}</strong><span className="text-sm text-muted-foreground">{t("fact2Desc")}</span></div>
            </div>
          </div>
          <div className="registration-graphic relative h-24 overflow-hidden rounded-xl border bg-card/50" aria-hidden="true">
            <span className="rally-table" />
            <span className="rally-centre" />
            <span className="rally-net" />
            <span className="rally-ring" />
            <span className="rally-ball" />
          </div>
          <span className="registration-vertical-label text-xs tracking-widest text-muted-foreground uppercase">{tournamentInfo?.venue}</span>
        </section>

        {(closed || full) && (
          <section className="registration-form-wrap registration-blocked bg-card p-8 rounded-2xl border shadow-sm flex flex-col gap-4" role="status">
            <h2 ref={panelHeadingRef} tabIndex={-1} className="text-2xl font-bold focus:outline-none">{closed ? t("closedTitle") : t("fullTitle")}</h2>
            <p className="text-sm text-muted-foreground">{closed ? t("closedText") : t("errors.registrationFull")}</p>
            {!closed && (
              <button type="button" className="registration-submit w-full py-3 px-4 rounded-lg bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 hover:bg-primary/90 transition-colors" onClick={() => setFull(false)}>
                <span>{t("tryAgainBtn")}</span> <ArrowRight className="w-5 h-5" />
              </button>
            )}
          </section>
        )}
        {!closed && (
        <section hidden={full} className="registration-form-wrap bg-card p-8 rounded-2xl border shadow-sm">
          <div className="registration-form-heading mb-6">
            <span className="registration-step text-xs font-bold text-accent-text tracking-wider uppercase block mb-1">{t("step")}</span>
            <h2 className="text-2xl font-bold">{t("formHeading")}</h2>
            <p className="text-sm text-muted-foreground mt-1">{t("formSubheading")}</p>
          </div>
          <form className="player-registration-form flex flex-col gap-4" onSubmit={submit} noValidate>
            {errors.form && <div className="p-3 rounded-lg bg-destructive/10 text-danger-text text-sm font-medium" role="alert">{errors.form}</div>}
            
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
                className="min-h-11 px-3 py-2 rounded-lg border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
              {errors.name ? <span className="field-error text-xs text-danger-text" id="player-name-error">{errors.name}</span> : <span className="field-hint text-xs text-muted-foreground" id="player-name-hint">{t("nameHint")}</span>}
            </div>

            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer min-h-11 -my-3 self-start">
              <input
                id="player-show-name"
                name="showName"
                type="checkbox"
                checked={showName}
                onChange={(event) => { setShowName(event.target.checked); setErrors((current) => ({ ...current, nickname: undefined })) }}
                className="w-4 h-4 rounded border-primary text-accent-text focus:ring-primary"
              />
              <span>{t("showNameLabel")}</span>
            </label>

            {!showName && (
              <div className="player-form-field flex flex-col gap-1.5">
                <label htmlFor="player-nickname" className="text-sm font-semibold flex justify-between">
                  <span>{t("nickname.label")}</span>
                  <span className="text-xs text-muted-foreground uppercase">{t("nickname.requiredBadge")}</span>
                </label>
                <input
                  id="player-nickname"
                  name="nickname"
                  autoComplete="nickname"
                  placeholder={t("nickname.placeholder")}
                  value={nickname}
                  onChange={(event) => { setNickname(event.target.value); setErrors((current) => ({ ...current, nickname: undefined })) }}
                  aria-required="true"
                  aria-invalid={Boolean(errors.nickname)}
                  aria-describedby={errors.nickname ? "player-nickname-error" : "player-nickname-hint"}
                  className="min-h-11 px-3 py-2 rounded-lg border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                />
                {errors.nickname ? <span className="field-error text-xs text-danger-text" id="player-nickname-error" role="alert">{errors.nickname}</span> : <span className="field-hint text-xs text-muted-foreground" id="player-nickname-hint">{t("nickname.hint")}</span>}
              </div>
            )}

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
                  className="min-h-11 px-3 py-2 rounded-lg border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                />
                {errors.age ? <span className="field-error text-xs text-danger-text" id="player-age-error">{errors.age}</span> : <span className="field-hint text-xs text-muted-foreground" id="player-age-hint">{t("ageHint")}</span>}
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
                    className="w-full min-h-11 px-3 py-2 rounded-lg border bg-background text-foreground appearance-none focus:outline-none focus:ring-2 focus:ring-primary pr-10"
                  >
                    <option value="" disabled>{t("sexSelect")}</option>
                    <option value="Muž">{t("sexMale")}</option>
                    <option value="Žena">{t("sexFemale")}</option>
                    <option value="Neuvádza">{t("sexOther")}</option>
                  </select>
                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                </div>
                {errors.sex && <span className="field-error text-xs text-danger-text" id="player-sex-error">{errors.sex}</span>}
              </div>
            </div>

            {(contactFields.phone || contactFields.email) && (
              <div className="registration-form-row grid grid-cols-1 md:grid-cols-2 gap-4">
            {contactFields.phone && (
              <div className="player-form-field flex flex-col gap-1.5">
                <label htmlFor="player-phone" className="text-sm font-semibold flex justify-between">
                  <span>{t("phoneLabel")}</span>
                  <span className="text-xs text-muted-foreground uppercase">{t("optionalBadge")}</span>
                </label>
                <input
                  id="player-phone"
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder={t("phonePlaceholder")}
                  value={phone}
                  onChange={(event) => { setPhone(event.target.value); setErrors((current) => ({ ...current, phone: undefined })) }}
                  aria-invalid={Boolean(errors.phone)}
                  aria-describedby={errors.phone ? "player-phone-error" : "player-phone-hint"}
                  className="min-h-11 px-3 py-2 rounded-lg border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                />
                {errors.phone ? <span className="field-error text-xs text-danger-text" id="player-phone-error" role="alert">{errors.phone}</span> : <span className="field-hint text-xs text-muted-foreground" id="player-phone-hint">{t("phoneHint")}</span>}
              </div>
            )}

            {contactFields.email && (
              <div className="player-form-field flex flex-col gap-1.5">
                <label htmlFor="player-email" className="text-sm font-semibold flex justify-between">
                  <span>{t("emailLabel")}</span>
                  <span className="text-xs text-muted-foreground uppercase">{t("optionalBadge")}</span>
                </label>
                <input
                  id="player-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder={t("emailPlaceholder")}
                  value={email}
                  onChange={(event) => { setEmail(event.target.value); setErrors((current) => ({ ...current, email: undefined })) }}
                  aria-invalid={Boolean(errors.email)}
                  aria-describedby={errors.email ? "player-email-error" : "player-email-hint"}
                  className="min-h-11 px-3 py-2 rounded-lg border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                />
                {errors.email ? <span className="field-error text-xs text-danger-text" id="player-email-error" role="alert">{errors.email}</span> : <span className="field-hint text-xs text-muted-foreground" id="player-email-hint">{t("emailHint")}</span>}
              </div>
            )}
              </div>
            )}

            {isUnder16 && (
              <div className="player-form-field flex flex-col gap-1.5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/20">
                <label className="flex items-center gap-2 text-sm font-medium cursor-pointer min-h-11 -my-3">
                  <input
                    type="checkbox"
                    checked={parentConsent}
                    onChange={(e) => { setParentConsent(e.target.checked); setErrors(curr => ({ ...curr, parentConsent: undefined })) }}
                    className="w-4 h-4 rounded border-primary text-accent-text focus:ring-primary"
                  />
                  <span>{t("parentConsentLabel")}</span>
                </label>
                {errors.parentConsent && <span className="field-error text-xs text-danger-text">{errors.parentConsent}</span>}
              </div>
            )}

            <div className="player-form-field flex flex-col gap-1.5 my-2">
              {widgetPossible && <div key={widgetAttempt} id="turnstile-container" ref={turnstileContainer} className="flex justify-center" />}
              {/* Always there, so that a screen reader announces the text when it changes. */}
              <span className="registration-check-loading text-sm text-muted-foreground text-center" role="status">{widgetPossible && widget === "loading" ? t("turnstileLoading") : null}</span>
              {(!widgetPossible || widget === "failed") && (
                <div className="registration-not-ready flex flex-col items-center gap-2 text-center" role="alert">
                  <span className="text-sm text-danger-text">{t(keyState.status === "not-set-up" ? "notSetUpText" : "notReadyText")}</span>
                  <button type="button" className="registration-not-ready-retry min-h-11 px-4 text-sm underline" onClick={widgetPossible ? retryWidget : retryKey}>{t("tryAgainBtn")}</button>
                </div>
              )}
              {errors.turnstile && <span className="field-error text-xs text-danger-text text-center" role="alert">{errors.turnstile}</span>}
            </div>

            <button className="registration-submit w-full mt-4 py-3 px-4 rounded-lg bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 hover:bg-primary/90 transition-colors disabled:opacity-50" type="submit" disabled={submitting || !siteKey || widget === "failed"} aria-busy={submitting}>
              <span suppressHydrationWarning>{t("submitBtn")}</span> <ArrowRight className="w-5 h-5" />
            </button>
          </form>
          {/* REG-002 AC2, PRV-002 AC1: why each field is collected, that names and results are kept, how to ask for deletion.
              The optional fields' purpose lines show only while the admin has turned those fields on. */}
          <div className="registration-security-note registration-data-notice flex items-start gap-2 text-xs text-muted-foreground mt-6 pt-4 border-t">
            <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-confirm-text" aria-hidden="true" />
            <div className="flex flex-col gap-1.5">
              <p className="font-semibold text-foreground">{t("dataUseTitle")}</p>
              <p>{t(showName ? "purposeName" : "purposeNameHidden")}</p>
              {!showName && <p className="registration-purpose-nickname">{t("purposeNickname")}</p>}
              <p>{t("purposeAge")}</p>
              <p>{t("purposeSex")}</p>
              {registerCheck && <p className="registration-purpose-register">{t("purposeRegister")}</p>}
              {contactFields.phone && <p className="registration-purpose-phone">{t("purposePhone")}</p>}
              {contactFields.email && <p className="registration-purpose-email">{t("purposeEmail")}</p>}
              <p>{t("retentionNote")}</p>
              <p>
                {t("deletionPrefix")}{" "}
                <a className="registration-deletion-link inline-flex min-h-11 items-center text-accent-text underline" href="https://www.skstvo.sk" target="_blank" rel="noopener noreferrer">{t("deletionLink")}</a>
              </p>
            </div>
          </div>
          <div className="registration-form-foot flex flex-col md:flex-row items-center justify-between text-xs text-muted-foreground mt-4 gap-2">
            <span className="flex items-center gap-1"><CircleHelp className="w-3.5 h-3.5" /> {t("helpText")}</span>
            <span>{tournamentInfo ? `${tournamentInfo.name} ${t("bulletSeparator")} ${tournamentInfo.date.slice(0, 4)}` : ""}</span>
          </div>
        </section>
        )}
      </div>
      <footer className="player-flow-footer flex flex-col md:flex-row items-center justify-between text-xs text-muted-foreground border-t pt-4 mt-8">
        <span>{t("footerSeries")}</span>
        <span>{t("footerWish")}</span>
      </footer>
    </main>
  );
}
