import { describe, it, expect } from 'vitest';
import { auditEntries } from '../../audit/schema.js';
import { PLACED, privateFieldsIn, signIn, withExports } from './fixture.js';

const decode = async (res: Response) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());

describe('ADM-007 items 1 and 3: the final placings of a division as CSV', () => {
  it('ADM-007 AC1, I18N-003 AC2: Slovak headers, one row per placed player in place order, UTF-8 with a BOM and diacritics intact', async () => {
    await withExports(async ({ db, get }) => {
      const res = await get('d-m/placings.csv');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
      expect(res.headers.get('content-disposition')).toBe('attachment; filename="umiestnenia-muzi-18-35.csv"');
      expect(res.headers.get('cache-control')).toBe('no-store');
      const text = await decode(res);
      expect(text.startsWith('\uFEFF')).toBe(true);
      expect(text.slice(1).split('\r\n')).toEqual([
        '"Kategória";"Umiestnenie";"Meno"',
        `"Muži 18–35";1;"${PLACED[0]}"`,
        `"Muži 18–35";2;"${PLACED[1]}"`,
        `"Muži 18–35";3;"${PLACED[2]}"`,
        `"Muži 18–35";4;"${PLACED[3]}"`,
        '',
      ]);
      // A read: nothing is audited (PLT-001 is for mutations).
      expect(await db.select().from(auditEntries)).toEqual([]);
    });
  });

  it('ADM-007 AC1: each division has its own export; unplaced players are not in it', async () => {
    await withExports(async ({ get }) => {
      const text = await decode(await get('d-z/placings.csv'));
      expect(text).toContain('"Ženy";1;"Mária Kováčová"');
      expect(text).toContain('"Ženy";4;"Katarína Molnárová"');
      expect(text).not.toContain('Žofia');
      expect((await decode(await get('d-m/placings.csv')))).not.toContain('Peter Novák');
    });
  });

  it('ADM-007 AC1: before the placings are fixed the export is refused with 409 INVALID_STATE; an unknown division is 404', async () => {
    await withExports(async ({ get }) => {
      const early = await get('d-k/placings.csv');
      expect(early.status).toBe(409);
      expect(await early.json()).toEqual({ code: 'INVALID_STATE', field: 'placings' });
      expect((await get('nie-je/placings.csv')).status).toBe(404);
    });
  });

  it('ADM-007 AC3: names and places only, never age, sex, phone, email or a token', async () => {
    await withExports(async ({ get }) => {
      const text = await decode(await get('d-m/placings.csv'));
      expect(privateFieldsIn(text)).toEqual([]);
      expect(text.split('\r\n')[0]!.split(';')).toHaveLength(3);
    });
  });

  it('ADM-007 AC1: admin only; no session or a non-admin session gets 401', async () => {
    await withExports(async ({ db, get }) => {
      expect((await get('d-m/placings.csv', '')).status).toBe(401);
      const referee = await signIn(db, 'referee@example.test', 'organiser');
      expect((await get('d-m/placings.csv', referee)).status).toBe(401);
    });
  });
});
