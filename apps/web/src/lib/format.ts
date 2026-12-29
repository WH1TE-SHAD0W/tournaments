/**
 * Slovak formatting helpers using Intl for dates, times, numbers, and durations.
 * Implements I18N-003 AC1.
 */

const LOCALE = 'sk-SK';

/**
 * Format a Date or date string to Slovak date format (e.g. "29. 12. 2026").
 */
export function formatDate(date: Date | string | number): string {
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(LOCALE, {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  }).format(d);
}

/**
 * Format a Date or date string to Slovak time format (e.g. "14:05").
 */
export function formatTime(date: Date | string | number): string {
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(LOCALE, {
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).format(d);
}

/**
 * Format a Date or date string to Slovak date and time format (e.g. "29. 12. 2026, 14:05").
 */
export function formatDateTime(date: Date | string | number): string {
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  return `${formatDate(d)}, ${formatTime(d)}`;
}

/**
 * ADM-003 item 10: day, month and time (e.g. "28. 12. 14:05"), with the year only when it is not this year's.
 */
export function formatRegistered(date: Date | string | number, now: Date = new Date()): string {
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  const day = new Intl.DateTimeFormat(LOCALE, {
    day: 'numeric',
    month: 'numeric',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(d);
  return `${day} ${formatTime(d)}`;
}

/**
 * Format a number according to sk-SK locale.
 */
export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(LOCALE, options).format(value);
}

/**
 * Format a duration in seconds into a readable Slovak duration string.
 */
export function formatDuration(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '0 s';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  if (mins === 0) {
    return `${secs} s`;
  }
  return `${mins} min ${secs} s`;
}
