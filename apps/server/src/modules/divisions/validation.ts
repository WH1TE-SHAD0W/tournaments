import { z } from 'zod';

export const bestOfOverridesSchema = z.object({
  group: z.union([z.literal(3), z.literal(5), z.literal(7)]).optional(),
  /** DIV-010 item 4: the playoff rows, counted from the final. */
  playoffRows: z
    .object({ preliminary: z.union([z.literal(3), z.literal(5), z.literal(7)]), roundOf64: z.union([z.literal(3), z.literal(5), z.literal(7)]), roundOf16: z.union([z.literal(3), z.literal(5), z.literal(7)]), semiFinal: z.union([z.literal(3), z.literal(5), z.literal(7)]), final: z.union([z.literal(3), z.literal(5), z.literal(7)]) })
    .partial()
    .strict()
    .optional(),
  /** Per-round values saved before the rows (DIV-010 Default, old values): kept as read, never written by the screens. */
  playoffRounds: z.record(z.string(), z.union([z.literal(3), z.literal(5), z.literal(7)])).optional(),
  /** A playoff-wide value saved before (DIV-010 item 5): read only. */
  playoff: z.union([z.literal(3), z.literal(5), z.literal(7)]).optional(),
});

export const bestOfOverridesField = z.union([
  z.string().refine((val) => {
    try {
      const parsed = JSON.parse(val);
      bestOfOverridesSchema.parse(parsed);
      return true;
    } catch {
      return false;
    }
  }, { message: 'Invalid bestOfOverrides JSON or match formats' }),
  bestOfOverridesSchema.transform((val) => JSON.stringify(val)),
]);

export const createDivisionSchema = z.object({
  id: z.string().min(1),
  tournamentId: z.string().min(1).optional(),
  name: z.string().min(1),
  minAge: z.number().int().min(0).optional().default(0),
  maxAge: z.number().int().max(120).optional().default(120),
  sexRule: z.enum(['any', 'male', 'female']).optional().default('any'),
  groupSize: z.number().int().min(2).max(16).optional().default(4),
  groupCount: z.number().int().min(1).max(24).optional(),
  qualifiersCount: z.number().int().min(1).optional().default(2),
  bracketMode: z.enum(['byes', 'play_in']).optional().default('byes'),
  tieDecider: z.enum(['head_to_head', 'sets_diff', 'points_diff']).optional().default('head_to_head'),
  bestOfOverrides: bestOfOverridesField.optional().default('{}'),
  // DIV-012 (#1317): the phase whose timeline creates it; the latest phase when left out.
  phase: z.number().int().min(1).max(1000).optional(),
}).refine((data) => data.minAge <= data.maxAge, {
  message: 'minAge must be less than or equal to maxAge',
  path: ['minAge'],
});

export const updateDivisionSchema = z.object({
  name: z.string().min(1).optional(),
  minAge: z.number().int().min(0).optional(),
  maxAge: z.number().int().max(120).optional(),
  sexRule: z.enum(['any', 'male', 'female']).optional(),
  groupSize: z.number().int().min(2).max(16).optional(),
  /** DIV-005 AC1: a group count, or null to size the groups by the target size again. */
  groupCount: z.number().int().min(1).max(24).nullable().optional(),
  qualifiersCount: z.number().int().min(1).optional(),
  bracketMode: z.enum(['byes', 'play_in']).optional(),
  tieDecider: z.enum(['head_to_head', 'sets_diff', 'points_diff']).optional(),
  bestOfOverrides: bestOfOverridesField.optional(),
  smallDivisionChoice: z.enum(['one_group', 'straight_to_bracket']).nullable().optional(),
});

export const updateDivisionStageSchema = z.object({
  stage: z.enum(['pool', 'started', 'group_stage', 'playoffs', 'completed']),
});

export type UpdateDivisionStageInput = z.infer<typeof updateDivisionStageSchema>;

export const runDrawSchema = z.object({
  seed: z.number().int().optional(),
});

export type RunDrawInput = z.infer<typeof runDrawSchema>;

export const startDivisionSchema = z.object({
  seed: z.number().int().optional(),
  // DIV-011 AC1: the picked seeds, best first. Membership, duplicates and pins are checked by the service.
  seedPlayerIds: z.array(z.string().min(1).max(64)).max(200).optional(),
});

export type StartDivisionInput = z.infer<typeof startDivisionSchema>;

export const mergeDivisionsSchema = z.object({
  sourceDivisionIds: z.array(z.string().min(1)).min(1),
  targetDivisionId: z.string().min(1),
});

/**
 * The new division of a split: the create fields and limits without their defaults, so that a field left out still
 * takes the source division's value (the service fills it), as before #1208. The age check sees the create defaults.
 * Keep its fields and limits in step with `createDivisionSchema`.
 */
