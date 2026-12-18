import { vi } from 'vitest';

/** Synthetic divisions (docs/05-slovak.md): one with fixed placings, one still waiting for its final. */
export const DIVISIONS = [
  { id: 'd-zeny', tournamentId: 't1', name: 'Ženy', minAge: 0, maxAge: 120, sexRule: 'female', stage: 'playoffs' },
  { id: 'd-muzi', tournamentId: 't1', name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male', stage: 'playoffs' },
];

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export const file = (body: string, type: string, filename: string) =>
  new Response(body, { status: 200, headers: { 'content-type': type, 'content-disposition': `attachment; filename="${filename}"` } });

type Handler = () => Response | Promise<Response>;

/**
 * A fake server for the screen: the divisions list, each division's placings state and the export files. Any path
 * can be overridden; every requested path is kept for the checks.
 */
export function fakeServer(overrides: Record<string, Handler> = {}) {
  const paths: string[] = [];
  const routes: Record<string, Handler> = {
    '/api/admin/divisions': () => json(200, DIVISIONS),
    '/api/admin/playoffs/d-zeny/placings': () =>
      json(200, { divisionId: 'd-zeny', stage: 'playoffs', status: 'fixed', reason: null, canComplete: true, version: 'v1', placings: [] }),
    '/api/admin/playoffs/d-muzi/placings': () =>
      json(200, { divisionId: 'd-muzi', stage: 'playoffs', status: 'waiting', reason: 'final', canComplete: false, version: null, placings: [] }),
    '/api/admin/export/matches.csv': () => file('\uFEFFKategória;Fáza\n', 'text/csv; charset=utf-8', 'zapasy.csv'),
    '/api/admin/export/divisions/d-zeny/placings.csv': () => file('\uFEFFKategória;Umiestnenie;Meno\n', 'text/csv; charset=utf-8', 'umiestnenia-zeny.csv'),
    '/api/admin/export/divisions/d-zeny/results.pdf': () => file('%PDF-1.7 results', 'application/pdf', 'vysledky-zeny.pdf'),
    '/api/admin/export/divisions/d-zeny/diplomas.pdf': () => file('%PDF-1.7 diplomas', 'application/pdf', 'diplomy-zeny.pdf'),
    // PRV-003: the tournament still runs, so the removal after the event is not offered yet.
    '/api/admin/players/event-data': () => json(200, { available: false, reason: 'tournament_not_completed', playersWithData: 2 }),
    ...overrides,
  };
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const path = new URL(raw, 'http://localhost').pathname;
    paths.push(path);
    const handler = routes[path];
    return handler ? handler() : json(404, { code: 'NOT_FOUND' });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { paths };
}

/** Blob URLs and link clicks, which jsdom does not provide: each saved file's name and bytes are kept. */
export function captureSaves() {
  const blobs = new Map<string, Blob>();
  let next = 0;
  const saved: { filename: string; blob: Blob }[] = [];
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: vi.fn((blob: Blob) => {
      const url = `blob:test/${next++}`;
      blobs.set(url, blob);
      return url;
    }),
    revokeObjectURL: vi.fn(),
  }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ filename: this.download, blob: blobs.get(this.getAttribute('href') ?? '')! });
  });
  return { saved, blobs };
}
