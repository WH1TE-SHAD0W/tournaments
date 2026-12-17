import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hc } from 'hono/client';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { AppType } from './rpc.js';

describe('RPC AppType export (PLT-001)', () => {
  it('PLT-001 AC5: hc<AppType> infers chained API routes and executes typed requests', async () => {
    const app = createApp({ staticDir: '__nonexistent__' });
    const client = hc<AppType>('http://localhost', {
      fetch: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
        Promise.resolve(app.request(input, init)),
    });

    expect(client.api.$path()).toBe('/api');
    expect(client.api.$url().toString()).toBe('http://localhost/api');

    const response = await client.api.$get();
    const status: 404 = response.status;
    const body = await response.json();
    const errorCode: string = body.code;

    expect(status).toBe(404);
    expect(errorCode).toBe('NOT_FOUND');
  });

  it('PLT-001 AC5: SPA client imports AppType as type-only without runtime server imports', () => {
    const read = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
    const rpcSource = read('../../web/src/lib/rpc.ts');
    const apiSource = read('../../web/src/lib/api.ts');
    // The one pure module of the server that the SPA may import at runtime (error codes and AppError).
    const allowedRuntime = '@tournaments/server/lib/errors';

    // AppType is imported type-only, in the file that uses it.
    expect(rpcSource).toMatch(/import\s+type\s+\{\s*AppType\s*\}\s+from\s+['"]@tournaments\/server\/rpc['"]/);

    // Every module specifier a source loads or re-exports: `import x from`, `import 'x'`, `import('x')`,
    // `export ... from 'x'`. Type-only imports and exports are left out, they are erased at build time.
    const runtimeSpecifiers = (source: string) => {
      const found: string[] = [];
      const patterns = [
        /\bimport\s+(?!type\b)[^;'"()]*?from\s*['"]([^'"]+)['"]/g,
        /\bimport\s*['"]([^'"]+)['"]/g,
        /\bimport\s*\(\s*['"]([^'"]+)['"]/g,
        /\bexport\s+(?!type\b)[^;'"]*?from\s*['"]([^'"]+)['"]/g,
      ];
      for (const pattern of patterns) for (const m of source.matchAll(pattern)) found.push(m[1]);
      return found;
    };

    // The matcher itself sees every form (a matcher that misses one would pass anything).
    expect(
      runtimeSpecifiers(`import a from 'x1';\nimport 'x2';\nconst m = await import('x3');\nexport { b } from 'x4';\nexport * from 'x5';\nimport type { T } from 'y1';\nexport type { U } from 'y2';`),
    ).toEqual(['x1', 'x2', 'x3', 'x4', 'x5']);

    // Neither file has a runtime import from the server, except the named pure module.
    for (const source of [rpcSource, apiSource]) {
      const fromServer = runtimeSpecifiers(source).filter((from) => from.startsWith('@tournaments/server'));
      expect(fromServer.filter((from) => from !== allowedRuntime)).toEqual([]);
    }

    // That module may load only zod at runtime (hono appears as types only): an allow-list.
    const errorsSource = read('./lib/errors.ts');
    expect(runtimeSpecifiers(errorsSource).filter((from) => from !== 'zod')).toEqual([]);
  });
});
