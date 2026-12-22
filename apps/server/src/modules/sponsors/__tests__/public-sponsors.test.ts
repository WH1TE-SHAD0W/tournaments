import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../app.js';
import { createMemoryBlobStore, sponsorLogoKey, type BlobStore } from '../../../lib/blob-store.js';
import type { Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { expectPublicResponse } from '../../public/__tests__/public-fields.js';
import { tournaments } from '../../tournament/schema.js';
import { createLogoCache } from '../logo-cache.js';
import { publicSponsorsSchema, type PublicSponsors } from '../public-routes.js';
import { sponsors } from '../schema.js';

/** SPN-004 and SPN-005 (#1390): the public sponsors list and the logos. Made-up sponsors; the store is in memory, never R2. */
const MINUTE = 'public, max-age=60';
const YEAR = 'public, max-age=31536000, immutable';
const bytes = (text: string) => new TextEncoder().encode(text);

describe('SPN-004, SPN-005: the public sponsors', () => {
  let db: Db;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
  });
  afterAll(() => cleanup());

  async function newTournament(status: 'Draft' | 'Archived' = 'Draft') {
    const id = `t${randomUUID().replace(/-/g, '').slice(0, 9)}`;
    await db.insert(tournaments).values({ id, name: 'Slovenský pohár 2026', date: '2026-12-29', venue: 'Bratislava', status, refereePinHash: 'dummyhash' });
    return id;
  }

  async function add(tournamentId: string, extra: Partial<typeof sponsors.$inferInsert> = {}) {
    const [row] = await db.insert(sponsors).values({ tournamentId, name: 'Nápoje Vlček', sortOrder: 0, createdAt: new Date(), ...extra }).returning();
    return row!;
  }

  function setup(blobStore: BlobStore | null = createMemoryBlobStore()) {
    const app = createApp({ db, blobStore });
    const list = async (tournamentId: string) => {
      const res = await app.request(`/api/public/t/${tournamentId}/sponsors`);
      return { res, sponsors: ((await res.json()) as PublicSponsors).sponsors };
    };
    /** Stores an image for the sponsor as an upload would. */
    const setLogo = async (tournamentId: string, sponsorId: string, content: string, contentType = 'image/png') => {
      const key = sponsorLogoKey(tournamentId, sponsorId, createHash('sha256').update(content).digest('hex'));
      await blobStore?.put(key, bytes(content), contentType);
      await db.update(sponsors).set({ logoKey: key, logoContentType: contentType }).where(eq(sponsors.id, sponsorId));
      return key;
    };
    return { app, list, setLogo };
  }

  it('SPN-004 AC1, AC3: the list needs no login, holds exactly the public fields and may be cached for a minute', async () => {
    const t = await newTournament();
    const { list, setLogo } = setup();
    const bakery = await add(t, { name: 'Pekáreň Kováč', category: 'catering', publicText: 'Čerstvé pečivo', websiteUrl: 'https://pekaren.example.test', cateringItem: 'Hot dog', thankYouText: 'Dobrú chuť!' });
    const drinks = await add(t);
    const key = await setLogo(t, bakery.id, 'logo');
    const { res, sponsors: shown } = await list(t);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(MINUTE);
    expect(shown).toEqual([
      { id: bakery.id, name: 'Pekáreň Kováč', category: 'catering', publicText: 'Čerstvé pečivo', websiteUrl: 'https://pekaren.example.test', logoUrl: `/api/public/t/${t}/sponsors/${bakery.id}/logo?v=${key.slice(-64, -48)}`, cateringItem: 'Hot dog', thankYouText: 'Dobrú chuť!' },
      { id: drinks.id, name: 'Nápoje Vlček', category: 'other', publicText: null, websiteUrl: null, logoUrl: null, cateringItem: null, thankYouText: null },
    ]);
    expectPublicResponse({ sponsors: shown }, publicSponsorsSchema);
    expect(JSON.stringify(shown)).not.toContain(key);
  });

  it('SPN-004 AC2: sorted main, catering, media, other, then in the organiser’s order, and only this tournament’s', async () => {
    const [t, elsewhere] = [await newTournament(), await newTournament()];
    const categories = ['other', 'media', 'catering', 'main', 'other', 'media', 'catering', 'main'] as const;
    for (const [i, category] of categories.entries()) await add(t, { name: `${category} ${8 - i}`, category, sortOrder: 8 - i });
    await add(elsewhere, { name: 'Cudzí partner' });
    expect((await setup().list(t)).sponsors.map((s) => s.name)).toEqual(['main 1', 'main 5', 'catering 2', 'catering 6', 'media 3', 'media 7', 'other 4', 'other 8']);
  });

  it('SPN-004 AC2: no sponsors is an empty list, an archived tournament still answers, an unknown one is 404 and not cached', async () => {
    const { app, list } = setup();
    for (const status of ['Draft', 'Archived'] as const) expect((await list(await newTournament(status))).sponsors).toEqual([]);
    const unknown = await app.request('/api/public/t/unknown123/sponsors');
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ code: 'NOT_FOUND' });
    expect(unknown.headers.get('cache-control')).toBe('no-store');
  });

  it('SPN-005 AC1, AC3: the listed address returns the image with its type, nosniff and a year of caching', async () => {
    const t = await newTournament();
    const { app, list, setLogo } = setup();
    const { id } = await add(t);
    await setLogo(t, id, 'red', 'image/webp');
    const res = await app.request((await list(t)).sponsors[0]!.logoUrl!);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe(YEAR);
    expect(res.headers.get('location')).toBeNull();
    expect(await res.text()).toBe('red');
  });

  it('SPN-005 AC3: a replaced logo gets a new address; the old one, or none, shows the current logo for a minute', async () => {
    const t = await newTournament();
    const { app, list, setLogo } = setup();
    const { id } = await add(t);
    await setLogo(t, id, 'red');
    const old = (await list(t)).sponsors[0]!.logoUrl!;
    expect(await (await app.request(old)).text()).toBe('red');
    await setLogo(t, id, 'blue');
    const current = (await list(t)).sponsors[0]!.logoUrl!;
    expect(current).not.toBe(old);
    for (const [url, caching] of [[current, YEAR], [old, MINUTE], [old.split('?')[0]!, MINUTE]] as const) {
      const res = await app.request(url);
      expect(await res.text()).toBe('blue');
      expect(res.headers.get('cache-control')).toBe(caching);
    }
  });

  it('SPN-005 AC2: unknown tournament or sponsor, another tournament’s sponsor, and no logo (also after its removal) are 404', async () => {
    const [t, elsewhere] = [await newTournament(), await newTournament()];
    const { app, setLogo } = setup();
    const [withLogo, without] = [await add(t), await add(t)];
    await setLogo(t, withLogo.id, 'red');
    const refused = async (path: string) => {
      const res = await app.request(`/api/public/t/${path}/logo`);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('cache-control'), path).toBe('no-store');
      expect(await res.json()).toMatchObject({ code: 'NOT_FOUND' });
    };
    for (const path of [`unknown123/sponsors/${withLogo.id}`, `${t}/sponsors/${randomUUID()}`, `${t}/sponsors/logo`, `${elsewhere}/sponsors/${withLogo.id}`, `${t}/sponsors/${without.id}`]) await refused(path);
    const url = `/api/public/t/${t}/sponsors/${withLogo.id}/logo`;
    expect((await app.request(url)).status).toBe(200);
    await db.update(sponsors).set({ logoKey: null, logoContentType: null }).where(eq(sponsors.id, withLogo.id));
    await refused(`${t}/sponsors/${withLogo.id}`);
  });

  it('SPN-005 AC4: 250 viewers at once cause one read of the bucket, and later ones none', async () => {
    const t = await newTournament();
    const memory = createMemoryBlobStore();
    const get = vi.fn(memory.get);
    const { app, setLogo } = setup({ ...memory, get });
    const { id } = await add(t);
    await setLogo(t, id, 'red');
    const url = `/api/public/t/${t}/sponsors/${id}/logo`;
    const answers = await Promise.all(Array.from({ length: 250 }, async () => (await app.request(url)).text()));
    expect(new Set(answers)).toEqual(new Set(['red']));
    await app.request(url);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('SPN-005 AC4: without storage, or when it fails or has no such file, the answer is 503, not cached, and the next try can succeed', async () => {
    const t = await newTournament();
    const memory = createMemoryBlobStore();
    const { id } = await add(t);
    await setup(memory).setLogo(t, id, 'red');
    const get = vi.fn(memory.get).mockRejectedValueOnce(new Error('bucket down')).mockResolvedValueOnce(null);
    const failing = setup({ ...memory, get });
    const url = `/api/public/t/${t}/sponsors/${id}/logo`;
    for (const { app } of [setup(null), failing, failing]) {
      const res = await app.request(url);
      expect(res.status).toBe(503);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.json()).toMatchObject({ code: 'SPONSOR_LOGO_UNAVAILABLE' });
    }
    expect((await failing.app.request(url)).status).toBe(200);
    expect((await setup(null).list(t)).res.status).toBe(200);
  });

  it('SPN-005 AC4: a store that does not answer is 503 after a few seconds, its call is aborted, and the next try can succeed', async () => {
    const t = await newTournament();
    const memory = createMemoryBlobStore();
    let aborted: AbortSignal | undefined;
    const get = vi.fn(memory.get).mockImplementationOnce((_key, options) => {
      aborted = options?.signal;
      return new Promise(() => {});
    });
    const { app, setLogo } = setup({ ...memory, get });
    const { id } = await add(t);
    await setLogo(t, id, 'red');
    const url = `/api/public/t/${t}/sponsors/${id}/logo`;
    const res = await app.request(url);
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(aborted?.aborted).toBe(true);
    expect((await app.request(url)).status).toBe(200);
  }, 15_000);

  it('SPN-005 AC4: the memory cache is bounded and drops the logo used longest ago', async () => {
    const cached = createLogoCache(10);
    const load = vi.fn((size: number) => Promise.resolve({ body: new Uint8Array(size), contentType: 'image/png' }));
    const read = (key: string, size = 4) => cached(key, () => load(size));
    await read('a');
    await read('b');
    await read('a');
    await read('c'); // 12 bytes: b goes
    expect(load).toHaveBeenCalledTimes(3);
    await read('a');
    await read('c');
    expect(load).toHaveBeenCalledTimes(3);
    await read('b');
    expect(load).toHaveBeenCalledTimes(4);
    await read('larger than the cache', 11);
    await read('larger than the cache', 11);
    expect(load).toHaveBeenCalledTimes(6);
    await read('b');
    expect(load).toHaveBeenCalledTimes(6);
  });
});