export const splitNewDivisionSchema = z.object({
  id: z.string().min(1),
  tournamentId: z.string().min(1).optional(),
  name: z.string().min(1),
  minAge: z.number().int().min(0).optional(),
  maxAge: z.number().int().max(120).optional(),
  sexRule: z.enum(['any', 'male', 'female']).optional(),
  groupSize: z.number().int().min(2).max(16).optional(),
  groupCount: z.number().int().min(1).max(24).optional(),
  qualifiersCount: z.number().int().min(1).optional(),
  bracketMode: z.enum(['byes', 'play_in']).optional(),
  tieDecider: z.enum(['head_to_head', 'sets_diff', 'points_diff']).optional(),
  bestOfOverrides: bestOfOverridesField.optional(),
}).refine((data) => (data.minAge ?? 0) <= (data.maxAge ?? 120), {
  message: 'minAge must be less than or equal to maxAge',
  path: ['minAge'],
});

export const splitDivisionSchema = z.object({
  sourceDivisionId: z.string().min(1),
  newDivision: splitNewDivisionSchema,
  playerIds: z.array(z.string().min(1)).min(1),
  /** DIV-001 item 6: a timeline quick split places players by age, not by hand, so they are not marked manual. */
  byAge: z.boolean().optional(),
});

export const movePlayersSchema = z.object({
  playerIds: z.array(z.string().uuid()).min(1).optional(),
  playerId: z.string().uuid().optional(),
  targetDivisionId: z.string().min(1),
  /** Needed when the target division's groups are locked. */
  targetGroupId: z.string().min(1).optional(),
}).refine((data) => data.playerIds || data.playerId, {
  message: 'Either playerIds or playerId must be provided',
});

export const swapPlayersSchema = z.object({
  player1Id: z.string().uuid(),
  player2Id: z.string().uuid(),
});

export const movePlayerSchema = z.object({
  playerId: z.string().uuid(),
  targetGroupId: z.string().min(1),
});

export const placePlayerSchema = z
  .object({
    playerId: z.string().uuid(),
    groupId: z.string().min(1).optional(),
    groupNumber: z.number().int().min(1).max(26).optional(),
  })
  .refine((d) => (d.groupId === undefined) !== (d.groupNumber === undefined), { path: ['groupId'] });

export const pinPlayerSchema = z.object({
  playerId: z.string().uuid(),
  pinned: z.boolean(),
});

export const pinGroupSchema = z.object({
  groupId: z.string().min(1),
  pinned: z.boolean(),
});

export type PlacePlayerInput = z.infer<typeof placePlayerSchema>;
export type PinPlayerInput = z.infer<typeof pinPlayerSchema>;
export type PinGroupInput = z.infer<typeof pinGroupSchema>;

export const lockGroupsSchema = z.object({});

/** A query text: a NUL character is invalid input (Postgres refuses it); empty or missing keeps its meaning. */
const queryText = z.string().refine((v) => !v.includes('\u0000'));

/** `GET /divisions` on the old mount: an optional `tournamentId`; empty means the current tournament (#1208). */
export const listDivisionsQuerySchema = z.object({
  tournamentId: queryText.optional(),
});

/** `GET /divisions/suggestion`: `tournamentId` as in the list; `includeAssigned` counts only as the text `true`. */
export const divisionSuggestionQuerySchema = z.object({
  tournamentId: queryText.optional(),
  includeAssigned: z.string().optional(),
});

/** The division id in the path of a division read (DIV-007 groups board). */
export const divisionIdParamSchema = z.object({ id: z.string().min(1) });

export const acceptSplitAssignmentSchema = z.object({
  playerId: z.string().uuid(),
  divisionId: z.string().min(1).nullable(),
  manual: z.boolean().optional(),
});

export const acceptSplitSchema = z.object({
  tournamentId: z.string().min(1).optional(),
  assignments: z.array(acceptSplitAssignmentSchema).optional(),
  includeAssigned: z.boolean().optional().default(false),
});

type DivisionStageValue = 'pool' | 'started' | 'group_stage' | 'playoffs' | 'completed';
// The stage is not part of the HTTP schemas (it moves only through the stage and lock endpoints);
// the service still accepts it for internal callers and tests.
export type CreateDivisionInput = z.infer<typeof createDivisionSchema> & { stage?: DivisionStageValue };
export type UpdateDivisionInput = z.infer<typeof updateDivisionSchema> & { stage?: DivisionStageValue };
export type MergeDivisionsInput = z.infer<typeof mergeDivisionsSchema>;
export type SplitDivisionInput = z.infer<typeof splitDivisionSchema>;
export type MovePlayersInput = z.infer<typeof movePlayersSchema>;
export type SwapPlayersInput = z.infer<typeof swapPlayersSchema>;
export type MovePlayerInput = z.infer<typeof movePlayerSchema>;
export type LockGroupsInput = z.infer<typeof lockGroupsSchema>;
export type AcceptSplitAssignmentInput = z.infer<typeof acceptSplitAssignmentSchema>;
export type AcceptSplitInput = z.infer<typeof acceptSplitSchema>;

/** DIV-012 item 3 (#1317): "Vytvoriť ďalšiu fázu" takes no input beyond the tournament (the old fixed mount's query). */
export const nextPhaseSchema = z.object({
  tournamentId: z.string().min(1).optional(),
});
export type NextPhaseInput = z.infer<typeof nextPhaseSchema>;
