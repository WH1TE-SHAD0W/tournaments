import { z } from 'zod';
import { publicTableSnapshotSchema } from '../live/service.js';

/**
 * The single list of public response shapes (PLT-002 AC2, PRV-001 AC2). Every object is
 * `strictObject` and every response is built field by field from these schemas, never by
 * spreading a database row, so a column added later cannot leak. New public endpoints add
 * their schema here and are covered by `expectPublicResponse` in `__tests__/public-fields.ts`.
 */
export const divisionStageSchema = z.enum(['pool', 'started', 'group_stage', 'playoffs', 'completed']);

export const publicDivisionSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  stage: divisionStageSchema,
});

export const publicTournamentSchema = z.strictObject({
  name: z.string(),
  date: z.string(),
  venue: z.string(),
  divisions: z.array(publicDivisionSchema),
  /** SCO-009 item 6, ADM-002 item 1: whether the TV card shows the used-timeout icon (on unless the admin turned it off). */
  tvTimeoutIcon: z.boolean(),
  /** REG-001 item 6: whether the registration window is open (DSH-012 items 6-8, DSH-006 item 3); never a key or hash. */
  registrationOpen: z.boolean(),
  /** DET-009 item 1, PRV-002 item 2: whether names are looked up in the SSTZ register (the tournament's switch); no result. */
  registerCheck: z.boolean(),
  /** DSH-017 item 1: whether any division is completed, so the site has a Winners tab. */
  anyCompleted: z.boolean(),
  /** SPN-011 item 5: the organiser's bank details while support is on, otherwise null (public by the organiser's choice). */
  support: z.strictObject({ iban: z.string(), recipient: z.string(), text: z.string() }).nullable(),
});

export type PublicTournament = z.infer<typeof publicTournamentSchema>;

const matchStatusSchema = z.enum(['scheduled', 'called', 'in_play', 'completed', 'walkover', 'retired', 'cancelled']);

/** A player as the public sees one: id (not a credential) and public name (REG-008). Never age, sex or contact. */
export const publicPlayerRefSchema = z.strictObject({ id: z.string(), name: z.string() });

export const publicSetSchema = z.strictObject({ pointsA: z.number().int(), pointsB: z.number().int() });

/** A match without its division, used inside a group (DSH-004). */
export const publicFixtureSchema = z.strictObject({
  id: z.string(),
  stage: z.enum(['group', 'playoff', 'decider']),
  round: z.number().int(),
  status: matchStatusSchema,
  called: z.boolean(),
  playerA: publicPlayerRefSchema.nullable(),
  playerB: publicPlayerRefSchema.nullable(),
  sets: z.array(publicSetSchema),
  setsWonA: z.number().int().nullable(),
  setsWonB: z.number().int().nullable(),
  winnerId: z.string().nullable(),
  tableLabel: z.string().nullable(),
});

/** A match in the public matches list (DSH-003). */
export const publicMatchSchema = publicFixtureSchema.extend({
  divisionId: z.string(),
  divisionName: z.string(),
  groupName: z.string().nullable(),
});

