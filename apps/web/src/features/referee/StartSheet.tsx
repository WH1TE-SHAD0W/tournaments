import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { RefereeMatch } from "./matches-query";
import { getRememberedRefereeName } from "./referee-name";

export type StartSheetProps = {
  match: RefereeMatch;
  tableLabel: string | null;
  /** Sends the start; resolves with the text of a refusal, or null when the match started. */
  onStart: (input: { refereeName: string; firstServer: "A" | "B" }) => Promise<string | null>;
  onClose: () => void;
};

/**
 * SCO-003 AC1: the referee types a name (1 to 40 characters), chooses the first server and taps "Začať zápas".
 * Composed from the prototype's action sheet, name field, option buttons and start button.
 */
export function StartSheet({ match, tableLabel, onStart, onClose }: StartSheetProps) {
  const { t } = useTranslation("referee");
  const [name, setName] = useState(getRememberedRefereeName);
  const [server, setServer] = useState<"A" | "B" | "">("");
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState<{ name?: string; server?: string }>({});
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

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
    const refusal = await onStart({ refereeName: cleanName, firstServer: server });
    busyRef.current = false;
    setBusy(false);
    if (refusal) setError(refusal);
  };

  return (
    <div className="ref-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="ref-action-sheet" role="dialog" aria-modal="true" aria-labelledby="ref-start-title" onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
        <div className="ref-sheet-handle" />
        <div className="ref-sheet-heading">
          <div>
            {tableLabel && <span className="ref-kicker">{t("start.kicker", { label: tableLabel })}</span>}
            <h2 id="ref-start-title" ref={headingRef} tabIndex={-1}>{t("start.heading")}</h2>
          </div>
          <button type="button" className="ref-sheet-close" aria-label={t("start.close")} onClick={onClose}><X /></button>
        </div>
        <form className="ref-sheet-content" onSubmit={submit} noValidate>
          <p>{t("start.intro")}</p>
          <div className="ref-finish-score">
            <span>{match.playerA.name}</span>
            <strong>{t("list.versus")}</strong>
            <span>{match.playerB.name}</span>
          </div>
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
          <fieldset className="ref-winner-select" aria-describedby={fieldError.server ? "ref-server-error" : undefined}>
            <legend>{t("start.first_server")}</legend>
            {(["A", "B"] as const).map((side) => (
              <button
                key={side}
                type="button"
                className={server === side ? "winner-selected" : ""}
                aria-pressed={server === side}
                onClick={() => { setServer(side); setFieldError((cur) => ({ ...cur, server: undefined })); }}
              >
                {side === "A" ? match.playerA.name : match.playerB.name}
                {server === side && <Check />}
              </button>
            ))}
          </fieldset>
          {fieldError.server && <p id="ref-server-error" className="ref-form-error" role="alert">{fieldError.server}</p>}
          {error && <p className="ref-sheet-error" role="alert">{error}</p>}
          <button className="ref-start-button" type="submit" disabled={busy} aria-busy={busy}>
            {busy ? t("start.starting") : t("start.button")}
          </button>
          <button className="ref-sheet-text-button" type="button" onClick={onClose}>{t("start.cancel")}</button>
        </form>
      </section>
    </div>
  );
}
