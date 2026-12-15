import type { Db } from '../../lib/db.js';
import { tournaments } from './schema.js';
import { eq } from 'drizzle-orm';
import { auditService } from '../audit/service.js';
import { divisionsService } from '../divisions/service.js';
import { scrypt, randomBytes } from 'crypto';
import { promisify } from 'util';

const scryptAsync = promisify(scrypt);

export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = (await scryptAsync(pin, salt, 64)) as Buffer;
  return `${salt}:${derivedKey.toString('hex')}`;
}

export interface TournamentInput {
  name?: string;
  date?: string;
  venue?: string;
  status?: 'Draft' | 'Running' | 'Completed';
  settings?: string;
  registrationKeyHash?: string;
  refereePin?: string;
  refereePinHash?: string;
  pinVersion?: number;
}

export async function getOrCreateTournament(db: Db): Promise<typeof tournaments.$inferSelect> {
  const [existing] = await db.select().from(tournaments).where(eq(tournaments.id, 'current')).limit(1);
  if (existing) {
    return existing;
  }
  const defaultTournament = {
    id: 'current',
    name: 'Rally — Slovenský pohár',
    date: '2026-12-29',
    venue: 'Bratislava',
    status: 'Draft' as const,
    settings: '{}',
    refereePinHash: 'default_pin_hash',
    pinVersion: 1,
    singletonKey: true as const,
  };
  await db.insert(tournaments).values(defaultTournament).onConflictDoNothing();
  await divisionsService.createDefaultDivisions(db, defaultTournament.id);
  const [created] = await db.select().from(tournaments).where(eq(tournaments.id, 'current')).limit(1);
  return created || defaultTournament;
}

export async function updateTournamentDetails(db: Db, input: TournamentInput, actorWho = 'admin@tournaments.sk') {
  return await db.transaction(async (tx) => {
    const beforeState = await getOrCreateTournament(tx as unknown as Db);

    const updateData: Record<string, unknown> = {};
    if (input.name !== undefined) updateData.name = input.name;
    if (input.date !== undefined) updateData.date = input.date;
    if (input.venue !== undefined) updateData.venue = input.venue;
    if (input.status !== undefined) updateData.status = input.status;
    if (input.settings !== undefined) updateData.settings = input.settings;
    if (input.registrationKeyHash !== undefined) updateData.registrationKeyHash = input.registrationKeyHash;
    if (input.refereePin !== undefined) {
      updateData.refereePinHash = await hashPin(input.refereePin);
      updateData.pinVersion = beforeState.pinVersion + 1;
    } else {
      if (input.refereePinHash !== undefined) updateData.refereePinHash = input.refereePinHash;
      if (input.pinVersion !== undefined) updateData.pinVersion = input.pinVersion;
    }

    await tx.update(tournaments).set(updateData).where(eq(tournaments.id, 'current'));

    const [afterState] = await tx.select().from(tournaments).where(eq(tournaments.id, 'current')).limit(1);

    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'tournament.update',
      before: beforeState as unknown as Record<string, unknown>,
      after: afterState as unknown as Record<string, unknown>,
    });

    return afterState;
  });
}
