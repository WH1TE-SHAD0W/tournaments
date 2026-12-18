import { useTournamentId } from "@/lib/tournament-path";
import { useRef, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ChevronDown, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { randomRequestId } from "@/lib/rpc";
import { refereeMatchesKey, type RefereeMatch } from "./matches-query";
import { getRememberedRefereeName, rememberRefereeName } from "./referee-name";
import { ISSUE_KINDS, postMatchOutcome, type IssueKind, type OutcomeAnswer } from "./match-outcome";
import { useDialogFocus } from "./use-dialog-focus";
import "./referee-outcome.css";

type FlagReply = { id: string; kind: IssueKind; alreadyOpen: boolean };

/**
 * SCO-010 item 3 (port of the prototype's "Nahlásiť problém", `sheet === "issue"`): the referee picks one of the three
 * kinds (injury, dispute, table problem) and sends the flag with the typed name. There is no other kind and no note.
 * A failed send keeps the choice and the name; a retry of the same choice keeps its request id. A second open flag of the
 * same kind is answered with the first (`alreadyOpen`), which the referee sees as a sent flag.
 */
export function IssueSheet({
  match,
  tableLabel,
  onDone,
  onClose,
}: {
  match: RefereeMatch;
  tableLabel: string | null;
  onDone: (notice: string, tone: "status" | "alert") => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("referee");
  const navigate = useNavigate();
  const tournamentId = useTournamentId();
  const queryClient = useQueryClient();
  const sheet = useRef<HTMLElement>(null);
  const [kind, setKind] = useState<IssueKind | "">("");
  const [name, setName] = useState(getRememberedRefereeName);
  const [errors, setErrors] = useState<{ kind?: string; name?: string }>({});
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ key: string; requestId: string } | null>(null);
  const busy = useRef(false);

  useDialogFocus(sheet, onClose);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    const cleanName = name.trim();
    const next: { kind?: string; name?: string } = {};
    if (!kind) next.kind = t("issue.error_kind");
    if (cleanName.length < 1 || cleanName.length > 40) next.name = t("start.error_name");
    setErrors(next);
    if (next.kind || next.name || !kind) return;
    const key = `${kind}|${cleanName}`;
    if (pending.current?.key !== key) pending.current = { key, requestId: randomRequestId() };
    const requestId = pending.current.requestId;
    busy.current = true;
    setSending(true);
    setError("");
    const answer: OutcomeAnswer<FlagReply> = await postMatchOutcome<FlagReply>(match.id, "flag", requestId, {
      kind,
      refereeName: cleanName,
    });
    busy.current = false;
    setSending(false);
    if (answer.kind === "no-answer") {
      setRetry(true);
      setError(t("issue.no_answer"));
      return;
    }
    if (answer.kind === "applied") {
      pending.current = null;
      setRetry(false);
      rememberRefereeName(cleanName);
      onDone(t(answer.body.alreadyOpen ? "issue.sent_already" : "issue.sent"), "status");
      return;
    }
    pending.current = null;
    setRetry(false);
    if (answer.code === "SESSION") {
      void navigate({ to: "/t/$tournamentId/referee/pin", params: { tournamentId }, replace: true });
      return;
    }
    if (answer.code === "INVALID_STATE") {
      void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
      onDone(t("issue.refused"), "alert");
      return;
    }
    if (answer.code === "NOT_FOUND") {
      void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
      onDone(t("issue.not_found"), "alert");
      return;
    }
    setError(t("issue.other"));
  };

  return (
    <div className="ref-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !sending) onClose(); }}>
      <section ref={sheet} className="ref-action-sheet" role="dialog" aria-modal="true" aria-labelledby="ref-issue-title">
        <div className="ref-sheet-heading">
          <div>
            {tableLabel && <span className="ref-kicker">{t("start.kicker", { label: tableLabel })}</span>}
            <h2 id="ref-issue-title">{t("issue.title")}</h2>
          </div>
          <button type="button" className="ref-sheet-close" aria-label={t("start.close")} disabled={sending} onClick={() => { if (!sending) onClose(); }}>
            <X />
          </button>
        </div>
        <form className="ref-sheet-content" onSubmit={(event) => void send(event)} noValidate>
          <p>{t("issue.intro")}</p>
          <label className="ref-label" htmlFor="ref-issue-kind">{t("issue.kind_label")}</label>
          <div className="ref-select-wrap">
            <select
              id="ref-issue-kind"
              value={kind}
              disabled={sending}
              aria-invalid={Boolean(errors.kind)}
              onChange={(event) => { setKind(event.target.value as IssueKind | ""); setErrors((cur) => ({ ...cur, kind: undefined })); }}
            >
              <option value="">{t("issue.kind_placeholder")}</option>
              {ISSUE_KINDS.map((k) => (
                <option key={k} value={k}>{t(KIND_KEY[k])}</option>
              ))}
            </select>
            <ChevronDown />
          </div>
          {errors.kind && <p className="ref-form-error" role="alert">{errors.kind}</p>}

          <label className="ref-label" htmlFor="ref-issue-name">{t("start.name_label")}</label>
          <input
            id="ref-issue-name"
            className="ref-name-input"
            autoComplete="name"
            maxLength={40}
            placeholder={t("start.name_placeholder")}
            value={name}
            disabled={sending}
            onChange={(event) => { setName(event.target.value); setErrors((cur) => ({ ...cur, name: undefined })); }}
            aria-invalid={Boolean(errors.name)}
          />
          {errors.name && <p className="ref-form-error" role="alert">{errors.name}</p>}
          {error && <p className="ref-sheet-error" role="alert">{error}</p>}

          <button type="submit" className="ref-primary-button ref-outcome-action" disabled={sending} aria-busy={sending}>
            {sending ? t("issue.sending") : retry ? t("issue.retry") : t("issue.submit")} <ArrowRight />
          </button>
          <button type="button" className="ref-sheet-text-button ref-outcome-action" disabled={sending} onClick={onClose}>
            {t("issue.cancel")}
          </button>
        </form>
      </section>
    </div>
  );
}

const KIND_KEY = {
  injury: "issue.kind_injury",
  dispute: "issue.kind_dispute",
  table_problem: "issue.kind_table_problem",
} as const satisfies Record<IssueKind, string>;
