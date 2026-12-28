import type { MouseEvent, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Projector, Tv } from 'lucide-react';
import type { TvLook } from './tv-prefs';

/**
 * DSH-007 item 18: the button in the top panel that switches this TV between today's look and the projector mode. It
 * names the look it switches to, and shows and fades with the rotation controls (item 14).
 */
export function TvLookToggle({
  ref,
  look,
  awake,
  guard,
  onChange,
}: {
  ref: RefObject<HTMLButtonElement | null>;
  look: TvLook;
  awake: boolean;
  /** Takes away the click of a press that only woke the controls (item 14). */
  guard: (event: MouseEvent) => void;
  onChange: (look: TvLook) => void;
}) {
  const { t } = useTranslation('tv');
  const next: TvLook = look === 'projector' ? 'standard' : 'projector';
  const Icon = next === 'projector' ? Projector : Tv;
  return (
    <button
      ref={ref}
      type="button"
      className="tv-exit tv-look-toggle"
      data-awake={awake}
      onClickCapture={guard}
      onClick={() => onChange(next)}
    >
      <Icon aria-hidden="true" />
      {t(`look.${next}`)}
    </button>
  );
}
