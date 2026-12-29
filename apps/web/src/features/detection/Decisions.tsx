import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { setDecision, type DecisionInput, type DetectionPerson, type DetectionPlayer } from './detection-api';

/** DET-008 item 1: whether confirming this person (or nobody, by hand) sets "SSTZ". What was set by hand wins. */
const activeFor = (player: DetectionPlayer, person: DetectionPerson | undefined) => player.licenceOverride ?? person?.licence === 'active';

interface Props {
  player: DetectionPlayer;
  busy: boolean;
  run: (call: () => Promise<unknown>) => void;
}

/**
 * The confirm button: it says what it does before the tap. A "Klub" player who would become "SSTZ" is asked first
 * (DET-008 item 1). Composed from the console's buttons and the state toggle's question (ADR 0015).
 */
function Confirm({ player, active, label, input, busy, run }: Props & { active: boolean; label: string; input: Omit<Extract<DecisionInput, { decision: 'confirmed' }>, 'sstz'> }) {
  const { t } = useTranslation('detections');
  const [asking, setAsking] = useState(false);
  const club = active && player.memberState === 'club';
  const send = () => run(() => setDecision(player.id, { ...input, ...(club ? { confirmClub: true } : {}), sstz: active }));
  if (asking) {
    return (
      <div className="detection-offer" role="group" aria-label={t('decide.askClub.confirm')}>
        <p>{t('decide.askClub.text')}</p>
        <button type="button" className="admin-secondary-button" autoFocus onClick={() => setAsking(false)}>
          {t('decide.askClub.cancel')}
        </button>
        <button
          type="button"
          className="admin-secondary-button"
          disabled={busy}
          onClick={() => {
            setAsking(false);
            send();
          }}
        >
          {t('decide.askClub.confirm')}
        </button>
      </div>
    );
  }
  return (
    <button type="button" className="admin-primary-button" disabled={busy} onClick={() => (club ? setAsking(true) : send())}>
      {label}
    </button>
  );
}

/** "Potvrdiť" on one found person (DET-008 item 1, DET-011 item 3: any of them, not only the likely one). */
export function PersonDecision({ person, ...props }: Props & { person: DetectionPerson }) {
  const { t } = useTranslation('detections');
  if (props.player.decision !== null) return null;
  const active = activeFor(props.player, person);
  return <Confirm {...props} active={active} label={t(active ? 'decide.asSstz' : 'decide.stays')} input={{ decision: 'confirmed', number: person.number }} />;
}

/** The player's own decisions: reject, take back, and confirm by hand with or without a registration number. */
export function DecisionControls({ player, busy, run }: Props) {
  const { t } = useTranslation('detections');
  const id = useId();
  const [number, setNumber] = useState('');
  const [askingUndo, setAskingUndo] = useState(false);

  if (player.decision !== null) {
    const undo = () => {
      setAskingUndo(false);
      run(() => setDecision(player.id, { decision: null }));
    };
    // Taking back a confirmation may set the player "Off", out of their category and group: that is asked first.
    const mayMove = player.decision === 'confirmed' && player.memberState === 'sstz';
    if (askingUndo) {
      return (
        <div className="detection-offer" role="group" aria-label={t('decide.askUndo.confirm')}>
          <p>{t('decide.askUndo.text')}</p>
          <button type="button" className="admin-secondary-button" autoFocus onClick={() => setAskingUndo(false)}>
            {t('decide.askClub.cancel')}
          </button>
          <button type="button" className="admin-secondary-button" disabled={busy} onClick={undo}>
            {t('decide.askUndo.confirm')}
          </button>
        </div>
      );
    }
    return (
      <div className="detection-controls detection-decision">
        <span>{t(`decide.made.${player.decision}`)}</span>
        <button type="button" className="admin-secondary-button" disabled={busy} onClick={() => (mayMove ? setAskingUndo(true) : undo())}>
          {t('decide.undo')}
        </button>
      </div>
    );
  }
  const typed = number.trim();
  const valid = typed === '' || /^\d{1,10}$/.test(typed);
  const known = player.people.find((person) => person.number === typed);
  const active = activeFor(player, known);
  const input: Omit<Extract<DecisionInput, { decision: 'confirmed' }>, 'sstz'> = typed === '' ? { decision: 'confirmed' } : { decision: 'confirmed', number: typed, typed: true };
  return (
    <div className="detection-decision">
      <button type="button" className="admin-secondary-button" disabled={busy} onClick={() => run(() => setDecision(player.id, { decision: 'rejected' }))}>
        {t(player.people.length > 0 ? 'decide.otherPerson' : 'decide.reject')}
      </button>
      <details>
        <summary>{t('decide.byHand')}</summary>
        <div className="detection-controls">
          <label htmlFor={id}>{t('decide.number')}</label>
          <input id={id} inputMode="numeric" autoComplete="off" maxLength={10} value={number} onChange={(event) => setNumber(event.target.value)} />
          <Confirm player={player} busy={busy || !valid} run={run} active={active} label={t(active ? 'decide.handAsSstz' : 'decide.handStays')} input={input} />
        </div>
        {!valid && <p className="admin-form-error" role="alert">{t('decide.numberInvalid')}</p>}
      </details>
    </div>
  );
}
