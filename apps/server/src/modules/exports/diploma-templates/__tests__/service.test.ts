import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../../../../lib/db.js';
import { AppError } from '../../../../lib/errors.js';
import { createTestDatabase } from '../../../../lib/test-db.js';
import { deleteTournament } from '../../../tournaments/service.js';
import { tournaments } from '../../../tournament/schema.js';
import { diplomaTemplates } from '../../schema.js';
import { diplomaStorageKey, type DiplomaTemplatePlaces } from '../places.js';
import {
  deleteDiplomaTemplate,
  getDiplomaTemplate,
  parseDiplomaTemplatePlaces,
  saveDiplomaTemplate,
} from '../service.js';

const sha = (c: string) => c.repeat(64);

/** Synthetic places: slot boxes in mm on A4, as the analyser (ADM-015 item 3) returns them. */
function placesFor(tournamentId: string, seed = 'a'): DiplomaTemplatePlaces {
  const entry = (place: 1 | 2 | 3, contentType: 'image/png' | 'image/jpeg' | 'application/pdf') => {
    const hash = sha(String.fromCharCode(seed.charCodeAt(0) + place - 1));
    return {
      storageKey: diplomaStorageKey(tournamentId, place, hash),
      sha256: hash,
      contentType,
      slot: { x: 30, y: 140 + place, width: 150, height: 22.5 },
      color: '#1a2b3c',
      fontSize: 36,
    };
  };
  return { '1': entry(1, 'image/png'), '2': entry(2, 'image/jpeg'), '3': entry(3, 'application/pdf') };
}

function codeAndField(run: () => unknown): { status: number; code: string; field?: string } | null {
  try {
    run();
    return null;
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    return { status: err.status, code: err.code, field: err.field };
  }
}

