import { useRef, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { randomRequestId } from "@/lib/rpc";
import { refereeMatchesKey, type RefereeCompletedMatch } from "./matches-query";
import { getRememberedRefereeName, rememberRefereeName } from "./referee-name";
import { postMatchOutcome, type OutcomeAnswer } from "./match-outcome";
import { useDialogFocus } from "./use-dialog-focus";
import "./referee-outcome.css";

type CorrectReply = { correct: { version: number; status: "completed"; winner: "A" | "B"; sets: [number, number] } };
type SetScore = { pointsA: number; pointsB: number };

/** The reason is 1 to 200 characters (the server's limit, SCO-012 AC2); the score is a whole number from 0 to 30 (the prototype's range). */
const REASON_MAX = 200;
const POINTS_MAX = 30;

/**
 * SCO-012 items 1 and 2: the referee corrects the score of one set of a completed match while its stage is open. Port of the
 * prototype's `sheet === "correction"` ("Opraviť skóre setu", "DÔVOD OPRAVY", "Uložiť opravu"). The whole list of sets is sent
 * with the one set changed; the server answers with the new result. A failed send keeps every typed value, and a retry of the
 * same correction keeps its request id, so a stored answer comes back and nothing is applied twice.
 */
export function CorrectionSheet({
  match,
  onDone,
  onClose,
}: {
  match: RefereeCompletedMatch;
  /** The correction is saved (status) or the match can no longer take one (alert): the sheet closes with this text for the list. */
  onDone: (notice: string, tone: "status" | "alert") => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("referee");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const sheet = useRef<HTMLElement>(null);
  const [setIndex, setSetIndex] = useState(0);
  const [scoreA, setScoreA] = useState(String(match.sets[0]?.pointsA ?? 0));
  const [scoreB, setScoreB] = useState(String(match.sets[0]?.pointsB ?? 0));
  const [reason, setReason] = useState("");
  const [name, setName] = useState(getRememberedRefereeName);
  const [fieldError, setFieldError] = useState("");
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [error, setError] = useState("");
  // The request id of the correction on its way: the same on every retry of the same change, a new one for any other change.
  const pending = useRef<{ key: string; requestId: string } | null>(null);
  const busy = useRef(false);

  useDialogFocus(sheet, onClose);

  const chooseSet = (index: number) => {
    setSetIndex(index);
    setScoreA(String(match.sets[index]?.pointsA ?? 0));
    setScoreB(String(match.sets[index]?.pointsB ?? 0));
    setFieldError("");
    setError("");
  };

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy.current) return;
    const cleanName = name.trim();
    const cleanReason = reason.trim();
    if (cleanName.length < 1 || cleanName.length > 40) {
      setFieldError(t("start.error_name"));
      return;
    }
    if (cleanReason.length < 1 || cleanReason.length > REASON_MAX) {
      setFieldError(t("correction.reason_error"));
      return;
    }
    const a = Number(scoreA);
    const b = Number(scoreB);
    const valid = (n: number) => Number.isInteger(n) && n >= 0 && n <= POINTS_MAX;
    if (scoreA.trim() === "" || scoreB.trim() === "" || !valid(a) || !valid(b)) {
      setFieldError(t("correction.score_error"));
      return;
    }
    const sets: SetScore[] = match.sets.map((s, i) => (i === setIndex ? { pointsA: a, pointsB: b } : { pointsA: s.pointsA, pointsB: s.pointsB }));
    const key = JSON.stringify({ sets, reason: cleanReason, name: cleanName, version: match.version });
    if (pending.current?.key !== key) pending.current = { key, requestId: randomRequestId() };
    const requestId = pending.current.requestId;
    busy.current = true;
    setSending(true);
    setError("");
    setFieldError("");
    const answer: OutcomeAnswer<CorrectReply> = await postMatchOutcome<CorrectReply>(match.id, "correct", requestId, {
      version: match.version,
      refereeName: cleanName,
      reason: cleanReason,
      sets,
    });
    busy.current = false;
    setSending(false);
    if (answer.kind === "no-answer") {
      setRetry(true);
      setError(t("correction.no_answer"));
      return;
    }
    if (answer.kind === "applied") {
      pending.current = null;
      rememberRefereeName(cleanName);
      void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
      onDone(t("correction.done", { n: setIndex + 1, a, b }), "status");
      return;
    }
    // A refusal is final for this request id: the next try is a new request.
    pending.current = null;
    setRetry(false);
    if (answer.code === "SESSION") {
      void navigate({ to: "/referee/pin", replace: true });
      return;
    }
    void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
    if (answer.code === "STALE_VERSION") {
      setError(t("correction.stale"));
      return;
    }
    if (answer.code === "INVALID_STATE" || answer.code === "NOT_FOUND") {
      onDone(t("correction.not_possible"), "alert");
      return;
    }
    if (answer.code === "VALIDATION_ERROR") {
      setError(t("correction.invalid_score"));
      return;
    }
    setError(t("correction.other"));
  };

  return (
    <div className="ref-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !sending) onClose(); }}>
      <section ref={sheet} className="ref-action-sheet" role="dialog" aria-modal="true" aria-labelledby="ref-correction-title">
        <div className="ref-sheet-heading">
          <div>
            <h2 id="ref-correction-title">{t("correction.title")}</h2>
          </div>
          <button type="button" className="ref-sheet-close" aria-label={t("start.close")} disabled={sending} onClick={() => { if (!sending) onClose(); }}>
            <X />
          </button>
        </div>
        <form className="ref-sheet-content" onSubmit={(event) => void send(event)} noValidate>
          <p>{t("correction.intro")}</p>
          <label className="ref-label" htmlFor="ref-correction-set">{t("correction.set_label")}</label>
          <div className="ref-select-wrap">
            <select
              id="ref-correction-set"
              className="ref-set-select"
              value={setIndex}
              disabled={sending}
              onChange={(event) => chooseSet(Number(event.target.value))}
            >
              {match.sets.map((_, index) => (
                <option key={index} value={index}>{t("correction.set_option", { n: index + 1 })}</option>
              ))}
            </select>
            <ChevronDown />
          </div>
          <div className="ref-correction-pair">
            <label className="ref-label" htmlFor="ref-correction-score-a">
              {match.playerA.name}
              <input id="ref-correction-score-a" type="number" inputMode="numeric" min={0} max={POINTS_MAX} value={scoreA} disabled={sending} onChange={(event) => { setScoreA(event.target.value); setFieldError(""); }} />
            </label>
            <span aria-hidden="true">{t("list.versus")}</span>
            <label className="ref-label" htmlFor="ref-correction-score-b">
              {match.playerB.name}
              <input id="ref-correction-score-b" type="number" inputMode="numeric" min={0} max={POINTS_MAX} value={scoreB} disabled={sending} onChange={(event) => { setScoreB(event.target.value); setFieldError(""); }} />
            </label>
          </div>
          <label className="ref-label" htmlFor="ref-correction-reason">
            {t("correction.reason_label")}
            <textarea
              id="ref-correction-reason"
              maxLength={REASON_MAX}
              placeholder={t("correction.reason_placeholder")}
              value={reason}
              disabled={sending}
              onChange={(event) => { setReason(event.target.value); setFieldError(""); }}
            />
          </label>

          <label className="ref-label" htmlFor="ref-correction-name">{t("start.name_label")}</label>
          <input
            id="ref-correction-name"
            className="ref-name-input"
            autoComplete="name"
            maxLength={40}
            placeholder={t("start.name_placeholder")}
            value={name}
            disabled={sending}
            onChange={(event) => { setName(event.target.value); setFieldError(""); }}
          />
          {fieldError && <p className="ref-form-error" role="alert">{fieldError}</p>}
          {error && <p className="ref-sheet-error" role="alert">{error}</p>}

          <button type="submit" className="ref-primary-button ref-outcome-action" disabled={sending} aria-busy={sending}>
            {sending ? t("correction.sending") : retry ? t("correction.retry") : t("correction.confirm")} <Check />
          </button>
          <button type="button" className="ref-sheet-text-button ref-outcome-action" disabled={sending} onClick={onClose}>
            {t("correction.cancel")}
          </button>
        </form>
      </section>
    </div>
  );
}
