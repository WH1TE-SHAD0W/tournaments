import { useTournamentId } from "@/lib/tournament-path";
import { useRef, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, TriangleAlert, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { randomRequestId } from "@/lib/rpc";
import { refereeMatchesKey, type RefereeCompletedMatch } from "./matches-query";
import { getRememberedRefereeName, rememberRefereeName } from "./referee-name";
import { postMatchOutcome, type OutcomeAnswer } from "./match-outcome";
import { useDialogFocus } from "./use-dialog-focus";
import "./referee-outcome.css";
import { PlayerName } from "@/components/PlayerName";
import { playerNameText } from "@/lib/player-name";

type CorrectReply = { correct: { version: number; status: "completed"; winner: "A" | "B"; sets: [number, number] } };
type SetScore = { pointsA: number; pointsB: number };
type PlayerBrief = { playerId: string; name: string; nickname?: string | null };
/** The server's knock-on preview (SCO-012 item 3, #415): only the parts the referee is shown. */
export type KnockOn = {
  standings: Array<{ groupId: string; groupName: string; after: PlayerBrief[] }>;
  qualifiers: { added: PlayerBrief[]; removed: PlayerBrief[]; seedsChanged: boolean; tieChanged?: boolean };
};

/** A point count is a whole number from 0 to 30 (the prototype's range); the server checks the set rules (RUL-001). */
const POINTS_MAX = 30;

/**
 * SCO-012 items 1 and 2: the referee corrects the score of one set of a completed match while its stage is open. Port of the
 * prototype's `sheet === "correction"` ("Opraviť skóre setu", "Uložiť opravu"). The prototype's "DÔVOD OPRAVY" field is left out:
 * no requirement asks for a reason, and free text cannot be anonymised (PRV-004). The whole list of sets is sent with the one
 * set changed; the server answers with the new result. A failed send keeps every typed value, and a retry of the same
 * correction keeps its request id, so a stored answer comes back and nothing is applied twice.
 *
 * SCO-012 item 3 (#415): a correction that changes who advances is refused with KNOCK_ON_CONFIRM_REQUIRED; the sheet then
 * reads its knock-on effect (`correct/preview`), shows who advances and who no longer does, a group's new order and a moved
 * seed order, and the button confirms it (the same body with `confirm`). No v0 design covers this step; it is composed
 * from the sheet's own alert and hint parts (ADR 0015). Changing any value drops the shown effect.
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
  const tournamentId = useTournamentId();
  const queryClient = useQueryClient();
  const sheet = useRef<HTMLElement>(null);
  const [setIndex, setSetIndex] = useState(0);
  const [scoreA, setScoreA] = useState(String(match.sets[0]?.pointsA ?? 0));
  const [scoreB, setScoreB] = useState(String(match.sets[0]?.pointsB ?? 0));
  const [name, setName] = useState(getRememberedRefereeName);
  const [fieldError, setFieldError] = useState("");
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [error, setError] = useState("");
  const [knock, setKnock] = useState<KnockOn | null>(null);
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
    setKnock(null);
  };

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy.current) return;
    const cleanName = name.trim();
    if (cleanName.length < 1 || cleanName.length > 40) {
      setFieldError(t("start.error_name"));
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
    const confirm = knock !== null;
    const key = JSON.stringify({ sets, name: cleanName, version: match.version, confirm });
    if (pending.current?.key !== key) pending.current = { key, requestId: randomRequestId() };
    const requestId = pending.current.requestId;
    busy.current = true;
    setSending(true);
    setError("");
    setFieldError("");
    const answer: OutcomeAnswer<CorrectReply> = await postMatchOutcome<CorrectReply>(match.id, "correct", requestId, {
      version: match.version,
      refereeName: cleanName,
      sets,
      ...(confirm ? { confirm: true } : {}),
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
      void navigate({ to: "/t/$tournamentId/referee/pin", params: { tournamentId }, replace: true });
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
    if (answer.code === "KNOCK_ON_CONFIRM_REQUIRED") {
      // SCO-012 item 3: read what the correction would change, show it, and let the referee confirm it.
      busy.current = true;
      setSending(true);
      const shown = await postMatchOutcome<{ preview: KnockOn }>(match.id, "correct/preview", randomRequestId(), {
        version: match.version,
        refereeName: cleanName,
        sets,
      });
      busy.current = false;
      setSending(false);
      if (shown.kind === "applied") setKnock(shown.body.preview);
      else setError(t("correction.knock_on_failed"));
      return;
    }
    if (answer.code === "CORRECTION_WINNER_BLOCKED") {
      // The match is still open for a correction, but other matches rest on its result: the referee is told why and keeps the input.
      setError(t("correction.winner_blocked"));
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
              <PlayerName player={match.playerA} />
              <input id="ref-correction-score-a" type="number" inputMode="numeric" min={0} max={POINTS_MAX} value={scoreA} disabled={sending} onChange={(event) => { setScoreA(event.target.value); setFieldError(""); setKnock(null); }} />
            </label>
            <span aria-hidden="true">{t("list.versus")}</span>
            <label className="ref-label" htmlFor="ref-correction-score-b">
              <PlayerName player={match.playerB} />
              <input id="ref-correction-score-b" type="number" inputMode="numeric" min={0} max={POINTS_MAX} value={scoreB} disabled={sending} onChange={(event) => { setScoreB(event.target.value); setFieldError(""); setKnock(null); }} />
            </label>
          </div>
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
          {knock && <KnockOnNotice knock={knock} />}

          <button type="submit" className="ref-primary-button ref-outcome-action" disabled={sending} aria-busy={sending}>
            {sending ? t("correction.sending") : retry ? t("correction.retry") : knock ? t("correction.knock_on_confirm") : t("correction.confirm")} <Check />
          </button>
          <button type="button" className="ref-sheet-text-button ref-outcome-action" disabled={sending} onClick={onClose}>
            {t("correction.cancel")}
          </button>
        </form>
      </section>
    </div>
  );
}

/** What a correction would change (SCO-012 item 3): who advances instead of whom, a group's new order, a moved seed order. */
function KnockOnNotice({ knock }: { knock: KnockOn }) {
  const { t } = useTranslation("referee");
  const { added, removed, seedsChanged, tieChanged } = knock.qualifiers;
  const groupsOnly = added.length === 0 && removed.length === 0 && !seedsChanged && knock.standings.length === 0;
  return (
    <div className="ref-knock-on" role="status">
      <div className="ref-outcome-alert"><TriangleAlert /><span><strong>{t("correction.knock_on_title")}</strong> {t("correction.knock_on_hint")}</span></div>
      <ul>
        {added.map((p) => <li key={`in-${p.playerId}`}>{t("correction.knock_on_advances", { name: playerNameText(p) })}</li>)}
        {removed.map((p) => <li key={`out-${p.playerId}`}>{t("correction.knock_on_drops", { name: playerNameText(p) })}</li>)}
        {knock.standings.map((g) => (
          <li key={`g-${g.groupId}`}>
            {t("correction.knock_on_group", { group: g.groupName, order: g.after.map((p, i) => `${i + 1}. ${playerNameText(p)}`).join(", ") })}
          </li>
        ))}
        {seedsChanged && <li>{t("correction.knock_on_seeds")}</li>}
        {groupsOnly && <li>{t(tieChanged ? "correction.knock_on_tie" : "correction.knock_on_placing")}</li>}
      </ul>
    </div>
  );
}
