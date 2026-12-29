// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PlayerRegistration } from '../PlayerRegistration';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
const translation = { t: (key: string) => key };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: { tournament: { $get: async () => ({ json: async () => ({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }) } },
      register: { $post: vi.fn(), $get: async () => ({ json: async () => ({ open: true, fields: {} }) }) },
    },
  },
}));

const css = readFileSync(resolve(__dirname, '../../../styles/registration-rally.css'), 'utf8');

describe('REG-002: the decoration beside the form', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('REG-002: draws the table lines, the net and the ball, hidden from assistive technology', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const { container } = render(<PlayerRegistration />);
    const box = container.querySelector('.registration-graphic')!;
    expect(box.getAttribute('aria-hidden')).toBe('true');
    expect(box.classList.contains('h-24')).toBe(true);
    for (const part of ['rally-table', 'rally-centre', 'rally-net', 'rally-ring', 'rally-ball']) {
      expect(box.querySelector(`.${part}`), part).not.toBeNull();
    }
  });

  it('REG-002: stands still when the device asks for reduced motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.rally-ball, \.rally-ring \{ animation: none; \}/);
  });

  it('REG-002: takes its colours from the theme variables', () => {
    expect(css.replace(/\/\*.*?\*\//g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|:\s*white\b/i);
  });
});
