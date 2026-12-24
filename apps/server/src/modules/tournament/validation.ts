import { z } from 'zod';
import { DEFAULT_RANKING_CRITERIA, RANKING_CRITERIA, STORED_RANKING_CRITERIA, isValidIban, normalizeIban } from '@tournaments/rules';

/** Table queue depth (TAB-002 AC1, TAB-003 AC1): matches each table's queue holds; default 3. */
export const DEFAULT_QUEUE_DEPTH = 3;
export const MIN_QUEUE_DEPTH = 1;
export const MAX_QUEUE_DEPTH = 10;
const queueDepthSchema = z.number().int().min(MIN_QUEUE_DEPTH).max(MAX_QUEUE_DEPTH);

/** Reads the queue depth from the stored settings JSON; a missing, broken or out-of-range value gives the default. */
export function resolveQueueDepth(settingsJson: string | null | undefined): number {
  try {
    const parsed: unknown = JSON.parse(settingsJson ?? '{}');
    if (parsed && typeof parsed === 'object') {
      const result = queueDepthSchema.safeParse((parsed as Record<string, unknown>).queueDepth);
      if (result.success) return result.data;
    }
  } catch {
    // fall through to the default
  }
  return DEFAULT_QUEUE_DEPTH;
}

/**
 * Tap-to-confirm (TAB-003 item 4): when true, each refill and swap of the table queues waits for the admin's
 * confirmation. Off when the setting is absent or not a boolean.
 */
export function resolveTapToConfirm(settingsJson: string | null | undefined): boolean {
  try {
    const parsed: unknown = JSON.parse(settingsJson ?? '{}');
    if (parsed && typeof parsed === 'object') return (parsed as Record<string, unknown>).tapToConfirm === true;
  } catch {
    // fall through to off
  }
  return false;
}

/**
 * TV timeout icon (SCO-009 item 6, ADM-002 item 1): when true, the TV card shows an icon on the side of a player who
 * has used their timeout. On when the setting is absent or not a boolean (SCO-009 Default).
 */
export function resolveTvTimeoutIcon(settingsJson: string | null | undefined): boolean {
  try {
    const parsed: unknown = JSON.parse(settingsJson ?? '{}');
    if (parsed && typeof parsed === 'object') return (parsed as Record<string, unknown>).tvTimeoutIcon !== false;
  } catch {
    // fall through to on
  }
  return true;
}

/** No-show timer (SCO-011 AC1): minutes after a match is called before the referee is prompted for a walkover; default 10. */
export const DEFAULT_NO_SHOW_MINUTES = 10;
export const MIN_NO_SHOW_MINUTES = 1;
export const MAX_NO_SHOW_MINUTES = 60;
const noShowMinutesSchema = z.number().int().min(MIN_NO_SHOW_MINUTES).max(MAX_NO_SHOW_MINUTES);

/** Reads the no-show timer from the stored settings JSON; a missing, broken or out-of-range value gives the default. */
export function resolveNoShowMinutes(settingsJson: string | null | undefined): number {
  try {
    const parsed: unknown = JSON.parse(settingsJson ?? '{}');
    if (parsed && typeof parsed === 'object') {
      const result = noShowMinutesSchema.safeParse((parsed as Record<string, unknown>).noShowMinutes);
      if (result.success) return result.data;
    }
  } catch {
    // fall through to the default
  }
  return DEFAULT_NO_SHOW_MINUTES;
}

/** SPN-011 item 2: the recipient's name and the organiser's own text. */
export const MAX_RECIPIENT_LENGTH = 70;
export const MAX_SUPPORT_TEXT_LENGTH = 300;

/** The `support` settings key (SPN-011): the bank details and the switch. */
export interface SupportSettings {
  enabled: boolean;
  iban: string;
  recipient: string;
  text: string;
}

/**
 * A change of the support details: only the fields it names. The lengths here only bound the input; `checkSupport`
 * judges the merged result and names the failing field.
 */
export const supportPatchSchema = z
  .strictObject({ enabled: z.boolean(), iban: z.string().max(100), recipient: z.string().max(200), text: z.string().max(2000) })
  .partial();

/**
 * SPN-011 items 2 and 3: the details as they are stored (the IBAN without spaces in upper case, the name and the text
 * trimmed), or the field that is wrong. While support is off, an empty IBAN or name is allowed.
 */
