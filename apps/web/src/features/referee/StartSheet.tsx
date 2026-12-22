import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeftRight, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { RefereeMatch } from "./matches-query";
import { getRememberedRefereeName } from "./referee-name";
import { NoShowTimer } from "./NoShowTimer";
import { PlayerName } from "@/components/PlayerName";

export type StartSheetProps = {
  match: RefereeMatch;
  tableLabel: string | null;
  /** Sends the start; resolves with the text of a refusal, or null when the match started or the sheet is closing. */
  onStart: (input: { refereeName: string; firstServer: "A" | "B"; startLeft: "A" | "B" }) => Promise<string | null>;
  onClose: () => void;
  /** Opens the walkover sheet for this match (SCO-010 item 1); the no-show prompt and the "Kontumácia" entry use it. */
  onWalkover?: () => void;
};

const FOCUSABLE = "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/**
 * SCO-003 AC1: the referee types a name (1 to 40 characters), sets the sides, chooses the first server and taps
 * "Začať zápas". SCO-015 AC1 to AC3: the players stand in two columns as the referee sees them at the table (player A on
 * the left at first); the swap button exchanges the columns; a circle under each name (one radio group) marks the first
 * server, none is filled at first and the start button stays disabled until one is.
 * Composed from the prototype's action sheet, name field, selection accent and start button (ADR 0015). While a start is on its
 * way nothing closes the sheet (close, Escape, backdrop and Cancel are ignored), so the answer lands where it was asked.
 * Tab stays inside the sheet; Escape closes it from anywhere; focus goes back to the row that opened it.
 */
export function StartSheet({ match, tableLabel, onStart, onClose, onWalkover }: StartSheetProps) {
  const { t } = useTranslation("referee");
  const [name, setName] = useState(getRememberedRefereeName);
  const [server, setServer] = useState<"A" | "B" | "">("");
  const [left, setLeft] = useState<"A" | "B">("A");
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState<{ name?: string; server?: string }>({});
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  // SCO-015 AC1, AC2: the column order follows the side; who plays stays the same.
  const sides: ["A" | "B", "A" | "B"] = left === "A" ? ["A", "B"] : ["B", "A"];
  const nameOf = (side: "A" | "B") => (side === "A" ? match.playerA.name : match.playerB.name);

  const close = () => {
    if (!busyRef.current) onClose();
  };

  useEffect(() => {
    // The element that had focus when the sheet opened (the row) gets it back when the sheet goes away.
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    headingRef.current?.focus();
    return () => {
      opener.current?.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!busyRef.current) onClose();
        return;
      }
      const sheet = sheetRef.current;
      if (event.key !== "Tab" || !sheet) return;
      const items = Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !(active instanceof Node) || !sheet.contains(active);
      if (event.shiftKey && (active === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // One tap cannot start two matches: a second tap while the first is on its way does nothing.
    if (busyRef.current) return;
    const cleanName = name.trim();
    const next: { name?: string; server?: string } = {};
    if (cleanName.length < 1 || cleanName.length > 40) next.name = t("start.error_name");
    if (!server) next.server = t("start.error_server");
    setFieldError(next);
    if (next.name || next.server || !server) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    const refusal = await onStart({ refereeName: cleanName, firstServer: server, startLeft: left });
    busyRef.current = false;
    setBusy(false);
    if (refusal) setError(refusal);
  };

  return (
    <div className="ref-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section ref={sheetRef} className="ref-action-sheet" role="dialog" aria-modal="true" aria-labelledby="ref-start-title">
        <div className="ref-sheet-handle" />
        <div className="ref-sheet-heading">
          <div>
            {tableLabel && <span className="ref-kicker">{t("start.kicker", { label: tableLabel })}</span>}
            <h2 id="ref-start-title" ref={headingRef} tabIndex={-1}>{t("start.heading")}</h2>
          </div>
          <button type="button" className="ref-sheet-close" aria-label={t("start.close")} disabled={busy} onClick={close}><X /></button>
        </div>
        <form className="ref-sheet-content" onSubmit={submit} noValidate>
          <p>{t("start.intro")}</p>
          <label className="ref-label" htmlFor="ref-name">{t("start.name_label")}</label>
          <input
            id="ref-name"
            className="ref-name-input"
            autoComplete="name"
            maxLength={40}
            placeholder={t("start.name_placeholder")}
            value={name}
            onChange={(event) => { setName(event.target.value); setFieldError((cur) => ({ ...cur, name: undefined })); }}
            aria-invalid={Boolean(fieldError.name)}
            aria-describedby={fieldError.name ? "ref-name-error" : "ref-name-hint"}
          />
          {fieldError.name
            ? <p id="ref-name-error" className="ref-form-error" role="alert">{fieldError.name}</p>
            : <p id="ref-name-hint" className="ref-pin-hint">{t("start.name_hint")}</p>}
          <fieldset className="ref-sides" aria-describedby={fieldError.server ? "ref-server-error" : undefined}>
            <legend>{t("start.first_server")}</legend>
            <div className="ref-sides-row">
              {sides.map((side, column) => (
                <Fragment key={side}>
                  {column === 1 && (
                    <button
                      type="button"
                      className="ref-sides-swap"
                      aria-label={t("start.swap")}
                      disabled={busy}
                      onClick={() => setLeft((cur) => (cur === "A" ? "B" : "A"))}
                    >
                      <ArrowLeftRight aria-hidden="true" />
                    </button>
                  )}
                  <label className={server === side ? "ref-side ref-side-selected" : "ref-side"} data-side={column === 0 ? "left" : "right"}>
                    <span className="ref-side-place">{column === 0 ? t("start.side_left") : t("start.side_right")}</span>
                    <span className="ref-side-name"><PlayerName player={side === "A" ? match.playerA : match.playerB} /></span>
                    <span className="ref-side-serve" aria-hidden="true">{t("start.serve")}</span>
                    <input
                      type="radio"
                      className="ref-serve-ball"
                      name="ref-first-server"
                      value={side}
                      checked={server === side}
                      disabled={busy}
                      aria-label={nameOf(side)}
                      onChange={() => { setServer(side); setFieldError((cur) => ({ ...cur, server: undefined })); }}
                    />
                  </label>
                </Fragment>
              ))}
            </div>
          </fieldset>
          {fieldError.server && <p id="ref-server-error" className="ref-form-error" role="alert">{fieldError.server}</p>}
          {error && <p className="ref-sheet-error" role="alert">{error}</p>}
          {match.status === "called" && match.noShowAt && onWalkover && (
            <NoShowTimer calledAt={match.calledAt} noShowAt={match.noShowAt} onWalkover={onWalkover} />
          )}
          <button className="ref-start-button" type="submit" disabled={busy || !server} aria-busy={busy}>
            {busy ? t("start.starting") : t("start.button")}
          </button>
          <button className="ref-sheet-text-button" type="button" disabled={busy} onClick={close}>{t("start.cancel")}</button>
          {onWalkover && (
            <button className="ref-sheet-text-button ref-outcome-action" type="button" disabled={busy} onClick={onWalkover}>
              {t("walkover.open")}
            </button>
          )}
        </form>
      </section>
    </div>
  );
}
