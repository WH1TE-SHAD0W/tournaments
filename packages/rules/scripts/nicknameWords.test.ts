import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain .mjs script with no type declarations
import { GENERATED_FILE, VENDOR_DIR, readLists, render } from './nickname-words.mjs';

/** REG-008 item 15: the vendored lists are the published files, unchanged, and the generated module matches them. */
const sha256 = (name: string) => createHash('sha256').update(readFileSync(path.join(VENDOR_DIR, name))).digest('hex');
const text = (name: string) => readFileSync(path.join(VENDOR_DIR, name), 'utf8');

describe('REG-008: the vendored prohibited-word lists', () => {
  it('REG-008 AC15: cs and en are the LDNOOBW files at commit 5faf2ba4, unchanged', () => {
    expect(sha256('cs').slice(0, 16)).toBe('90706df86709bade');
    expect(sha256('en').slice(0, 16)).toBe('af851ecef1d5f212');
    const { cs, en, sk } = readLists();
    expect([cs.length, en.length, sk.length]).toEqual([41, 403, 140]);
  });

  it('REG-008 AC15: sk is a JSON array of strings from washyourmouthoutwithsoap 1.0.2', () => {
    const sk = JSON.parse(text('sk.json'));
    expect(Array.isArray(sk) && sk.every((entry: unknown) => typeof entry === 'string')).toBe(true);
  });

  it('REG-008 AC15: each list sits next to its licence and the README credits all three', () => {
    expect(text('LICENSE-LDNOOBW')).toContain('Attribution 4.0 International');
    expect(text('LICENSE-washyourmouthoutwithsoap')).toContain('Copyright (c) 2018 Andrew Sliwinski');
    const readme = text('README.md');
    for (const needle of ['5faf2ba42d7b1c0977169ec3611df25a3c08eb13', 'CC BY 4.0', 'washyourmouthoutwithsoap', '1.0.2', 'MIT', 'folded', 'excluded']) {
      expect(readme).toContain(needle);
    }
  });

  it('REG-008 AC15: src/nicknameWordList.ts is generated from the vendored files and up to date', () => {
    expect(readFileSync(GENERATED_FILE, 'utf8')).toBe(render(readLists()));
  });
});
