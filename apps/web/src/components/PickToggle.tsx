import './pick-toggle.css';
import type { ButtonHTMLAttributes } from 'react';

interface PickToggleProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'aria-pressed'> {
  /** On (the orange primary style, `aria-pressed`) or off (outline). Undefined: a plain outline button, not a toggle. */
  pressed?: boolean;
  /** A text label (a division's name) instead of a short number: the button takes its text's width. */
  wide?: boolean;
}

/**
 * One toggle button of a picker, shared by the tables picker in the settings (TablesPanel) and the groups page's
 * division toggles (DIV-013 item 1, #1321). Put it in an `li.admin-table-pick-item` of a `ul.admin-table-picker`.
 */
export function PickToggle({ pressed, wide = false, className, ...rest }: PickToggleProps) {
  return (
    <button
      type="button"
      className={[pressed ? 'admin-primary-button' : 'admin-secondary-button', 'admin-table-pick', wide ? 'admin-table-pick-wide' : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
      aria-pressed={pressed}
      {...rest}
    />
  );
}