export function checkSupport(value: Record<string, unknown>): { support: SupportSettings } | { field: keyof SupportSettings } {
  const enabled = value.enabled === true;
  const iban = typeof value.iban === 'string' ? normalizeIban(value.iban) : '';
  const recipient = typeof value.recipient === 'string' ? value.recipient.trim() : '';
  const text = typeof value.text === 'string' ? value.text.trim() : '';
  if (iban === '' ? enabled : !isValidIban(iban)) return { field: 'iban' };
  // Control characters are refused: the name is a field of the payment order.
  // A name of marks or signs only would leave the code's beneficiary empty once diacritics are removed.
  const badName = [...recipient].length > MAX_RECIPIENT_LENGTH || /\p{Cc}/u.test(recipient) || !/[\p{L}\p{N}]/u.test(recipient);
  if (recipient === '' ? enabled : badName) return { field: 'recipient' };
  if ([...text].length > MAX_SUPPORT_TEXT_LENGTH) return { field: 'text' };
  return { support: { enabled, iban, recipient, text } };
}

/**
 * SPN-011 item 5: the details the public may read, only while support is on and they are still valid; otherwise null.
 */
export function resolveSupport(settingsJson: string | null | undefined): Omit<SupportSettings, 'enabled'> | null {
  try {
    const parsed: unknown = JSON.parse(settingsJson ?? '{}');
    const stored = (parsed as Record<string, unknown> | null)?.support;
    if (stored && typeof stored === 'object') {
      const result = checkSupport(stored as Record<string, unknown>);
      if ('support' in result && result.support.enabled) {
        const { iban, recipient, text } = result.support;
        return { iban, recipient, text };
      }
    }
  } catch {
    // fall through to no support
  }
  return null;
}

export const registrationSettingsSchema = z.object({
  playerCap: z.number().int().positive().optional().nullable(),
  waitlistEnabled: z.boolean().optional(),
  approvalMode: z.boolean().optional(),
  phoneEnabled: z.boolean().optional(),
  emailEnabled: z.boolean().optional(),
});

/** REG-002 AC1: which optional contact fields the registration form shows; both off unless stored as true. */
export function resolveContactFields(settingsJson: string | null | undefined): { phone: boolean; email: boolean } {
  try {
    const parsed: unknown = JSON.parse(settingsJson ?? '{}');
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      return { phone: record.phoneEnabled === true, email: record.emailEnabled === true };
    }
  } catch {
    // fall through to both off
  }
  return { phone: false, email: false };
}

/** DIV-010 item 4: a best-of per playoff row (`PLAYOFF_ROWS`); only those keys. */
export const playoffRowsSchema = z
  .object({ preliminary: z.union([z.literal(3), z.literal(5), z.literal(7)]), roundOf64: z.union([z.literal(3), z.literal(5), z.literal(7)]), roundOf16: z.union([z.literal(3), z.literal(5), z.literal(7)]), semiFinal: z.union([z.literal(3), z.literal(5), z.literal(7)]), final: z.union([z.literal(3), z.literal(5), z.literal(7)]) })
  .partial()
  .strict();

export const matchFormatsSchema = z.object({
  group: z.union([z.literal(3), z.literal(5), z.literal(7)]).default(3),
  /** DIV-010 item 4: the playoff rows, counted from the final. */
  playoffRows: playoffRowsSchema.optional(),
  /** Read only: per-round values saved before the rows (DIV-010 Default, old values). */
  playoffRounds: z.record(z.string(), z.union([z.literal(3), z.literal(5), z.literal(7)])).optional(),
  /** Read only: a playoff-wide value saved before (DIV-010 item 5). */
  playoff: z.union([z.literal(3), z.literal(5), z.literal(7)]).optional(),
});

export const standingsPointsSchema = z.object({
  winPoints: z.number().int().min(0).default(2),
  playedLossPoints: z.number().int().min(0).default(1),
  walkoverLossPoints: z.number().int().min(0).default(0),
});

/** RUL-008 item 2: the criteria an admin can order (the rules package's list). */
export const rankingCriterionEnum = z.enum(RANKING_CRITERIA);
/** RUL-008 item 2 Default: what a stored order may hold, read only: "matches won", stored before 2026-12-19, reads as win percentage. */
export const storedRankingCriterionEnum = z.enum(STORED_RANKING_CRITERIA);

