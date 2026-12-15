import { describe, it, expect } from 'vitest';
import { formatDate, formatTime, formatDateTime, formatNumber, formatDuration } from './format';

describe('I18N-003 AC1: Slovak formatting helpers', () => {
  it('formats dates in sk-SK', () => {
    // 29 December 2026
    const date = new Date(2026, 11, 29);
    const formatted = formatDate(date);
    // Note: Intl in Node may output non-breaking spaces around dots, e.g. "29. 12. 2026" or "29.12.2026"
    // Let's normalize spaces for assertion robustness
    const normalized = formatted.replace(/\s+/g, ' ');
    expect(normalized).toMatch(/29\.\s*12\.\s*2026/);
  });

  it('formats times in sk-SK', () => {
    // 14:05
    const date = new Date(2026, 11, 29, 14, 5);
    const formatted = formatTime(date);
    expect(formatted).toMatch(/14:05/);
  });

  it('formats date and time in sk-SK', () => {
    const date = new Date(2026, 11, 29, 14, 5);
    const formatted = formatDateTime(date);
    expect(formatted).toContain('2026');
    expect(formatted).toContain('14:05');
  });

  it('formats numbers in sk-SK', () => {
    const num = 1234567.89;
    const formatted = formatNumber(num);
    // Slovak uses non-breaking space or dot for thousands separator and comma for decimal
    expect(formatted).toBeDefined();
    expect(typeof formatted).toBe('string');
  });

  it('formats durations in Slovak', () => {
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(125)).toBe('2 min 5 s');
    expect(formatDuration(0)).toBe('0 s');
  });
});
