import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { createMemoryBlobStore, type BlobStore } from '../../../lib/blob-store.js';
import type { Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { user } from '../../auth/schema.js';
import { signIn } from '../../exports/__tests__/fixture.js';
import { tournaments } from '../../tournament/schema.js';
import { sponsors } from '../schema.js';

/** SPN-002 and SPN-003 (#1389): managing sponsors and their logos. Made-up sponsors; the store is in memory, never R2. */
type Json = Record<string, unknown>;
interface View extends Json {
  id: string;
  name: string;
  logo: { version: string } | null;
}

const email = (label: string) => `${label}.${randomUUID().slice(0, 8)}@example.test`;
const BAKERY = { name: 'Pekáreň Kováč', category: 'catering', cateringItem: 'Hot dog', thankYouText: 'Dobrú chuť!', publicText: 'Čerstvé pečivo', websiteUrl: 'https://pekaren.example.test' };
const png = (color: string, width = 40, height = 20) => sharp({ create: { width, height, channels: 4, background: color } }).png().toBuffer();

describe('SPN-002, SPN-003: the console manages sponsors', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let admin: string;
  let owner: string;
  let ownerId: string;
  let other: string;

  beforeAll(async () => {
    const test = await createTestDatabase();
    db = test.db;
    cleanup = test.cleanup;
    const ownerEmail = email('owner');
    [admin, owner, other] = [await signIn(db, email('admin'), 'platform_admin'), await signIn(db, ownerEmail, 'organiser'), await signIn(db, email('other'), 'organiser')];
    await db.update(user).set({ approvalStatus: 'approved' });
    ownerId = (await db.select({ id: user.id }).from(user).where(eq(user.email, ownerEmail)))[0]!.id;
  });
  afterAll(() => cleanup());

  async function newTournament(status: 'Draft' | 'Running' | 'Completed' | 'Archived' = 'Draft') {
    const id = `t${randomUUID().replace(/-/g, '').slice(0, 9)}`;
    await db.insert(tournaments).values({ id, name: 'Slovenský pohár 2026', date: '2026-12-29', venue: 'Bratislava', status, refereePinHash: 'dummyhash', ownerId });
    return id;
  }

  function setup(blobStore?: BlobStore | null) {
    const store = createMemoryBlobStore();
    const app = createApp({ db, blobStore: blobStore === undefined ? store : blobStore });
    const send = async (tournamentId: string, method: string, path = '', body?: unknown, extra: { cookie?: string; requestId?: string } = {}) => {
      const form = body instanceof FormData;
      const res = await app.request(`/api/admin/t/${tournamentId}/sponsors${path}`, {
        method,
        body: body === undefined ? undefined : form ? body : JSON.stringify(body),
        headers: { Cookie: extra.cookie ?? owner, 'X-Request-ID': extra.requestId ?? randomUUID(), ...(body !== undefined && !form ? { 'Content-Type': 'application/json' } : {}) },
      });
      return { status: res.status, body: (await res.json()) as Json, headers: res.headers };
    };
    const add = async (tournamentId: string, extra: Json = {}) => {
      const res = await send(tournamentId, 'POST', '', { name: 'Nápoje Vlček', category: 'other', ...extra });
      expect(res.status).toBe(201);
      return res.body as View;
    };
    const names = async (tournamentId: string) => ((await send(tournamentId, 'GET')).body.sponsors as View[]).map((s) => s.name);
    const upload = (tournamentId: string, id: string, bytes: Uint8Array, extra: { requestId?: string } = {}) => {
      const body = new FormData();
      // A misleading name and type: the server goes by the bytes.
      body.append('logo', new Blob([new Uint8Array(bytes)], { type: 'image/svg+xml' }), 'logo.svg');
      return send(tournamentId, 'PUT', `/${id}/logo`, body, extra);
    };
    return { app, store, send, add, names, upload };
  }

  const audits = (tournamentId: string) => db.select().from(auditEntries).where(eq(auditEntries.tournamentId, tournamentId)).orderBy(asc(auditEntries.createdAt));

  it('SPN-002 AC1: the owner and a platform admin create, list, edit and delete a sponsor', async () => {
    const t = await newTournament();
    const { send, names } = setup();
    const created = await send(t, 'POST', '', BAKERY);
    expect(created).toMatchObject({ status: 201, body: { ...BAKERY, logo: null } });
    expect(created.headers.get('cache-control')).toBe('no-store');
    const id = created.body.id as string;
    const edited = await send(t, 'PUT', `/${id}`, { ...BAKERY, name: 'Pekáreň Kováč a syn' }, { cookie: admin });
    expect(edited).toMatchObject({ status: 200, body: { id, name: 'Pekáreň Kováč a syn' } });
    expect(await names(t)).toEqual(['Pekáreň Kováč a syn']);
    expect(await send(t, 'DELETE', `/${id}`)).toMatchObject({ status: 200, body: { deleted: true } });
    expect(await names(t)).toEqual([]);
    expect((await send(t, 'DELETE', `/${id}`)).status).toBe(404);
  });

  it('SPN-002 AC1: no session is 401 and another organiser 403 on every route, and nothing changes', async () => {
    const t = await newTournament();
    const { send, add, names } = setup();
    const { id } = await add(t);
    const routes: [string, string, unknown?][] = [['GET', ''], ['POST', '', BAKERY], ['PUT', '/order', { ids: [id] }], ['PUT', `/${id}`, BAKERY], ['DELETE', `/${id}`], ['PUT', `/${id}/logo`, new FormData()], ['DELETE', `/${id}/logo`]];
    for (const [method, path, body] of routes) {
      for (const cookie of ['', 'referee_session=example-not-a-secret; buffet_session=example-not-a-secret']) {
        expect((await send(t, method, path, body, { cookie })).status, `${method} ${path}`).toBe(401);
      }
      expect((await send(t, method, path, body, { cookie: other })).status, `${method} ${path}`).toBe(403);
    }
    expect(await names(t)).toEqual(['Nápoje Vlček']);
  });

  it('SPN-002 AC1: a sponsor of another tournament is 404 and stays as it is', async () => {
    const [mine, theirs] = [await newTournament(), await newTournament()];
    const { send, add, upload, store } = setup();
    const { id } = await add(theirs);
    expect((await send(mine, 'PUT', `/${id}`, BAKERY)).status).toBe(404);
    expect((await send(mine, 'DELETE', `/${id}`)).status).toBe(404);
    expect((await upload(mine, id, await png('red'))).status).toBe(404);
    expect((await send(mine, 'DELETE', `/${id}/logo`)).status).toBe(404);
    expect(await db.select().from(sponsors).where(eq(sponsors.id, id))).toMatchObject([{ name: 'Nápoje Vlček', logoKey: null }]);
    expect(store.keys()).toEqual([]);
  });

  it.each([
    ['name', { name: undefined }], ['name', { name: '  ' }], ['name', { name: 'ž'.repeat(81) }], ['name', { name: 'a\u0000b' }],
    ['category', { category: undefined }], ['category', { category: 'gold' }],
    ['publicText', { publicText: 'ž'.repeat(121) }],
    ['thankYouText', { thankYouText: 'ž'.repeat(161) }],
    ['cateringItem', { cateringItem: 'ž'.repeat(61) }], ['cateringItem', { cateringItem: undefined }], ['cateringItem', { cateringItem: ' ' }],
    ['websiteUrl', { websiteUrl: 'http://pekaren.example.test' }], ['websiteUrl', { websiteUrl: 'javascript:alert(1)' }], ['websiteUrl', { websiteUrl: 'https:pekaren.example.test' }],
    ['websiteUrl', { websiteUrl: 'https://' }], ['websiteUrl', { websiteUrl: 'https://kovac@pekaren.example.test' }], ['websiteUrl', { websiteUrl: 'https://a b.example.test' }],
    ['websiteUrl', { websiteUrl: `https://pekaren.example.test/${'a'.repeat(480)}` }],
  ])('SPN-002 AC2, AC3, AC4, AC5: an invalid %s (%j) is 400 with the field, on create and on edit', async (field, change) => {
    const t = await newTournament();
    const { send, add, names } = setup();
    const { id } = await add(t);
    const refused = { status: 400, body: { code: 'VALIDATION_ERROR', field } };
    expect(await send(t, 'POST', '', { ...BAKERY, ...change })).toMatchObject(refused);
    expect(await send(t, 'PUT', `/${id}`, { ...BAKERY, ...change })).toMatchObject(refused);
    expect(await names(t)).toEqual(['Nápoje Vlček']);
  });

  it('SPN-002 AC2, AC3, AC5: the longest texts are accepted, texts are trimmed, empty ones are null, names may repeat', async () => {
    const t = await newTournament();
    const { add } = setup();
    const longest = { name: 'ž'.repeat(80), category: 'catering', publicText: 'ž'.repeat(120), cateringItem: 'ž'.repeat(60), thankYouText: 'ž'.repeat(160) };
    expect(await add(t, longest)).toMatchObject(longest);
    for (let i = 0; i < 2; i += 1) {
      expect(await add(t, { name: '  Pekáreň \n Kováč ', category: 'main', publicText: ' ', websiteUrl: '' })).toMatchObject({ name: 'Pekáreň Kováč', publicText: null, websiteUrl: null });
    }
  });

  it('SPN-002 AC5: a sponsor moved out of catering loses its item and thank-you text', async () => {
    const t = await newTournament();
    const { send, add } = setup();
    const { id } = await add(t, BAKERY);
    expect((await send(t, 'PUT', `/${id}`, { ...BAKERY, category: 'media' })).body).toMatchObject({ category: 'media', cateringItem: null, thankYouText: null, publicText: 'Čerstvé pečivo' });
    expect(await add(t, { ...BAKERY, category: 'other' })).toMatchObject({ cateringItem: null, thankYouText: null });
  });

  it('SPN-002 AC6: the 25th sponsor is 409 SPONSOR_LIMIT_REACHED, also when two are added at once', async () => {
    const t = await newTournament();
    const { send } = setup();
    await db.insert(sponsors).values(Array.from({ length: 23 }, (_, i) => ({ tournamentId: t, name: `Partner ${i}`, sortOrder: i, createdAt: new Date() })));
    const both = await Promise.all([1, 2].map(() => send(t, 'POST', '', BAKERY)));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(both.find((r) => r.status === 409)!.body).toMatchObject({ code: 'SPONSOR_LIMIT_REACHED' });
    expect(await db.$count(sponsors, eq(sponsors.tournamentId, t))).toBe(24);
  });

  it('SPN-002 AC7: a new sponsor goes last, and a reorder stores the whole list as 0, 1, 2', async () => {
    const t = await newTournament();
    const { send, add, names } = setup();
    const ids: string[] = [];
    for (const name of ['A', 'B', 'C']) ids.push((await add(t, { name })).id);
    expect(await names(t)).toEqual(['A', 'B', 'C']);
    const reordered = await send(t, 'PUT', '/order', { ids: [ids[2], ids[0], ids[1]] });
    expect((reordered.body.sponsors as View[]).map((s) => s.name)).toEqual(['C', 'A', 'B']);
    expect(await names(t)).toEqual(['C', 'A', 'B']);
    const stored = await db.select({ sortOrder: sponsors.sortOrder }).from(sponsors).where(eq(sponsors.tournamentId, t)).orderBy(asc(sponsors.sortOrder));
    expect(stored.map((s) => s.sortOrder)).toEqual([0, 1, 2]);
    await send(t, 'DELETE', `/${ids[0]}`);
    await add(t, { name: 'D' });
    expect(await names(t)).toEqual(['C', 'B', 'D']);
  });

  it('SPN-002 AC7: a list that is not exactly the current set is 409 CONFLICT and changes nothing', async () => {
    const [t, elsewhere] = [await newTournament(), await newTournament()];
    const { send, add, names } = setup();
    const [a, b, foreign] = [await add(t, { name: 'A' }), await add(t, { name: 'B' }), await add(elsewhere)];
    for (const ids of [[], [b.id], [b.id, b.id], [b.id, a.id, foreign.id], [b.id, foreign.id]]) {
      expect(await send(t, 'PUT', '/order', { ids })).toMatchObject({ status: 409, body: { code: 'CONFLICT' } });
    }
    expect(await names(t)).toEqual(['A', 'B']);
  });

  it('SPN-002 AC7: equal sort_order values are ordered by created_at, then id', async () => {
    const t = await newTournament();
    const [early, late] = [new Date('2026-12-22T08:00:00Z'), new Date('2026-12-22T09:00:00Z')];
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    await db.insert(sponsors).values([
      { id: id(3), tournamentId: t, name: 'late', sortOrder: 0, createdAt: late },
      { id: id(2), tournamentId: t, name: 'early 2', sortOrder: 0, createdAt: early },
      { id: id(1), tournamentId: t, name: 'early 1', sortOrder: 0, createdAt: early },
    ]);
    expect(await setup().names(t)).toEqual(['early 1', 'early 2', 'late']);
  });

  it.each(['Draft', 'Running', 'Completed', 'Archived'] as const)('SPN-002 AC8: sponsors can be changed while the tournament is %s', async (status) => {
    const t = await newTournament(status);
    const { send, add } = setup();
    const { id } = await add(t);
    expect((await send(t, 'PUT', `/${id}`, BAKERY)).status).toBe(200);
    expect((await send(t, 'DELETE', `/${id}`)).status).toBe(200);
  });

  it('SPN-002 AC9: a request id is required, and a repeat answers the first result and changes nothing', async () => {
    const t = await newTournament();
    const { app, send, names } = setup();
    const withoutId = await app.request(`/api/admin/t/${t}/sponsors`, { method: 'POST', headers: { Cookie: owner, 'Content-Type': 'application/json' }, body: JSON.stringify(BAKERY) });
    expect(withoutId.status).toBe(400);
    const requestId = randomUUID();
    const first = await send(t, 'POST', '', BAKERY, { requestId });
    const again = await send(t, 'POST', '', BAKERY, { requestId });
    expect(again).toMatchObject({ status: 201, body: first.body });
    expect(await names(t)).toEqual(['Pekáreň Kováč']);
    expect(await audits(t)).toHaveLength(1);
  });

  it('SPN-002 AC9: every change writes one audit entry with ids, category, place and field names, and no text, link or key', async () => {
    const t = await newTournament();
    const { send, add, upload } = setup();
    const a = await add(t, BAKERY);
    const b = await add(t, { name: 'Nápoje Vlček' });
    await send(t, 'PUT', `/${a.id}`, { ...BAKERY, category: 'main', publicText: 'Iný text' });
    await send(t, 'PUT', '/order', { ids: [b.id, a.id] });
    await upload(t, a.id, await png('red'));
    await send(t, 'DELETE', `/${a.id}/logo`);
    await send(t, 'DELETE', `/${a.id}`);
    const entries = await audits(t);
    expect(entries.map(({ what, before, after }) => ({ what, before, after }))).toEqual([
      { what: 'sponsor.create', before: null, after: { sponsorId: a.id, category: 'catering', position: 0, changed: ['name', 'category', 'publicText', 'websiteUrl', 'cateringItem', 'thankYouText'] } },
      { what: 'sponsor.create', before: null, after: { sponsorId: b.id, category: 'other', position: 1, changed: ['name', 'category'] } },
      { what: 'sponsor.update', before: { sponsorId: a.id, category: 'catering', position: 0 }, after: { sponsorId: a.id, category: 'main', position: 0, changed: ['category', 'publicText', 'cateringItem', 'thankYouText'] } },
      { what: 'sponsor.reorder', before: { sponsorIds: [a.id, b.id] }, after: { sponsorIds: [b.id, a.id] } },
      { what: 'sponsor.logo_upload', before: { sponsorId: a.id, category: 'main', position: 1 }, after: { sponsorId: a.id, category: 'main', position: 1, changed: ['logo'] } },
      { what: 'sponsor.logo_remove', before: { sponsorId: a.id, category: 'main', position: 1 }, after: { sponsorId: a.id, category: 'main', position: 1, changed: ['logo'] } },
      { what: 'sponsor.delete', before: { sponsorId: a.id, category: 'main', position: 1 }, after: null },
    ]);
    expect(entries.every((e) => e.who.startsWith('owner.'))).toBe(true);
    expect(JSON.stringify(entries)).not.toMatch(/Kováč|Vlček|text'|Hot dog|https|tournaments\//);
  });

  it('SPN-003 AC1, AC2, AC4: a logo is stored under the sponsors path, replaced and removed, and no answer holds its key', async () => {
    const t = await newTournament();
    const { send, add, upload, store } = setup();
    const { id } = await add(t);
    const first = await upload(t, id, await png('red'));
    const key = store.keys()[0]!;
    expect(store.keys()).toHaveLength(1);
    expect(key).toMatch(new RegExp(`^tournaments/${t}/sponsors/${id}-[0-9a-f]{64}$`));
    expect(await db.select().from(sponsors).where(eq(sponsors.id, id))).toMatchObject([{ logoKey: key, logoContentType: 'image/png' }]);
    expect(first).toMatchObject({ status: 200, body: { id, logo: { version: key.slice(-64, -48) } } });

    const second = await upload(t, id, await png('blue'));
    expect(store.keys()).toHaveLength(1);
    expect(store.keys()[0]).not.toBe(key);
    expect((second.body as View).logo).not.toEqual((first.body as View).logo);
    const list = await send(t, 'GET');
    for (const body of [first.body, second.body, list.body]) expect(JSON.stringify(body)).not.toMatch(/tournaments\/|logoKey|[0-9a-f]{64}/);

    expect(await send(t, 'DELETE', `/${id}/logo`)).toMatchObject({ status: 200, body: { logo: null } });
    expect(store.keys()).toEqual([]);
    expect((await send(t, 'DELETE', `/${id}/logo`)).status).toBe(404);
  });

  it('SPN-003 AC5: the same image uploaded again keeps its object', async () => {
    const t = await newTournament();
    const { add, upload, store } = setup();
    const { id } = await add(t);
    const image = await png('red');
    await upload(t, id, image);
    const kept = store.keys();
    expect((await upload(t, id, image)).status).toBe(200);
    expect(store.keys()).toEqual(kept);
  });

  it('SPN-003 AC5: an image uploaded again while its old object is being deleted keeps its object', async () => {
    const t = await newTournament();
    const memory = createMemoryBlobStore();
    let again: Promise<{ status: number }> | undefined;
    const red = await png('red');
    const store: BlobStore = {
      ...memory,
      // The clean-up of red has made its check: red is uploaded again before the object goes.
      delete: async (key) => {
        again ??= upload(t, id, red);
        await new Promise((resolve) => setTimeout(resolve, 200));
        await memory.delete(key);
      },
    };
    const { add, upload } = setup(store);
    const { id } = await add(t);
    await upload(t, id, red);
    expect((await upload(t, id, await png('blue'))).status).toBe(200);
    expect((await again)?.status).toBe(200);
    const [row] = await db.select().from(sponsors).where(eq(sponsors.id, id));
    expect(memory.keys()).toEqual([row!.logoKey]);
  });

  it('SPN-003 AC5: a tournament deleted during an upload is 404 and the new object goes', async () => {
    const t = await newTournament();
    const memory = createMemoryBlobStore();
    const { add, upload } = setup({
      ...memory,
      put: async (...args) => {
        await memory.put(...args);
        await db.delete(tournaments).where(eq(tournaments.id, t));
      },
    });
    const { id } = await add(t);
    expect(await upload(t, id, await png('red'))).toMatchObject({ status: 404, body: { code: 'NOT_FOUND' } });
    expect(memory.keys()).toEqual([]);
  });

  it('SPN-002 AC7, SPN-003 AC4: a sponsor id in capital letters is the same sponsor', async () => {
    const t = await newTournament();
    const { send, add, upload, store } = setup();
    const { id } = await add(t);
    expect((await upload(t, id.toUpperCase(), await png('red'))).status).toBe(200);
    expect(store.keys()[0]).toContain(`/sponsors/${id}-`);
    expect((await send(t, 'PUT', '/order', { ids: [id.toUpperCase()] })).status).toBe(200);
  });

  it('SPN-003 AC5: deleting a sponsor deletes its logo only, and deleting the tournament deletes the whole sponsors path', async () => {
    const [t, elsewhere] = [await newTournament(), await newTournament()];
    const { app, send, add, upload, store } = setup();
    const [a, b, foreign] = [await add(t), await add(t), await add(elsewhere)];
    await upload(t, a.id, await png('red'));
    await upload(t, b.id, await png('red'));
    await upload(elsewhere, foreign.id, await png('red'));
    await send(t, 'DELETE', `/${a.id}`);
    expect(store.keys().map((k) => k.split('/')[3]!.slice(0, 36)).sort()).toEqual([b.id, foreign.id].sort());
    const deleted = await app.request(`/api/admin/tournaments/${t}`, { method: 'DELETE', headers: { Cookie: owner, 'X-Request-ID': randomUUID() } });
    expect(deleted.status).toBe(200);
    expect(store.keys()).toHaveLength(1);
    expect(store.keys()[0]).toContain(`tournaments/${elsewhere}/sponsors/`);
  });

  it('SPN-003 AC5: a failed deletion in the bucket does not fail the request', async () => {
    const t = await newTournament();
    const memory = createMemoryBlobStore();
    const fails = () => Promise.reject(new Error('bucket down'));
    const { app, send, add, upload } = setup({ ...memory, delete: fails, deletePrefix: fails });
    const { id } = await add(t);
    await upload(t, id, await png('red'));
    expect((await upload(t, id, await png('blue'))).status).toBe(200);
    expect((await send(t, 'DELETE', `/${id}/logo`)).status).toBe(200);
    expect((await send(t, 'DELETE', `/${id}`)).status).toBe(200);
    expect((await app.request(`/api/admin/tournaments/${t}`, { method: 'DELETE', headers: { Cookie: owner, 'X-Request-ID': randomUUID() } })).status).toBe(200);
  });

  it('SPN-003 AC3: a refused file is 400 SPONSOR_LOGO_INVALID and the earlier logo stays', async () => {
    const t = await newTournament();
    const { send, add, upload, store } = setup();
    const { id } = await add(t);
    const before = (await upload(t, id, await png('red'))).body;
    const kept = store.keys();
    const tooLarge = Buffer.concat([await png('red'), Buffer.alloc(2 * 1024 * 1024)]);
    for (const bytes of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.alloc(0), tooLarge, Buffer.alloc(3 * 1024 * 1024)]) {
      expect(await upload(t, id, bytes)).toMatchObject({ status: 400, body: { code: 'SPONSOR_LOGO_INVALID', field: 'logo' } });
    }
    expect(await send(t, 'PUT', `/${id}/logo`, new FormData())).toMatchObject({ status: 400, body: { code: 'VALIDATION_ERROR', field: 'logo' } });
    expect(store.keys()).toEqual(kept);
    expect((await send(t, 'GET')).body.sponsors).toEqual([before]);
  });

  it('SPN-003 AC6: without a file store, or when it fails, an upload is 503 SPONSOR_LOGO_UNAVAILABLE, can be sent again, and sponsors keep working', async () => {
    const t = await newTournament();
    const none = setup(null);
    const { id } = await none.add(t, BAKERY);
    const requestId = randomUUID();
    const unavailable = { status: 503, body: { code: 'SPONSOR_LOGO_UNAVAILABLE' } };
    expect(await none.upload(t, id, await png('red'), { requestId })).toMatchObject(unavailable);
    const broken = setup({ ...createMemoryBlobStore(), put: () => Promise.reject(new Error('bucket down')) });
    expect(await broken.upload(t, id, await png('red'), { requestId })).toMatchObject(unavailable);
    expect((await none.send(t, 'PUT', `/${id}`, BAKERY)).status).toBe(200);
    expect((await setup().upload(t, id, await png('red'), { requestId })).status).toBe(200);
  });

  it('SPN-003 AC6: a file store that does not answer is 503 after a few seconds', async () => {
    const t = await newTournament();
    const { add, upload } = setup({ ...createMemoryBlobStore(), put: () => new Promise(() => {}) });
    const { id } = await add(t);
    expect(await upload(t, id, await png('red'))).toMatchObject({ status: 503, body: { code: 'SPONSOR_LOGO_UNAVAILABLE' } });
  }, 15_000);
});