export const tournamentSettingsSchema = registrationSettingsSchema.extend({
  matchFormats: matchFormatsSchema.optional(),
  standingsPoints: standingsPointsSchema.optional().default({ winPoints: 2, playedLossPoints: 1, walkoverLossPoints: 0 }),
  tiebreakOrder: z.array(rankingCriterionEnum).optional().default([...DEFAULT_RANKING_CRITERIA]),
  queueDepth: z.number().int().min(MIN_QUEUE_DEPTH).max(MAX_QUEUE_DEPTH).optional(),
  noShowMinutes: noShowMinutesSchema.optional(),
  tapToConfirm: z.boolean().optional(),
  tvTimeoutIcon: z.boolean().optional(),
  targetGroupSize: z.number().int().min(2).optional(),
  groupCount: z.number().int().optional(),
}).passthrough();

/**
 * A settings change: only the keys it names. Unlike a read of the whole settings, it fills in no defaults, so a
 * change of one key can never put the default over another key that was set before (ADM-002 item 1).
 */
export const tournamentSettingsPatchSchema = z
  .object({
    ...registrationSettingsSchema.shape,
    // Nested keys without defaults: only the fields a change names are set (the service merges them into the stored values).
    matchFormats: z
      .object({
        group: z.union([z.literal(3), z.literal(5), z.literal(7)]).optional(),
        playoffRows: playoffRowsSchema.optional(),
      })
      .strict()
      .optional(),
    standingsPoints: z
      .object({
        winPoints: z.number().int().min(0).optional(),
        playedLossPoints: z.number().int().min(0).optional(),
        walkoverLossPoints: z.number().int().min(0).optional(),
      })
      .optional(),
    // RUL-008 item 2: an order names each criterion once (the setup screen refuses a repeat too).
    tiebreakOrder: z.array(rankingCriterionEnum).refine((order) => new Set(order).size === order.length).optional(),
    queueDepth: z.number().int().min(MIN_QUEUE_DEPTH).max(MAX_QUEUE_DEPTH).optional(),
    noShowMinutes: noShowMinutesSchema.optional(),
    tapToConfirm: z.boolean().optional(),
    tvTimeoutIcon: z.boolean().optional(),
    targetGroupSize: z.number().int().min(2).optional(),
    groupCount: z.number().int().optional(),
    support: supportPatchSchema.optional(),
  })
  .passthrough();

/** Settings as an object, or as JSON text of one; both end as the same object, merged into what is stored. */
const settingsPatch = z.union([
  tournamentSettingsPatchSchema,
  z.string().transform((text, ctx) => {
    try {
      const parsed = tournamentSettingsPatchSchema.safeParse(JSON.parse(text));
      if (parsed.success) return parsed.data;
    } catch {
      // not JSON: refused below
    }
    ctx.addIssue({ code: 'custom', message: 'invalid settings' });
    return z.NEVER;
  }),
]);

/** The earliest year a tournament date may have: an event date before it is a typing error. */
export const MIN_TOURNAMENT_YEAR = 2000;

/** A calendar date written as YYYY-MM-DD (the stored form), from MIN_TOURNAMENT_YEAR on. */
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value && Number(value.slice(0, 4)) >= MIN_TOURNAMENT_YEAR;
  });

export const MAX_NAME_LENGTH = 120;

/**
 * What an admin may send to PATCH. Strict: a key that is not listed is refused, so a client can never set a stored
 * hash, a PIN version or the lifecycle status (that moves only through /start and /complete).
 */
export const updateTournamentSchema = z.strictObject({
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH).optional(),
  date: isoDate.optional(),
  venue: z.string().trim().min(1).max(MAX_NAME_LENGTH).optional(),
  settings: settingsPatch.optional(),
  registrationAction: z.enum(['open', 'close'], {
    message: "registrationAction must be 'open' or 'close'",
  }).optional(),
  refereePin: z.string().regex(/^\d{4,8}$/, 'PIN must be 4 to 8 digits').optional(),
  /** BUF-001 item 5: the buffet PIN, the same 4 to 8 digits; independent of the referee PIN. */
  buffetPin: z.string().regex(/^\d{4,8}$/, 'PIN must be 4 to 8 digits').optional(),
  /** The `version` the admin's screen was showing; a different current version is refused with 409 STALE_VERSION. */
  expectedVersion: z.string().min(1).max(64).optional(),
});

export type UpdateTournamentInput = z.infer<typeof updateTournamentSchema>;