export const publicMatchesSchema = z.strictObject({
  matches: z.array(publicMatchSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export const publicStandingRowSchema = z.strictObject({
  position: z.number().int(),
  tied: z.boolean(),
  playerId: z.string(),
  name: z.string(),
  played: z.number().int(),
  won: z.number().int(),
  lost: z.number().int(),
  points: z.number().int(),
  setsFor: z.number().int(),
  setsAgainst: z.number().int(),
  pointsFor: z.number().int(),
  pointsAgainst: z.number().int(),
  /** DSH-004 item 3 (ADM-018): "mimo postupu", ranked here but never a qualifier. The club flag itself is never public (PRV-001 item 5). */
  ineligible: z.boolean(),
});

/**
 * DSH-004 item 6 (RUL-008 item 6): a small table that decided a tie in the group. Figures from the matches among its
 * players only; the names, places and order are those of the group's `standings` rows, so no name is repeated here.
 */
export const publicSmallTableSchema = z.strictObject({
  rows: z.array(z.strictObject({
    playerId: z.string(),
    played: z.number().int(),
    won: z.number().int(),
    lost: z.number().int(),
    setsFor: z.number().int(),
    setsAgainst: z.number().int(),
    pointsFor: z.number().int(),
    pointsAgainst: z.number().int(),
  })),
  /** What separated the players, in order, each with the players it was applied to. */
  steps: z.array(z.strictObject({ by: z.enum(['wins', 'sets', 'points']), playerIds: z.array(z.string()) })),
  /**
   * Only for a table that separated nobody, what comes after it: the group's other results (`group_matches`), then for
   * players still level the organiser (`organiser`, or `organiser_decided` once settled), the
   * matches of those who can go through (`eligible`), or a shared place (`shared`).
   */
  after: z.array(z.enum(['group_matches', 'organiser', 'organiser_decided', 'eligible', 'shared'])),
});

export const publicGroupSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  standings: z.array(publicStandingRowSchema),
  smallTables: z.array(publicSmallTableSchema),
  fixtures: z.array(publicFixtureSchema),
});

export const publicStandingsSchema = z.strictObject({
  divisions: z.array(z.strictObject({
    id: z.string(),
    name: z.string(),
    stage: divisionStageSchema,
    /**
     * DSH-007 item 4 (#1318): the division's place, from 0, in the order of the divisions screen (DIV-001 item 9: lower
     * age, then any sex before men before women, then name), so the TV can page the standings in that order. A rank
     * only: no age range or sex rule is returned.
     */
    order: z.number().int(),
    /**
     * DSH-004 AC2, BRK-002 item 2: the division's qualifier rule and who goes through (`qualified`) or waits on a
     * tie for the last spot (`tied`), as player ids of its groups' standings. Public facts only: no seeds, draws or deciders.
     */
    qualifiers: z.strictObject({
      mode: z.enum(['per_group', 'total']),
      count: z.number().int(),
      /** BRK-002 item 4: one group with a bracket sends every eligible player on, so there is no cut line. */
      everyone: z.boolean(),
      status: z.enum(['none', 'provisional', 'tie', 'final']),
      qualified: z.array(z.string()),
      tied: z.array(z.string()),
    }),
    groups: z.array(publicGroupSchema),
    /** DSH-017 items 2 and 5: places 1 to 3 of a completed division (BRK-006); empty before it is completed. */
    placings: z.array(z.strictObject({ place: z.number().int().min(1).max(3), playerId: z.string(), name: z.string() })),
  })),
});

/**
 * A bracket match (DSH-005, PLT-002 item 1): the public fixture plus its links, where the winner goes (match and
 * slot) and, from a semi-final, where the loser goes. Ids and slots only; no age, sex, contact data or token.
 */
export const publicBracketMatchSchema = publicFixtureSchema.extend({
  nextMatchId: z.string().nullable(),
  nextSlot: z.enum(['A', 'B']).nullable(),
  loserNextMatchId: z.string().nullable(),
  loserNextSlot: z.enum(['A', 'B']).nullable(),
});

/** `GET /api/public/bracket` (DSH-005, PLT-002 item 1): each division's rounds in order and its third-place match. */
export const publicBracketSchema = z.strictObject({
  divisions: z.array(z.strictObject({
    id: z.string(),
    name: z.string(),
    stage: divisionStageSchema,
    rounds: z.array(z.strictObject({ round: z.number().int(), matches: z.array(publicBracketMatchSchema) })),
    thirdPlace: publicBracketMatchSchema.nullable(),
  })),
});

export type PublicBracketMatch = z.infer<typeof publicBracketMatchSchema>;
export type PublicBracket = z.infer<typeof publicBracketSchema>;

export type PublicFixture = z.infer<typeof publicFixtureSchema>;
export type PublicMatches = z.infer<typeof publicMatchesSchema>;
export type PublicStandings = z.infer<typeof publicStandingsSchema>;

/**
 * `GET /api/player?token=` (REG-003 items 3-4, DSH-006, TAB-005): the page a registered player opens with
 * their personal link. `withdrawn` is the only status shown (PRV-001 AC2). `position`/`tied` are the
 * player's own place in the group. Opponents and standings rows are names and results only.
 */
export const playerMatchSchema = z.strictObject({
  id: z.string(),
  stage: z.enum(['group', 'playoff', 'decider']),
  round: z.number().int(),
  status: matchStatusSchema,
  called: z.boolean(),
  opponent: publicPlayerRefSchema.nullable(),
  tableLabel: z.string().nullable(),
  /** The table's id; null until the match has a table (TAB-005). The client follows that table's live feed. */
  tableId: z.string().nullable(),
  /** Points per set, from the player's side. */
  sets: z.array(z.strictObject({ mine: z.number().int(), theirs: z.number().int() })),
  setsWon: z.number().int().nullable(),
  setsLost: z.number().int().nullable(),
  winner: z.enum(['me', 'opponent']).nullable(),
});

export const publicPlayerPageSchema = z.strictObject({
  player: z.strictObject({ id: z.string(), name: z.string(), withdrawn: z.boolean() }),
  /**
   * ADM-019 item 5 (DSH-006 item 4, PRV-001 item 5): the player plays outside qualification (they are a club
   * player, ADM-018). The page carries only this derived flag, never the mark itself: the card's note
   * ("Hráš mimo postupu") is written from it.
   */
  ineligible: z.boolean(),
  division: publicDivisionSchema.nullable(),
  group: z.strictObject({
    id: z.string(),
    name: z.string(),
    position: z.number().int().nullable(),
    tied: z.boolean().nullable(),
    standings: z.array(publicStandingRowSchema),
  }).nullable(),
  matches: z.array(playerMatchSchema),
  nextMatch: playerMatchSchema.nullable(),
  called: z.strictObject({
    matchId: z.string(),
    tableLabel: z.string().nullable(),
    opponent: publicPlayerRefSchema.nullable(),
  }).nullable(),
  /** SPN-009 (PRV-001 item 6): when the token's holder last received food (BUF-003), or null; on no other public answer. */
  latestServingAt: z.string().nullable(),
});

export type PublicPlayerPage = z.infer<typeof publicPlayerPageSchema>;
export type PlayerMatch = z.infer<typeof playerMatchSchema>;

/** `GET /api/public/tables` (DSH-002): every table in the shape of `GET /api/public/tables/:id`. */
export const publicTablesSchema = z.strictObject({ tables: z.array(publicTableSnapshotSchema) });
export type PublicTables = z.infer<typeof publicTablesSchema>;

/** `GET /api/public/t/<id>/progress` (DSH-016 item 2): counts and one yes/no; no name, id or time (PRV-001 item 7). */
export const publicProgressSchema = z.strictObject({
  presentPlayers: z.number().int().nonnegative(),
  playingPlayers: z.number().int().nonnegative(),
  playedMatches: z.number().int().nonnegative(),
  totalMatches: z.number().int().nonnegative(),
  playoffsPending: z.boolean(),
});

export type PublicProgress = z.infer<typeof publicProgressSchema>;
