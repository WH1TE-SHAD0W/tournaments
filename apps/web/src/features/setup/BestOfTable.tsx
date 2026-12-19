import type { CSSProperties } from 'react';
import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFormatKeyLabel } from './format-labels';
import { BEST_OF_VALUES, type BestOf, type FormatChoice, type FormatKey } from './setup-model';
import './best-of-table.css';

interface BestOfTableProps {
  /** A prefix for the element ids, unique on the page. */
  id: string;
  /** The rows shown, in order (FORMAT_KEYS or a part of it). */
  rows: readonly FormatKey[];
  /** The value shown for a row: the chosen best-of, or `null` for "Ako turnaj" (only with `inherited`). */
  value: (key: FormatKey) => FormatChoice;
  /** The tournament's values: given, the table has the fourth column "Ako turnaj" (a division's table, DIV-010 item 2). */
  inherited?: Record<FormatKey, BestOf>;
  disabled?: boolean;
  onChange: (key: FormatKey, value: FormatChoice) => void;
}

/**
 * DIV-010 items 1 and 2 (owner request on #1279): the match format as a table of checkpoints. Columns Najlepší z 3 / z 5 /
 * zo 7 (and, for a division, Ako turnaj); one row per stage. Each checkpoint is a toggle button (`aria-pressed`) in the
 * console's button style, the selected one the orange primary button with a check, as the tables picker (TAB-001).
 * Its name says the row and the column, so a screen reader reads both.
 */
export function BestOfTable({ id, rows, value, inherited, disabled, onChange }: BestOfTableProps) {
  const { t } = useTranslation('admin');
  const labelOf = useFormatKeyLabel();
  const columns: FormatChoice[] = [...BEST_OF_VALUES, ...(inherited ? [null] : [])];
  const columnName = (choice: FormatChoice) => (choice === null ? t('setup.format.asTournament') : t(`setup.format.short.${choice}`));
  return (
    <table className="admin-best-of-table" id={id} style={{ '--best-of-columns': columns.length } as CSSProperties}>
      <thead>
        <tr>
          <th scope="col">
            <span className="admin-sr-only">{t('setup.format.stage')}</span>
          </th>
          {columns.map((choice) => (
            <th scope="col" key={String(choice)}>
              {columnName(choice)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((key) => {
          const shown = value(key);
          return (
            <tr key={key}>
              <th scope="row" id={`${id}-${key}`}>
                {labelOf(key)}
              </th>
              {columns.map((choice) => {
                const selected = shown === choice;
                return (
                  <td key={String(choice)}>
                    <button
                      type="button"
                      id={`${id}-${key}-${choice ?? 'inherit'}`}
                      className={`${selected ? 'admin-primary-button' : 'admin-secondary-button'} admin-best-of-pick`}
                      aria-pressed={selected}
                      aria-label={`${labelOf(key)}: ${choice === null && inherited ? t('setup.division.asTournament', { value: t(`setup.format.short.${inherited[key]}`) }) : columnName(choice)}`}
                      disabled={disabled}
                      onClick={() => {
                        if (!selected) onChange(key, choice);
                      }}
                    >
                      {selected && <Check aria-hidden="true" />}
                      <span aria-hidden="true">{choice === null && inherited ? inherited[key] : choice}</span>
                    </button>
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
