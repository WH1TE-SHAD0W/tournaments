import './tv-controls.css';
import { useEffect, useRef, useState, type FocusEvent, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, EyeOff, Pause, Play } from 'lucide-react';
import { TvFit } from './TvFit';
import { TV_TIME, tvCanHide, tvIsHidden, tvMinMs, tvPageMs, tvSteps, type TvSlide } from './rotation';
import { TV_TICK_MS, type TvRotation } from './useTvRotation';

/** The controls fade out this long after the last mouse move, touch or key press (DSH-007 item 14). */
export const TV_CONTROLS_MS = 5_000;

/** A preview's width inside its frame, in px. */
const PREVIEW_WIDTH = 316;
/** The room a preview keeps above the page's content for its heading, in the TV's own px. */
const PREVIEW_HEAD = 110;

/** Whether the element's focus came from the keyboard. */
function focusVisible(element: Element | null | undefined): boolean {
  try {
    return element?.matches(':focus-visible') ?? false;
  } catch {
    return true;
  }
}

/**
 * Whether the controls show: for a while after somebody moves, touches or types, and while the keyboard is on them.
 * `asleepAtPress` says whether they were faded out when the last press began: such a press only shows them (item 14).
 */
function useAwake(bar: RefObject<HTMLElement | null>, fits: boolean): { awake: boolean; asleepAtPress: RefObject<boolean> } {
  const asleepAtPress = useRef(false);
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    if (!fits) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: string | null = null;
    let shown = false;
    const sleep = () => {
      const focused = document.activeElement;
      if (focused && bar.current?.contains(focused) && focusVisible(focused)) timer = setTimeout(sleep, TV_CONTROLS_MS);
      else {
        shown = false;
        setAwake(false);
      }
    };
    const wake = () => {
      shown = true;
      setAwake(true);
      clearTimeout(timer);
      timer = setTimeout(sleep, TV_CONTROLS_MS);
    };
    // A browser can report a move when the page changes under a mouse that stands still.
    const move = (event: PointerEvent) => {
      const place = `${event.clientX},${event.clientY}`;
      if (place !== last) wake();
      last = place;
    };
    const press = () => {
      asleepAtPress.current = !shown;
      wake();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerdown', press);
    window.addEventListener('keydown', wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', press);
      asleepAtPress.current = false;
      window.removeEventListener('keydown', wake);
    };
  }, [bar, fits]);
  return { awake: awake || !fits, asleepAtPress };
}

/** The keys of item 15: arrows and Page Up/Down change the page, Space pauses unless a control has the keyboard. */
function useKeys({ skip, togglePause }: TvRotation, fits: boolean) {
  const actions = useRef({ skip, togglePause });
  useEffect(() => {
    actions.current = { skip, togglePause };
  });
  useEffect(() => {
    if (!fits) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') actions.current.skip(1);
      else if (event.key === 'ArrowLeft' || event.key === 'PageUp') actions.current.skip(-1);
      else if (event.key === ' ' && !(event.target instanceof Element && event.target.closest('button, a'))) actions.current.togglePause();
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fits]);
}

export interface TvControlsProps {
  rotation: TvRotation;
  /** Whether the screen has the TV layout; below it the controls are a plain row, without previews and keys (item 16). */
  fits: boolean;
  /** The room a page has on this TV, for the previews. */
  room: { width: number; height: number };
  nameOf: (step: TvSlide) => string;
  titleOf: (step: TvSlide) => string;
  contentOf: (step: TvSlide) => ReactNode;
}

/**
 * The rotation controls in the TV's footer (DSH-007 items 8 to 16, #1626), composed from the footer's own button: pause,
 * a dot per step with a live preview, the countdown, the page's time, and hiding the page. They stand over the footer and
 * take no height from the page.
 */