describe('ADM-017: the diploma_template table', () => {
  let db: Db;
  let cleanup: () => Promise<void>;

  async function newTournament(): Promise<string> {
    const id = `t-${randomUUID().slice(0, 8)}`;
    await db.insert(tournaments).values({
      id, name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Športová hala Žilina',
      status: 'Draft', settings: '{}', refereePinHash: 'x', pinVersion: 1,
    });
    return id;
  }

  beforeAll(async () => {
    const test = await createTestDatabase();
    db = test.db;
    cleanup = test.cleanup;
  });
  afterAll(async () => {
    await cleanup();
  });

  it('ADM-017 AC5: the migration makes diploma_template with tournament_id as its key, places jsonb and updated_at', async () => {
    const { rows } = await db.execute<{ column_name: string; data_type: string; is_nullable: string }>(sql`
      select column_name, data_type, is_nullable from information_schema.columns
      where table_name = 'diploma_template' order by ordinal_position`);
    expect(rows).toEqual([
      { column_name: 'tournament_id', data_type: 'text', is_nullable: 'NO' },
      { column_name: 'places', data_type: 'jsonb', is_nullable: 'NO' },
      { column_name: 'updated_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
    ]);
  });

  it('ADM-017 AC1, AC5: saves the three places of a tournament in one row and reads them back', async () => {
    const id = await newTournament();
    expect(await getDiplomaTemplate(db, id)).toBeNull();
    const places = placesFor(id);
    const { saved, replaced } = await saveDiplomaTemplate(db, id, places);
    expect(replaced).toBeNull();
    expect(saved.places).toEqual(places);
    const read = await getDiplomaTemplate(db, id);
    expect(read?.places).toEqual(places);
    expect(read?.updatedAt).toBeInstanceOf(Date);
    const rows = await db.select().from(diplomaTemplates).where(eq(diplomaTemplates.tournamentId, id));
    expect(rows).toHaveLength(1);
  });

  it('ADM-017 AC5: uploading again replaces all three places in the same row and returns the replaced one', async () => {
    const id = await newTournament();
    const first = placesFor(id, 'a');
    const second = placesFor(id, 'd');
    const { saved: s1 } = await saveDiplomaTemplate(db, id, first);
    const { saved: s2, replaced } = await saveDiplomaTemplate(db, id, second);
    expect(replaced?.places).toEqual(first);
    expect(s2.places).toEqual(second);
    expect(s2.updatedAt.getTime()).toBeGreaterThanOrEqual(s1.updatedAt.getTime());
    expect(await db.select().from(diplomaTemplates).where(eq(diplomaTemplates.tournamentId, id))).toHaveLength(1);
  });

  it('ADM-017 AC5: one row per tournament; two tournaments keep their own templates', async () => {
    const a = await newTournament();
    const b = await newTournament();
    await saveDiplomaTemplate(db, a, placesFor(a, 'a'));
    await saveDiplomaTemplate(db, b, placesFor(b, 'd'));
    expect((await getDiplomaTemplate(db, a))?.places).toEqual(placesFor(a, 'a'));
    expect((await getDiplomaTemplate(db, b))?.places).toEqual(placesFor(b, 'd'));
    await expect(
      db.insert(diplomaTemplates).values({ tournamentId: a, places: placesFor(a) }),
    ).rejects.toThrow();
  });

  it('ADM-015 AC1, ADM-017 AC5: deleting removes the three places together and returns them for the file clean-up', async () => {
    const id = await newTournament();
    const places = placesFor(id);
    await saveDiplomaTemplate(db, id, places);
    const deleted = await deleteDiplomaTemplate(db, id);
    expect(deleted?.places).toEqual(places);
    expect(await getDiplomaTemplate(db, id)).toBeNull();
    expect(await deleteDiplomaTemplate(db, id)).toBeNull();
  });

  it('ADM-017 AC5: deleting the tournament (ADM-012) deletes its row', async () => {
    const id = await newTournament();
    await saveDiplomaTemplate(db, id, placesFor(id));
    await deleteTournament(db, id, 'admin@example.test');
    expect(await getDiplomaTemplate(db, id)).toBeNull();
  });

  it('ADM-017 AC5: a template needs an existing tournament (404 NOT_FOUND)', async () => {
    await expect(saveDiplomaTemplate(db, 'missing', placesFor('missing'))).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('ADM-017 AC5: two first saves at once: one replaces the other, so no file is left unaccounted for', async () => {
    const id = await newTournament();
    const [a, b] = await Promise.all([
      saveDiplomaTemplate(db, id, placesFor(id, 'a')),
      saveDiplomaTemplate(db, id, placesFor(id, 'd')),
    ]);
    const replacedCount = [a.replaced, b.replaced].filter((r) => r !== null).length;
    expect(replacedCount).toBe(1);
    const last = a.replaced === null ? b : a;
    const first = a.replaced === null ? a : b;
    expect(last.replaced?.places).toEqual(first.saved.places);
    expect((await getDiplomaTemplate(db, id))?.places).toEqual(last.saved.places);
  });

  it('ADM-017 AC5: an upper-case colour is stored in lower case', async () => {
    const id = await newTournament();
    const good = placesFor(id);
    const { saved } = await saveDiplomaTemplate(db, id, { ...good, '1': { ...good['1'], color: '#ABCDEF' } });
    expect(saved.places['1'].color).toBe('#abcdef');
  });

  it('ADM-017 AC5: the server validates the places before saving; nothing invalid reaches the table', async () => {
    const id = await newTournament();
    const good = placesFor(id);
    const bad: Array<[string, unknown]> = [
      ['not an object', 'x'],
      ['a missing place', { '1': good['1'], '2': good['2'] }],
      ['an extra place', { ...good, '4': good['1'] }],
      ['an extra field', { ...good, '1': { ...good['1'], name: 'Mária Kováčová' } }],
      ['SVG content type', { ...good, '1': { ...good['1'], contentType: 'image/svg+xml' } }],
      ['a short checksum', { ...good, '1': { ...good['1'], sha256: 'abc' } }],
      ['a short colour', { ...good, '1': { ...good['1'], color: '#abc' } }],
      ['a colour name', { ...good, '1': { ...good['1'], color: 'red' } }],
      ['font size 0', { ...good, '1': { ...good['1'], fontSize: 0 } }],
      ['font size 145', { ...good, '1': { ...good['1'], fontSize: 145 } }],
      ['a negative x', { ...good, '1': { ...good['1'], slot: { ...good['1'].slot, x: -1 } } }],
      ['a zero width', { ...good, '1': { ...good['1'], slot: { ...good['1'].slot, width: 0 } } }],
      ['a box past the right edge', { ...good, '1': { ...good['1'], slot: { x: 100, y: 10, width: 110.01, height: 10 } } }],
      ['a box past the bottom edge', { ...good, '1': { ...good['1'], slot: { x: 10, y: 290, width: 10, height: 7.01 } } }],
      ['another tournament\'s file', { ...good, '1': { ...good['1'], storageKey: diplomaStorageKey('other', 1, good['1'].sha256) } }],
      ['a key for another place', { ...good, '1': { ...good['1'], storageKey: diplomaStorageKey(id, 2, good['1'].sha256) } }],
      ['a key with another checksum', { ...good, '1': { ...good['1'], storageKey: diplomaStorageKey(id, 1, sha('f')) } }],
    ];
    for (const [label, places] of bad) {
      expect(codeAndField(() => parseDiplomaTemplatePlaces(id, places)), label).toEqual({
        status: 400, code: 'VALIDATION_ERROR', field: 'places',
      });
      await expect(saveDiplomaTemplate(db, id, places), label).rejects.toBeInstanceOf(AppError);
    }
    expect(await getDiplomaTemplate(db, id)).toBeNull();
  });

  it('ADM-017 AC5: boundary values are accepted: a box exactly to the page edge and font sizes 6 and 144', () => {
    const id = 't-edge';
    const good = placesFor(id);
    const edge = {
      ...good,
      '1': { ...good['1'], slot: { x: 0, y: 0, width: 210, height: 297 }, fontSize: 6 },
      '2': { ...good['2'], fontSize: 144 },
    };
    expect(parseDiplomaTemplatePlaces(id, edge)).toEqual(edge);
  });
});
