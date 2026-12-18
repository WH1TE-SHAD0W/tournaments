import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { createApp } from '../app.js';

const NO_CACHE = 'no-cache';
const IMMUTABLE = 'public, max-age=31536000, immutable';

describe('PLT-010 AC2 / PLT-008: cache rules for the built app', () => {
  let staticDir = '';
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    staticDir = mkdtempSync(join(tmpdir(), 'tournaments-cache-'));
    writeFileSync(join(staticDir, 'index.html'), '<!doctype html><html></html>');
    writeFileSync(join(staticDir, 'sw.js'), "console.log('sw');");
    writeFileSync(join(staticDir, 'manifest.webmanifest'), '{}');
    writeFileSync(join(staticDir, 'fixture.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    mkdirSync(join(staticDir, 'assets'));
    writeFileSync(join(staticDir, 'assets', 'index-abc123.js'), "console.log('ok');");
    app = createApp({ staticDir });
  });

  afterAll(() => {
    rmSync(staticDir, { recursive: true, force: true });
  });

  it('PLT-010 AC2: index.html answers with no-cache on / and on every path that falls back to the page', async () => {
    for (const path of ['/', '/index.html', '/tv', '/turnaj/tabulky', '/player?token=abc']) {
      const res = await app.request(path);
      assert.equal(res.status, 200, path);
      assert.equal(res.headers.get('cache-control'), NO_CACHE, path);
      assert.match(res.headers.get('content-type') ?? '', /text\/html/, path);
    }
  });

  it('PLT-010 AC2: sw.js and manifest.webmanifest answer with no-cache', async () => {
    for (const path of ['/sw.js', '/manifest.webmanifest']) {
      const res = await app.request(path);
      assert.equal(res.status, 200, path);
      assert.equal(res.headers.get('cache-control'), NO_CACHE, path);
    }
  });

  it('PLT-010 AC2: existing /assets/ files are immutable for a year', async () => {
    const res = await app.request('/assets/index-abc123.js');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), IMMUTABLE);
  });

  it('PLT-010 AC2: a missing /assets/ file answers 404 and never the page', async () => {
    for (const path of ['/assets/gone-zzz.js', '/assets/nested/gone.css']) {
      const res = await app.request(path);
      assert.equal(res.status, 404, path);
      assert.doesNotMatch(res.headers.get('content-type') ?? '', /text\/html/, path);
      assert.equal(res.headers.get('cache-control'), null, path);
    }
  });

  it('PLT-010 AC2: other static files get no cache header and the API is untouched', async () => {
    const icon = await app.request('/fixture.svg');
    assert.equal(icon.status, 200);
    assert.equal(icon.headers.get('cache-control'), null);
    const api = await app.request('/api/unknown');
    assert.equal(api.status, 404);
    assert.equal(api.headers.get('cache-control'), null);
  });
});
