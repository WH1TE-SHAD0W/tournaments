import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import PDFDocument from 'pdfkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../../app.js';
import { createMemoryBlobStore } from '../../../../lib/blob-store.js';
import type { Db } from '../../../../lib/db.js';
import { createTestDatabase } from '../../../../lib/test-db.js';
import { auditEntries } from '../../../audit/schema.js';
import { user } from '../../../auth/schema.js';
import { tournaments } from '../../../tournament/schema.js';
import { signIn } from '../../__tests__/fixture.js';
import { pdfPages } from '../../__tests__/pdf-text.js';
import { createFakeDiplomaAnalyzer, DiplomaAnalysisUnavailableError, type DiplomaAnalyzer } from '../analyzer.js';
import { DIPLOMA_SAMPLE_NAME } from '../template-service.js';
import { SVG_DIPLOMA, jpegDiplomaWithMetadata, pdfDiploma, pngDiploma } from './synthetic-diplomas.js';

const email = (label: string) => `${label}.${randomUUID().slice(0, 8)}@example.test`;

describe('ADM-015, ADM-017: diploma template routes', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let adminCookie: string;
  let files: { place1: Uint8Array; place2: Uint8Array; place3: Uint8Array };

  beforeAll(async () => {
    const test = await createTestDatabase();
    db = test.db;
    cleanup = test.cleanup;
    adminCookie = await signIn(db, email('admin'), 'platform_admin');
    files = { place1: await pdfDiploma(), place2: await pngDiploma(), place3: await jpegDiplomaWithMetadata() };
  });
  afterAll(async () => {
    await cleanup();
  });

  async function newTournament(ownerEmail?: string): Promise<string> {
    const id = `t${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const ownerId = ownerEmail ? (await db.select({ id: user.id }).from(user).where(eq(user.email, ownerEmail)))[0]!.id : null;
    await db.insert(tournaments).values({
      id, name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Športová hala Žilina',
      status: 'Draft', settings: '{}', refereePinHash: 'x', pinVersion: 1, ownerId,
    });
    return id;
  }

  function setup(options: { analyzer?: DiplomaAnalyzer | null; store?: ReturnType<typeof createMemoryBlobStore> | null; cookie?: string } = {}) {
    const store = options.store === undefined ? createMemoryBlobStore() : options.store;
    const analyzer = options.analyzer === undefined ? createFakeDiplomaAnalyzer() : options.analyzer;
    const app = createApp({ db, blobStore: store, diplomaAnalyzer: analyzer });
    const cookie = options.cookie ?? adminCookie;
    const call = (tournamentId: string, path: string, init: RequestInit = {}) =>
      app.request(`/api/admin/t/${tournamentId}/diploma-template${path === "/" ? "" : path}`, {
        ...init,
        headers: { Cookie: cookie, 'X-Request-ID': randomUUID(), ...(init.headers as Record<string, string> | undefined) },
      });
    const form = (parts: Partial<Record<'place1' | 'place2' | 'place3', Uint8Array>> = files) => {
      const body = new FormData();
      for (const [field, bytes] of Object.entries(parts)) {
        // A misleading name and type: the server goes by the bytes.
        body.append(field, new Blob([new Uint8Array(bytes)], { type: 'image/png' }), `${field}.png`);
      }
      return body;
    };
    const check = (id: string, parts?: Parameters<typeof form>[0]) => call(id, '/check', { method: 'POST', body: form(parts) });
    const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
    return { app, store, analyzer, call, check, json };
  }

  it('ADM-015 AC1, AC6, ADM-017 AC1: check, preview with the sample name, save, read back', async () => {
    const id = await newTournament();
    const { call, check, json, store, analyzer } = setup();
    expect(await (await call(id, '/')).json()).toEqual({ template: null });

    const checked = await check(id);
    expect(checked.status).toBe(200);
    const { draft, places } = (await checked.json()) as { draft: string; places: Record<string, Record<string, unknown>> };
    expect(Object.keys(places)).toEqual(['1', '2', '3']);
    expect(places['1']).toMatchObject({ contentType: 'application/pdf', color: '#1f2937', fontSize: 36 });
    expect(places['2']!.contentType).toBe('image/png');
    expect(places['3']!.contentType).toBe('image/jpeg');
    // Checked files are stored, nothing is saved yet.
    expect(store!.keys()).toHaveLength(3);
    expect(await (await call(id, '/')).json()).toEqual({ template: null });

    const preview = await call(id, '/preview', json('POST', { draft }));
    expect(preview.status).toBe(200);
    expect(preview.headers.get('content-type')).toBe('application/pdf');
    expect(preview.headers.get('content-disposition')).toMatch(/^attachment;/);
    const pages = await pdfPages(await preview.arrayBuffer());
    expect(pages.map((p) => p.text.trim())).toEqual([DIPLOMA_SAMPLE_NAME, DIPLOMA_SAMPLE_NAME, DIPLOMA_SAMPLE_NAME]);

    const saved = await call(id, '/', json('PUT', { draft }));
    expect(saved.status).toBe(200);
    const read = (await (await call(id, '/')).json()) as { template: { places: unknown; updatedAt: string } };
    expect(read.template.places).toEqual(places);

    const savedPreview = await call(id, '/preview.pdf');
    expect(savedPreview.status).toBe(200);
    expect((await pdfPages(await savedPreview.arrayBuffer())).map((p) => p.text.trim())).toEqual([
      DIPLOMA_SAMPLE_NAME,
      DIPLOMA_SAMPLE_NAME,
      DIPLOMA_SAMPLE_NAME,
    ]);
    // ADM-015 item 5: Gemini once per uploaded file; preview and save never call it.
    expect((analyzer as ReturnType<typeof createFakeDiplomaAnalyzer>).calls).toHaveLength(3);
  });

  it('ADM-017 AC2: the console never gets a storage key or a bucket URL', async () => {
    const id = await newTournament();
    const { call, check, json } = setup();
    const checked = await (await check(id)).text();
    expect(checked).not.toMatch(/storageKey|tournaments\/|r2\.|https?:/);
    const { draft } = JSON.parse(checked) as { draft: string };
    // The signed draft is readable by the console: it must not carry storage keys either.
    const decoded = Buffer.from(draft.split('.')[0]!, 'base64url').toString('utf8');
    expect(decoded).toContain('"sha256"');
    expect(decoded).not.toMatch(/storageKey|tournaments\/|r2\.|https?:/);
    const saved = await (await call(id, '/', json('PUT', { draft }))).text();
    const read = await (await call(id, '/')).text();
    for (const text of [saved, read]) expect(text).not.toMatch(/storageKey|tournaments\/|r2\.|https?:/);
  });

  it('ADM-015 AC1, ADM-017 AC3: uploading again replaces the template and removes the replaced files', async () => {
    const id = await newTournament();
    const { call, check, json, store } = setup();
    const first = (await (await check(id)).json()) as { draft: string };
    await call(id, '/', json('PUT', { draft: first.draft }));
    const before = store!.keys();
    const other = { ...files, place2: await pngDiploma({ width: 1000 }) };
    const second = (await (await check(id, other)).json()) as { draft: string; places: Record<string, { sha256: string }> };
    const replaced = await call(id, '/', json('PUT', { draft: second.draft }));
    expect(replaced.status).toBe(200);
    const after = store!.keys();
    expect(after).toHaveLength(3);
    // Places 1 and 3 are the same files (same keys, kept); place 2's old file is gone.
    expect(after.filter((k) => !before.includes(k))).toHaveLength(1);
    expect(after.some((k) => k.endsWith(second.places['2']!.sha256))).toBe(true);
  });

  it('ADM-015 AC1, ADM-017 AC3: deleting the template removes the row and its files', async () => {
    const id = await newTournament();
    const { call, check, json, store } = setup();
    const { draft } = (await (await check(id)).json()) as { draft: string };
    await call(id, '/', json('PUT', { draft }));
    const deleted = await call(id, '/', { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ deleted: true });
    expect(store!.keys()).toEqual([]);
    expect(await (await call(id, '/')).json()).toEqual({ template: null });
    expect((await call(id, '/', { method: 'DELETE' })).status).toBe(404);
    expect((await call(id, '/preview.pdf')).status).toBe(404);
  });

  it('ADM-017 AC3: deleting the tournament (ADM-012) removes its diploma files', async () => {
    const id = await newTournament();
    const { app, call, check, json, store } = setup();
    const { draft } = (await (await check(id)).json()) as { draft: string };
    await call(id, '/', json('PUT', { draft }));
    const res = await app.request(`/api/admin/tournaments/${id}`, {
      method: 'DELETE',
      headers: { Cookie: adminCookie, 'X-Request-ID': randomUUID() },
    });
    expect(res.status).toBe(200);
    expect(store!.keys()).toEqual([]);
  });

  it('ADM-015 AC2, AC4: a refused file is 400 DIPLOMA_FILE_INVALID on its field, and nothing is stored or saved', async () => {
    const id = await newTournament();
    const { check, call, store, analyzer } = setup();
    const res = await check(id, { ...files, place2: SVG_DIPLOMA });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: 'DIPLOMA_FILE_INVALID', field: 'place2' });
    expect(store!.keys()).toEqual([]);
    expect((analyzer as ReturnType<typeof createFakeDiplomaAnalyzer>).calls).toHaveLength(0);
    expect(await (await call(id, '/')).json()).toEqual({ template: null });
    const missing = await check(id, { place1: files.place1, place2: files.place2 });
    expect(await missing.json()).toEqual({ code: 'VALIDATION_ERROR', field: 'place3' });
  });

  it('ADM-015 AC2: a PDF that cannot be printed as a background (encrypted) is refused at upload', async () => {
    const id = await newTournament();
    const { check, store } = setup();
    const doc = new PDFDocument({ size: 'A4', ownerPassword: 'synthetic-owner-pass', permissions: { printing: 'highResolution' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<void>((resolve) => doc.on('end', () => resolve()));
    doc.rect(0, 0, 595, 140).fill('#c2410c');
    doc.end();
    await done;
    const res = await check(id, { ...files, place1: new Uint8Array(Buffer.concat(chunks)) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: 'DIPLOMA_FILE_INVALID', field: 'place1' });
    expect(store!.keys()).toEqual([]);
  });

  it('ADM-015 AC4: no slot found is 422 DIPLOMA_SLOT_NOT_FOUND; nothing is stored', async () => {
    const id = await newTournament();
    const { check, store } = setup({ analyzer: createFakeDiplomaAnalyzer({ found: false }) });
    const res = await check(id);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ code: 'DIPLOMA_SLOT_NOT_FOUND', field: 'place1' });
    expect(store!.keys()).toEqual([]);
  });

  it('ADM-015 AC4: a failing analyser is 503 DIPLOMA_ANALYSIS_UNAVAILABLE and the admin can try again', async () => {
    const id = await newTournament();
    let fail = true;
    const flaky: DiplomaAnalyzer = {
      analyze: async (image, signal) => {
        if (fail) throw new DiplomaAnalysisUnavailableError();
        return createFakeDiplomaAnalyzer().analyze(image, signal);
      },
    };
    const { check, store } = setup({ analyzer: flaky });
    const res = await check(id);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ code: 'DIPLOMA_ANALYSIS_UNAVAILABLE', field: 'place1' });
    expect(store!.keys()).toEqual([]);
    fail = false;
    expect((await check(id)).status).toBe(200);
  });

  it('ADM-015 AC4: without Gemini or the file store configured, uploads answer 503', async () => {
    const id = await newTournament();
    expect((await setup({ analyzer: null }).check(id)).status).toBe(503);
    expect((await setup({ store: null }).check(id)).status).toBe(503);
  });

  it('ADM-015 AC1: a draft cannot be changed, moved to another tournament or saved after an hour', async () => {
    const id = await newTournament();
    const otherId = await newTournament();
    const { call, check, json } = setup();
    const { draft } = (await (await check(id)).json()) as { draft: string };
    const [payload, mac] = draft.split('.') as [string, string];
    const tampered = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { places: { '1': { slot: { x: number } } } };
    tampered.places['1'].slot.x = 11;
    const forged = `${Buffer.from(JSON.stringify(tampered)).toString('base64url')}.${mac}`;
    for (const [tournament, body] of [
      [id, { draft: forged }],
      [id, { draft: `${payload}.AAAA` }],
      [id, { draft: 'x' }],
      [otherId, { draft }],
      [id, {}],
    ] as const) {
      const res = await call(tournament, '/', json('PUT', body));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ code: 'VALIDATION_ERROR', field: 'draft' });
    }
    expect(await (await call(id, '/')).json()).toEqual({ template: null });
  });

  it('ADM-015 AC1: a draft older than an hour is refused', async () => {
    const id = await newTournament();
    const store = createMemoryBlobStore();
    const analyzer = createFakeDiplomaAnalyzer();
    const { checkDiplomaUpload, openDraftForSave } = await import('../template-service.js');
    const t0 = Date.parse('2026-12-29T08:00:00Z');
    const { draft } = await checkDiplomaUpload(db, id, { 1: files.place1, 2: files.place2, 3: files.place3 }, { store, analyzer, now: () => t0 });
    await expect(openDraftForSave(id, draft, { store, analyzer, now: () => t0 + 60 * 60 * 1000 + 1 })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      field: 'draft',
    });
    const places = await openDraftForSave(id, draft, { store, analyzer, now: () => t0 + 60 * 60 * 1000 });
    expect(places['1'].storageKey).toMatch(new RegExp(`^tournaments/${id}/diplomas/1-[0-9a-f]{64}$`));
  });

  it('ADM-015 AC6: the preview refuses a changed, foreign or stale draft; a deleted template\'s draft is refused', async () => {
    const id = await newTournament();
    const otherId = await newTournament();
    const { call, check, json } = setup();
    const { draft } = (await (await check(id)).json()) as { draft: string };
    for (const [tournament, body] of [
      [otherId, { draft }],
      [id, { draft: `${draft}x` }],
      [id, { draft: 'a.b' }],
    ] as const) {
      const res = await call(tournament, '/preview', json('POST', body));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ code: 'VALIDATION_ERROR', field: 'draft' });
    }
    await call(id, '/', json('PUT', { draft }));
    await call(id, '/', { method: 'DELETE' });
    // The files went with the template: the old draft can no longer be previewed or saved.
    expect((await call(id, '/preview', json('POST', { draft }))).status).toBe(404);
    const again = await call(id, '/', json('PUT', { draft }));
    expect(again.status).toBe(400);
    expect(await again.json()).toEqual({ code: 'VALIDATION_ERROR', field: 'draft' });
  });

  it('ADM-015 AC5: a repeated check with the same request id answers the first draft and calls Gemini no more', async () => {
    const id = await newTournament();
    const { app, analyzer } = setup();
    const requestId = randomUUID();
    const send = () => {
      const body = new FormData();
      for (const [field, bytes] of Object.entries(files)) body.append(field, new Blob([new Uint8Array(bytes)]), `${field}.bin`);
      return app.request(`/api/admin/t/${id}/diploma-template/check`, { method: 'POST', body, headers: { Cookie: adminCookie, 'X-Request-ID': requestId } });
    };
    const first = await send();
    const second = await send();
    expect(second.status).toBe(200);
    expect(second.headers.get('x-idempotent-replay')).toBe('true');
    expect(await second.json()).toEqual(await first.json());
    expect((analyzer as ReturnType<typeof createFakeDiplomaAnalyzer>).calls).toHaveLength(3);
  });

  it('ADM-015 AC2: a body larger than three 10 MB files is refused before it is read', async () => {
    const id = await newTournament();
    const { check, analyzer } = setup();
    const big = new Uint8Array(11 * 1024 * 1024);
    const res = await check(id, { place1: big, place2: big, place3: big });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('DIPLOMA_FILE_INVALID');
    expect((analyzer as ReturnType<typeof createFakeDiplomaAnalyzer>).calls).toHaveLength(0);
  });

  it('ADM-015 AC7: only an admin of the tournament or a platform admin; another organiser 403, no session 401', async () => {
    const ownerEmail = email('owner');
    const ownerCookie = await signIn(db, ownerEmail, 'organiser');
    const otherCookie = await signIn(db, email('other'), 'organiser');
    const id = await newTournament(ownerEmail);
    const owner = setup({ cookie: ownerCookie });
    const other = setup({ cookie: otherCookie });
    expect((await owner.call(id, '/')).status).toBe(200);
    expect((await owner.check(id)).status).toBe(200);
    for (const [path, init] of [
      ['/', {}],
      ['/check', { method: 'POST', body: new FormData() }],
      ['/preview', other.json('POST', { draft: 'x' })],
      ['/preview.pdf', {}],
      ['/', other.json('PUT', { draft: 'x' })],
      ['/', { method: 'DELETE' }],
    ] as const) {
      const res = await other.call(id, path, init as RequestInit);
      expect(res.status, `${(init as RequestInit).method ?? 'GET'} ${path}`).toBe(403);
      expect(await res.json()).toEqual({ code: 'FORBIDDEN' });
    }
    const anonymous = await owner.app.request(`/api/admin/t/${id}/diploma-template`);
    expect(anonymous.status).toBe(401);
  });

  it('ADM-015 AC7: upload, replace and delete write audit entries without file contents', async () => {
    const id = await newTournament();
    const { call, check, json } = setup();
    for (let i = 0; i < 2; i += 1) {
      const { draft } = (await (await check(id, i === 0 ? files : { ...files, place1: await pdfDiploma({ pages: 2 }) })).json()) as { draft: string };
      expect((await call(id, '/', json('PUT', { draft }))).status).toBe(200);
    }
    await call(id, '/', { method: 'DELETE' });
    const entries = await db.select().from(auditEntries).where(eq(auditEntries.tournamentId, id)).orderBy(asc(auditEntries.createdAt));
    expect(entries.map((e) => e.what)).toEqual(['diploma_template.upload', 'diploma_template.replace', 'diploma_template.delete']);
    for (const entry of entries) {
      const text = JSON.stringify([entry.before, entry.after]);
      expect(text).not.toMatch(/storageKey|base64|%PDF|IHDR/);
      expect(text.length).toBeLessThan(1000);
    }
    expect(entries[0]!.after).toMatchObject({ places: { '1': { contentType: 'application/pdf' } } });
    expect(entries[2]!.after).toBeNull();
  });

  it('ADM-015 AC1: mutations need a request id (PLT-001)', async () => {
    const id = await newTournament();
    const { app } = setup();
    const res = await app.request(`/api/admin/t/${id}/diploma-template`, { method: 'DELETE', headers: { Cookie: adminCookie } });
    expect(res.status).toBe(400);
  });
});
