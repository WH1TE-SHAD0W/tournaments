import { z } from 'zod';

/** ADM-015 item 2, ADM-016 item 1: diplomas are A4 portrait; every box is in millimetres from the top-left corner. */
export const A4_MM = { width: 210, height: 297 } as const;

/** ADM-015 item 2: the content types a stored diploma file can have (found by its bytes, never by its name). */
export const DIPLOMA_CONTENT_TYPES = ['image/png', 'image/jpeg', 'application/pdf'] as const;
export type DiplomaContentType = (typeof DIPLOMA_CONTENT_TYPES)[number];

export const DIPLOMA_PLACES = [1, 2, 3] as const;
export type DiplomaPlaceNumber = (typeof DIPLOMA_PLACES)[number];

/** Font sizes in points the renderer accepts (ADM-016 item 2 starts at this size and only shrinks). */
export const DIPLOMA_FONT_SIZE = { min: 6, max: 144 } as const;

const mm = z.number().finite().min(0);

/** The slot box in millimetres on A4, wholly on the page, with room for a name. */
export const diplomaSlotSchema = z
  .object({ x: mm, y: mm, width: mm.positive(), height: mm.positive() })
  .strict()
  .refine((box) => box.x + box.width <= A4_MM.width && box.y + box.height <= A4_MM.height, {
    message: 'outside_page',
  });
export type DiplomaSlot = z.infer<typeof diplomaSlotSchema>;

const SHA256 = /^[0-9a-f]{64}$/;

/** One place of the template (ADM-017 item 5). */
export const diplomaTemplatePlaceSchema = z
  .object({
    storageKey: z.string().min(1).max(512),
    sha256: z.string().regex(SHA256),
    contentType: z.enum(DIPLOMA_CONTENT_TYPES),
    slot: diplomaSlotSchema,
    /** `#rrggbb`; upper case is accepted and stored in lower case. */
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .transform((value) => value.toLowerCase()),
    fontSize: z.number().finite().min(DIPLOMA_FONT_SIZE.min).max(DIPLOMA_FONT_SIZE.max),
  })
  .strict();
export type DiplomaTemplatePlace = z.infer<typeof diplomaTemplatePlaceSchema>;

/** ADM-017 item 5: the three places, saved, replaced and deleted together. */
export const diplomaTemplatePlacesSchema = z
  .object({ '1': diplomaTemplatePlaceSchema, '2': diplomaTemplatePlaceSchema, '3': diplomaTemplatePlaceSchema })
  .strict();
export type DiplomaTemplatePlaces = z.infer<typeof diplomaTemplatePlacesSchema>;

/** ADM-017 item 4: where a place's file is stored, `tournaments/<tournamentId>/diplomas/<place>-<sha256>`. */
export function diplomaStorageKey(tournamentId: string, place: DiplomaPlaceNumber, sha256: string): string {
  return `tournaments/${tournamentId}/diplomas/${place}-${sha256}`;
}
