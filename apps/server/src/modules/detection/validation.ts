import { z } from 'zod';

export const detectionPlayerParamSchema = z.object({ playerId: z.string().uuid() });
/** The two switches: of the tournament (DET-011 item 5) and of one player (item 4). */
export const detectionSwitchSchema = z.strictObject({ on: z.boolean() });
/** DET-011 item 2: true "Aktívna", false "Neaktívna", null "Podľa registra". */
export const licenceOverrideSchema = z.strictObject({ override: z.boolean().nullable() });
