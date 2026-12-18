import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// PLT-010 item 3 (#1021): the brand link in the referee header is a 44 px target on the PIN screen too. The PIN screen
// loads referee.css and referee-polish.css but not referee-list.css, where the rule used to be. jsdom does no layout,
// so this checks the stylesheet; e2e/tap-targets.spec.ts measures the link in WebKit.
const css = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

describe('PLT-010 AC3: the referee PIN screen brand link', () => {
  it('PLT-010 AC3: the PIN screen imports the stylesheet that makes the header brand 44 px high', () => {
    const pin = css('pin.tsx');
    expect(pin).toMatch(/import ["']\.\/referee\.css["']/);
    expect(css('referee.css')).toMatch(/\.ref-header \.brand \{[^}]*min-height: 44px/);
  });
});
