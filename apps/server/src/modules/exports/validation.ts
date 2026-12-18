import { z } from 'zod';

/** `:divisionId` of the division exports; the same limits as the playoffs routes. */
export const divisionExportParamSchema = z.object({ divisionId: z.string().min(1).max(100) });
