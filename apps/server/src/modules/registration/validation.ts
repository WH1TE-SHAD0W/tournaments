import { memberStateEnum, playerStatusEnum } from './schema.js';
import { z } from 'zod';

const blankToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);

/** REG-002 AC1 limits: phone 6-20 characters (digits, spaces, +, -, brackets), email up to 254. */
export const phoneValueSchema = z.string().trim().min(6).max(20).regex(/^[0-9 +()-]+$/);
export const emailValueSchema = z.string().trim().max(254).email('Invalid email address');

/**
 * REG-008 item 1: "Zobraziť moje meno verejne" (absent means shown) and the nickname. Only the types are checked here:
 * the rules depend on the choice (item 14: a nickname sent with a shown name is ignored), see `readNameChoice`.
 */
const nameChoiceFields = {
  showName: z.boolean().optional(),
  nickname: z.string().nullable().optional(),
};

export const addPlayerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80, 'Name must be at most 80 characters'),
  age: z.number().int().min(4).max(100),
  sex: z.enum(['M', 'F', 'other'], { message: 'Sex must be M, F or other' }),
  // REG-002 AC1: optional; a blank value counts as absent. Phone 6-20 characters (digits, spaces, +, -, brackets), email up to 254.
  phone: z.preprocess(blankToNull, phoneValueSchema.optional().nullable()),
  email: z.preprocess(blankToNull, emailValueSchema.optional().nullable()),
  parentConsent: z.boolean().optional(),
  ...nameChoiceFields,
}).refine((data) => {
  if (data.age < 16 && !data.parentConsent) {
    return false;
  }
  return true;
}, {
  message: 'Parent or guardian confirmation is required for players under 16',
  path: ['parentConsent'],
});

export const editPlayerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80, 'Name must be at most 80 characters').optional(),
  // PRV-003: after the event a player has no age or sex, and the form sends them back empty (null or a
  // blank). editPlayer checks the add form's limits only for a value that CHANGES, as for phone and email.
  age: z.preprocess(blankToNull, z.number().int().nullable().optional()),
  sex: z.preprocess(blankToNull, z.string().trim().max(20).nullable().optional()),
  // Same limits as the add form, but enforced in editPlayer only for a value that CHANGES, so a
  // player with older data can still be edited when the form sends these fields back unchanged.
  phone: z.string().max(254).optional().nullable(),
  email: z.string().max(254).optional().nullable(),
  status: z.enum(['active', 'withdrawn', 'waitlist', 'pending']).optional(),
  divisionId: z.string().min(1).optional().nullable(),
  ...nameChoiceFields,
});

/** ADM-018 (#1323): mark or unmark a club player. */
export const clubPlayerSchema = z.strictObject({
  clubPlayer: z.boolean(),
});

/** ADM-022 (#1669): set a player to Off, Klub or SSTZ. */
export const memberStateSchema = z.strictObject({
  state: z.enum(memberStateEnum.enumValues),
});

/** ADM-021 (#1477): mark a player as present (true) or take the mark back (false). */
export const arrivedSchema = z.strictObject({
  arrived: z.boolean(),
});

export const importPreviewSchema = z.object({
  content: z.string().min(1, 'Content is required').max(100_000, 'Content is too large'),
  parentConfirmed: z.boolean().optional(),
});

export const mergePlayersSchema = z.object({
  keepId: z.string().uuid('Invalid player ID format'),
  removeId: z.string().uuid('Invalid player ID format'),
});

/** PRV-004: the record's `updatedAt` (ISO, to the millisecond) as the admin's confirmation screen read it. */
export const deletePlayerSchema = z.strictObject({
  version: z.iso.datetime(),
});

/** PRV-003 item 1: the removal runs only with an explicit confirmation from the admin's screen. */
export const removeEventDataSchema = z.strictObject({
  confirm: z.literal(true),
});

/** Free text from a query: Postgres refuses a NUL character in text, so it is invalid input, not a 500. */
const queryTextSchema = z.string().refine((v) => !v.includes('\u0000'));

/**
 * The admin players list filters (ADM-003). Each is optional and an empty value means no filter, as before
 * #1191; a status outside the player statuses is invalid input (it used to reach Postgres and answer 500).
 */
export const adminPlayersQuerySchema = z.object({
  status: z.union([z.enum(playerStatusEnum.enumValues), z.literal('')]).optional(),
  divisionId: queryTextSchema.optional(),
  q: queryTextSchema.optional(),
  /**
   * ADM-019 item 1: the admin-only "Klub" filter. `true` keeps only the marked players (ADM-018),
   * `false` only the unmarked ones; absent or empty means no filter. Admin routes only (PRV-001 item 5).
   */
  clubPlayer: z.union([z.enum(['true', 'false']), z.literal('')]).optional(),
  /** ADM-022 item 6: the filter by state, Off, Klub or SSTZ; absent or empty means no filter. Admin routes only. */
  state: z.union([z.enum(memberStateEnum.enumValues), z.literal('')]).optional(),
  /**
   * ADM-003 item 6: the attendance filter (ADM-021). `true` keeps the active players marked present, `false` the
   * active ones who are not; absent or empty means no filter. Admin routes only (PRV-001 item 7).
   */
  arrived: z.union([z.enum(['true', 'false']), z.literal('')]).optional(),
});

export type AddPlayerInput = z.infer<typeof addPlayerSchema>;
export type EditPlayerInput = z.infer<typeof editPlayerSchema>;
export const playerIdParamSchema = z.object({
  id: z.string().uuid('Invalid player ID format'),
});

export type PlayerIdParam = z.infer<typeof playerIdParamSchema>;
