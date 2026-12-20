// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BrandLogo } from '../BrandLogo';
import { BRAND_LOGO_PATHS, BRAND_LOGO_VIEWBOX } from '../brand-logo';

const svgFile = readFileSync(resolve(__dirname, '../../assets/brand/choppa-logo.svg'), 'utf8');

describe('PLT-012 AC4: the in-app logo is the traced Choppa SVG', () => {
  it('PLT-012 AC4: the component draws exactly the shapes and viewBox of choppa-logo.svg', () => {
    expect(svgFile).toContain(`viewBox="${BRAND_LOGO_VIEWBOX}"`);
    const filePaths = [...svgFile.matchAll(/<path fill="([^"]+)" d="([^"]+)"\/>/g)].map((m) => ({ fill: m[1], d: m[2] }));
    expect(filePaths).toEqual(BRAND_LOGO_PATHS.map((p) => ({ fill: p.fill, d: p.d })));
  });

  it('PLT-012 AC4: the logo has a transparent background: an orange paddle and green bars only', () => {
    expect(BRAND_LOGO_PATHS.map((p) => p.fill)).toEqual(['#FF5100', '#16B57D']);
    expect(svgFile).not.toMatch(/<rect\b/);
  });

  it('PLT-012 AC4: renders decorative (hidden from assistive tech) with the caller\'s sizing class', () => {
    const { container } = render(<BrandLogo className="brand-mark" />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('class')).toBe('brand-mark');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelectorAll('path')).toHaveLength(2);
  });
});
