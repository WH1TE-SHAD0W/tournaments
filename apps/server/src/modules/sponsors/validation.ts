import { z } from 'zod';
import { sponsorCategoryEnum } from './schema.js';

/** SPN-002 items 2, 3 and 5: the limits, in characters. */
export const SPONSOR_LIMITS = { name: 80, publicText: 120, websiteUrl: 500, cateringItem: 60, thankYouText: 160 } as const;
/** SPN-002 item 6: at most this many sponsors per tournament. */
export const MAX_SPONSORS = 24;

/** Runs of white space (line breaks too) become one space; what a text column or a page cannot hold is refused. */
const text = (max: number) =>
  z
    .string()
    .transform((value) => value.replace(/\s+/g, ' ').trim())
    .refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value))
    .refine((value) => [...value].length <= max);

/** An optional text: missing, null and empty are all stored as null. */
const optionalText = (max: number) =>
  text(max)
    .nullish()
    .transform((value) => value || null);

/** An `https://` address without a user name or password. The text is kept as typed: `URL` only checks it. */
function isHttpsAddress(value: string): boolean {
  if (!/^https:\/\/[^\s/\\]/i.test(value) || /\s/.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && url.username === '' && url.password === '';
}

/**
 * SPN-002: the fields of a sponsor, for creating and for replacing one. The item and the thank-you text belong to a
 * catering sponsor only; for any other category they become null (item 5).
 */
export const sponsorBodySchema = z
  .object({
    name: text(SPONSOR_LIMITS.name).refine((value) => value !== ''),
    category: z.enum(sponsorCategoryEnum.enumValues),
    publicText: optionalText(SPONSOR_LIMITS.publicText),
    websiteUrl: optionalText(SPONSOR_LIMITS.websiteUrl).refine((value) => value === null || isHttpsAddress(value)),
    cateringItem: optionalText(SPONSOR_LIMITS.cateringItem),
    thankYouText: optionalText(SPONSOR_LIMITS.thankYouText),
  })
  .refine((sponsor) => sponsor.category !== 'catering' || sponsor.cateringItem !== null, { path: ['cateringItem'] })
  .transform((sponsor) => (sponsor.category === 'catering' ? sponsor : { ...sponsor, cateringItem: null, thankYouText: null }));

export type SponsorInput = z.output<typeof sponsorBodySchema>;

/** SPN-002 item 7: the ids of all the tournament's sponsors in the new order. */
export const sponsorOrderSchema = z.object({ ids: z.array(z.uuid().toLowerCase()).max(MAX_SPONSORS) });

/** The sponsor in the path; anything that is not a uuid is `400`. */
export const sponsorParamSchema = z.object({ sponsorId: z.uuid() });
