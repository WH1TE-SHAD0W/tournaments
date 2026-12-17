import { useTranslation } from 'react-i18next';
import { BEST_OF_VALUES, type BestOf, type FormatChoice } from './setup-model';

interface BestOfFieldProps {
  id: string;
  label: string;
  /** The value shown: the chosen best-of, or `null` for "as the tournament" (only when `inherited` is given). */
  value: FormatChoice;
  /** The tournament's value, named in the "as the tournament" option. Omit it for a field without that option. */
  inherited?: BestOf;
  disabled?: boolean;
  onChange: (value: FormatChoice) => void;
}

/**
 * One best-of select (DIV-010): the prototype's "FORMÁT ZÁPASU · POČET SETOV" options, verbatim. A division field adds
 * the "as the tournament" option first, which removes its override.
 */
export function BestOfField({ id, label, value, inherited, disabled, onChange }: BestOfFieldProps) {
  const { t } = useTranslation('admin');
  return (
    <label className="admin-field" htmlFor={id}>
      {label}
      <select
        id={id}
        name={id}
        value={value === null ? 'inherit' : String(value)}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value === 'inherit' ? null : (Number(event.target.value) as BestOf))}
      >
        {inherited !== undefined && (
          <option value="inherit">{t('setup.division.asTournament', { value: t(`setup.format.short.${inherited}`) })}</option>
        )}
        {BEST_OF_VALUES.map((count) => (
          <option key={count} value={count}>
            {t(`setup.format.option.${count}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
