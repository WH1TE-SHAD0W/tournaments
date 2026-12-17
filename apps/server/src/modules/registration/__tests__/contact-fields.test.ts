import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { createTournamentRoutes } from '../../tournament/routes.js';
import { resolveContactFields } from '../../tournament/validation.js';
import { players } from '../schema.js';

async function setup(settings?: Record<string, unknown>) {
  const { db, connectionString, cleanup } = await createTestDatabase();
  process.env.DATABASE_URL = connectionString;
  await getOrCreateTournament(db);
  const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
  const admin = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));
  const patch = (id: string, body: unknown) =>
    admin.request('/api/tournament', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-request-id': id },
      body: JSON.stringify(body),
    });
  if (settings) await patch('req-settings', { settings });
  const open = await patch('req-open', { registrationAction: 'open' });
  const key = ((await open.json()) as { registrationKey: string }).registrationKey;
  const app = createApp({ db });
  const register = (id: string, extra: Record<string, unknown>) =>
    app.request('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-request-id': id, 'cf-connecting-ip': '198.51.100.5' },
      body: JSON.stringify({ name: 'Jozef Horváth', age: 30, sex: 'M', t: key, cfTurnstileToken: 'test-valid-turnstile-token', ...extra }),
    });
  return { db, app, key, register, cleanup };
}

describe('REG-002 AC1 & ADM-002 AC1: optional contact fields the admin enabled', () => {
  it('REG-002 AC1: GET /api/register tells the form which fields are on, only for a valid key; stored settings without the keys mean off', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { app, key, cleanup } = await setup();
    try {
      const off = (await (await app.request(`/api/register?t=${key}`)).json()) as { open: boolean; valid: boolean; fields: { phone: boolean; email: boolean } };
      expect(off).toEqual({ open: true, valid: true, fields: { phone: false, email: false } });
      expect(resolveContactFields('{"playerCap":5}')).toEqual({ phone: false, email: false });
      expect(resolveContactFields('not json')).toEqual({ phone: false, email: false });
      expect(resolveContactFields('{"phoneEnabled":"yes"}')).toEqual({ phone: false, email: false });
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });

  it('REG-002 AC1: with phone and email enabled the form sees both, but never for a wrong key', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { app, key, cleanup } = await setup({ phoneEnabled: true, emailEnabled: true });
    try {
      const on = (await (await app.request(`/api/register?t=${key}`)).json()) as { fields: unknown };
      expect(on.fields).toEqual({ phone: true, email: true });
      const wrong = (await (await app.request('/api/register?t=wrong-key-not-real')).json()) as { valid: boolean; fields: unknown };
      expect(wrong.valid).toBe(false);
      expect(wrong.fields).toEqual({ phone: false, email: false });
      const none = (await (await app.request('/api/register')).json()) as { fields: unknown };
      expect(none.fields).toEqual({ phone: false, email: false });
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });

  it('REG-002 AC1: a field that is off is refused with its name and nothing is stored; blank counts as absent', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, register, cleanup } = await setup({ phoneEnabled: true });
    try {
      const email = await register('req-email-off', { email: 'jozef@example.test' });
      expect(email.status).toBe(400);
      expect(await email.json()).toEqual({ code: 'VALIDATION_ERROR', field: 'email' });
      expect(await db.select().from(players)).toHaveLength(0);

      const blank = await register('req-blank', { email: '  ', phone: '' });
      expect(blank.status).toBe(201);
      const phoneOn = await register('req-phone-on', { name: 'Mária Kováčová', phone: '+421 900 123 456' });
      expect(phoneOn.status).toBe(201);
      const rows = await db.select().from(players);
      expect(rows.find((p) => p.name === 'Mária Kováčová')?.phone).toBe('+421 900 123 456');
      expect(rows.find((p) => p.name === 'Jozef Horváth')?.phone).toBeNull();
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });

  it('REG-002 AC1: a phone is off by default (refused as phone), and limits apply: phone 6-20 allowed characters, email up to 254', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, register, cleanup } = await setup();
    try {
      const off = await register('req-phone-off', { phone: '+421 900 123 456' });
      expect(off.status).toBe(400);
      expect(((await off.json()) as { field: string }).field).toBe('phone');
      await cleanup();
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = oldDbUrl;
    }
    const second = await setup({ phoneEnabled: true, emailEnabled: true });
    try {
      const bad: Array<[string, Record<string, unknown>, string]> = [
        ['req-p-short', { phone: '12345' }, 'phone'],
        ['req-p-long', { phone: '1'.repeat(21) }, 'phone'],
        ['req-p-chars', { phone: '0900 abc 123' }, 'phone'],
        ['req-e-long', { email: `${'a'.repeat(250)}@example.test` }, 'email'],
        ['req-e-bad', { email: 'not-an-email' }, 'email'],
      ];
      for (const [id, body, field] of bad) {
        const res = await second.register(id, body);
        expect(res.status, id).toBe(400);
        expect(((await res.json()) as { field: string }).field).toBe(field);
      }
      expect(await second.db.select().from(players)).toHaveLength(0);
      const ok = await second.register('req-ok', { phone: '(0900) 123-456', email: 'jozef@example.test' });
      expect(ok.status).toBe(201);
      void db;
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = oldDbUrl;
      await second.cleanup();
    }
  });
});