export function TvControls({ rotation, fits, room, nameOf, titleOf, contentOf }: TvControlsProps) {
  const { t } = useTranslation('tv');
  const bar = useRef<HTMLDivElement>(null);
  const { awake, asleepAtPress } = useAwake(bar, fits);
  useKeys(rotation, fits);
  const [pointed, setPointed] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);

  const { position, plan } = rotation;
  const steps = tvSteps(plan, position.turn);
  const keyOf = (step: TvSlide) => `${step.view}-${step.page}`;
  const current = keyOf(position);
  // A dot that went away under the mouse sends no leave event: its preview must not come back with it.
  const gone = (key: string | null) => key !== null && !steps.some((step) => keyOf(step) === key);
  if (gone(pointed)) setPointed(null);
  if (gone(focused)) setFocused(null);
  const name = nameOf(position);
  const ms = tvPageMs(position.view, plan);
  const hidden = tvIsHidden(position.view, plan);
  const seconds = (value: number) => t('controls.seconds', { seconds: Math.round(value / 1_000) });
  const previewed = fits && awake ? (pointed ?? focused) : null;
  // The bar runs to where the next look at the clock will find it, so it is full when the page changes.
  const filled = position.alone ? 1 : Math.min(1, (position.elapsed + TV_TICK_MS) / ms);

  return (
    <div
      ref={bar}
      className="tv-controls"
      role="group"
      aria-label={t('controls.label')}
      data-awake={awake}
      onClickCapture={(event) => {
        if (event.detail === 0 || !asleepAtPress.current) return;
        event.stopPropagation();
        // The press may have focused a button nobody saw: Space must pause, not press it (item 15).
        if (event.target instanceof Element) event.target.closest('button')?.blur();
      }}
    >
      <button type="button" className="tv-control" onClick={rotation.togglePause} aria-label={position.paused ? t('controls.resume') : t('controls.pause')}>
        {position.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
      </button>
      <div className="tv-dots" role="group" aria-label={t('controls.steps')}>
        {steps.map((step) => {
          const key = keyOf(step);
          const active = key === current;
          const stepHidden = tvIsHidden(step.view, plan);
          const stepName = nameOf(step);
          return (
            <div
              key={key}
              className="tv-dot-place"
              data-active={active}
              onPointerEnter={(event) => event.pointerType !== 'touch' && setPointed(key)}
              onPointerLeave={() => setPointed(null)}
            >
              <button
                type="button"
                className="tv-dot"
                data-step={key}
                data-hidden={stepHidden}
                aria-current={active ? 'true' : undefined}
                aria-label={t(stepHidden ? 'controls.goToHidden' : 'controls.goTo', { name: stepName })}
                onClick={() => rotation.open(step)}
                onFocus={(event: FocusEvent) => focusVisible(event.target) && setFocused(key)}
                onBlur={() => setFocused(null)}
              >
                <span className="tv-dot-track" aria-hidden="true">
                  {active && <span key={position.visit} className="tv-dot-fill" style={{ width: `${(filled * 100).toFixed(1)}%` }} />}
                </span>
              </button>
              {previewed === key && (
                <div className="tv-preview" aria-hidden="true" inert>
                  <TvPreview step={step} room={room} title={titleOf(step)}>
                    {contentOf(step)}
                  </TvPreview>
                  <div className="tv-preview-name">
                    <span>{stepHidden ? t('controls.hiddenName', { name: stepName }) : stepName}</span>
                    <span>{seconds(tvPageMs(step.view, plan))}</span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <span className="tv-countdown">
        {position.paused
          ? t('controls.standing')
          : position.alone
            ? ''
            : t('controls.next', { seconds: Math.max(0, Math.ceil((ms - position.elapsed) / 1_000)) })}
      </span>
      <button
        type="button"
        className="tv-control"
        onClick={rotation.toggleHidden}
        disabled={!hidden && !tvCanHide(position.view, plan)}
        aria-label={t(hidden ? 'controls.show' : 'controls.hide', { name })}
      >
        {hidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </button>
      <span className="tv-time-label">{t('controls.time')}</span>
      <button
        type="button"
        className="tv-control tv-control-text"
        onClick={() => rotation.changeTime(-TV_TIME.stepMs)}
        disabled={ms <= tvMinMs(position.view, plan)}
        aria-label={t('controls.shorterLabel', { name })}
      >
        {t('controls.shorter')}
      </button>
      <span className="tv-time">{seconds(ms)}</span>
      <button
        type="button"
        className="tv-control tv-control-text"
        onClick={() => rotation.changeTime(TV_TIME.stepMs)}
        disabled={ms >= TV_TIME.maxMs}
        aria-label={t('controls.longerLabel', { name })}
      >
        {t('controls.longer')}
      </button>
    </div>
  );
}

/** The page itself, live, at the TV's size and scaled down as a whole (item 9). */
function TvPreview({ step, room, title, children }: { step: TvSlide; room: { width: number; height: number }; title: string; children: ReactNode }) {
  const scale = PREVIEW_WIDTH / room.width;
  const height = room.height + PREVIEW_HEAD;
  return (
    <div className="tv-preview-frame" style={{ width: PREVIEW_WIDTH, height: Math.round(height * scale) }}>
      <div className="tv-preview-stage" data-view={step.view} style={{ width: room.width, height, transform: `scale(${scale})` }}>
        <div className="tv-preview-title">{title}</div>
        <TvFit>{children}</TvFit>
      </div>
    </div>
  );
}
