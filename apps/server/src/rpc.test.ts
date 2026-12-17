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

    // Neither file has a runtime import from the server, except the named pure module.
    for (const source of [rpcSource, apiSource]) {
      const runtimeServerImports = [...source.matchAll(/import\s+(?!type\b)[^;]*?from\s+['"](@tournaments\/server[^'"]*)['"]/g)].map((m) => m[1]);
      expect(runtimeServerImports.filter((from) => from !== allowedRuntime)).toEqual([]);
    }

    // That module itself imports nothing from node or the server.
    const errorsSource = read('./lib/errors.ts');
    const errorsImports = [...errorsSource.matchAll(/(?:import|export)[^;]*?from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(errorsImports.filter((from) => from.startsWith('node:') || from.startsWith('.') || from.startsWith('@tournaments/server'))).toEqual([]);
  });
});
