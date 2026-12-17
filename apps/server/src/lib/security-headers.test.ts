import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import { Hono } from 'hono';
import { createApp } from '../app.js';
import { buildCspHeader, securityHeaders } from './security-headers.js';

function assertSecurityHeaders(res: Response): void {
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

  const csp = res.headers.get('content-security-policy');
  assert.equal(csp, buildCspHeader());
  assert.ok(csp !== null);
  assert.match(csp, /\bdefault-src 'self'/);
  assert.match(csp, /\bscript-src 'self' https:\/\/challenges\.cloudflare\.com\b/);
  assert.match(csp, /\bframe-src https:\/\/challenges\.cloudflare\.com\b/);
  assert.match(csp, /\bconnect-src 'self' https:\/\/challenges\.cloudflare\.com\b/);
  assert.match(csp, /\bimg-src 'self' data:/);
  assert.match(csp, /\bobject-src 'none'/);
  assert.match(csp, /\bbase-uri 'self'/);
  assert.match(csp, /\bframe-ancestors 'none'/);
}

describe('PLT-006 CSP for the Sentry ingest host', () => {
  it('PLT-006 AC1: connect-src gains only the ingest origin from the DSN', () => {
    const csp = buildCspHeader('https://ingest.example.test/1');
    assert.match(
      csp,
      /\bconnect-src 'self' https:\/\/challenges\.cloudflare\.com https:\/\/ingest\.example\.test(;|$)/,
    );
    assert.equal(csp.includes('/1'), false);
  });

  it('PLT-006 AC1: with no (or an invalid) DSN the CSP is unchanged', () => {
    const base = buildCspHeader('');
    assert.equal(buildCspHeader(undefined), base);
    assert.equal(buildCspHeader('not a url'), base);
    assert.equal(buildCspHeader('https://*/1'), base);
    assert.equal(buildCspHeader('https://*.example.test/1'), base);
    assert.equal(buildCspHeader('http://ingest.example.test/1'), base);
    assert.equal(buildCspHeader('https://ingest.example.test;x/1'), base);
    assert.equal(base.includes('ingest'), false);
  });
});

describe('securityHeaders', () => {
  it('PLT-003 AC1: API responses send Referrer-Policy, X-Content-Type-Options, and CSP', async () => {
    const app = createApp({
      staticDir: join(tmpdir(), 'tournaments-nonexistent-static-dir'),
    });

    const apiRootRes = await app.request('/api');
    assert.equal(apiRootRes.status, 404);
    assertSecurityHeaders(apiRootRes);

    const apiNestedRes = await app.request('/api/unknown');
    assert.equal(apiNestedRes.status, 404);
    assertSecurityHeaders(apiNestedRes);

    const notFoundRes = await app.request('/no-spa-here');
    assert.equal(notFoundRes.status, 404);
    assertSecurityHeaders(notFoundRes);
  });

  it('PLT-003 AC1: error responses still include all security headers', async () => {
    const app = new Hono().use('*', securityHeaders()).get('/boom', () => {
      throw new Error('boom');
    });

    const res = await app.request('/boom');
    assert.equal(res.status, 500);
    assertSecurityHeaders(res);
  });

  it('PRV-005 AC2: SPA pages and static assets send Referrer-Policy: no-referrer and security headers', async () => {
    const staticDir = mkdtempSync(join(tmpdir(), 'tournaments-spa-'));
    try {
      writeFileSync(join(staticDir, 'index.html'), '<!doctype html><html></html>');
      mkdirSync(join(staticDir, 'assets'), { recursive: true });
      writeFileSync(join(staticDir, 'assets', 'app.js'), "console.log('ok');");

      const app = createApp({ staticDir });

      const rootRes = await app.request('/');
      assert.equal(rootRes.status, 200);
      assertSecurityHeaders(rootRes);

      const fallbackRes = await app.request('/turnaj/tabulky');
      assert.equal(fallbackRes.status, 200);
      assertSecurityHeaders(fallbackRes);

      const assetRes = await app.request('/assets/app.js');
      assert.equal(assetRes.status, 200);
      assertSecurityHeaders(assetRes);

      const apiRes = await app.request('/api/health');
      assert.equal(apiRes.status, 404);
      assertSecurityHeaders(apiRes);
    } finally {
      rmSync(staticDir, { recursive: true, force: true });
    }
  });
});
