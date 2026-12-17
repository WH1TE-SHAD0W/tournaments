// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('LIV-004 AC2: the browser code loads no server module at runtime', () => {
  it('LIV-004 AC2: no shipped file of lib/live imports from the server package or its folders', () => {
    const dir = new URL('./', import.meta.url);
    const shipped = readdirSync(dir).filter(
      (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && f !== 'test-support.ts',
    );
    expect(shipped).toEqual(expect.arrayContaining(['client.ts', 'keys.ts', 'protocol.ts', 'hooks.ts', 'provider.tsx', 'index.ts']));
    for (const file of shipped) {
      const source = readFileSync(new URL(file, dir), 'utf8');
      const specifiers = [
        ...source.matchAll(/\bimport\s+(?!type\b)[^;'"()]*?from\s*['"]([^'"]+)['"]/g),
        ...source.matchAll(/\bimport\s*['"]([^'"]+)['"]/g),
        ...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]/g),
        ...source.matchAll(/\bexport\s+(?!type\b)[^;'"]*?from\s*['"]([^'"]+)['"]/g),
      ].map((m) => m[1]!);
      expect(specifiers.filter((s) => /server|zod/.test(s)), file).toEqual([]);
    }
  });
});
