import type { Context } from 'hono';
import { z } from 'zod';
import type { BlobStore, StoredBlob } from '../../lib/blob-store.js';
import type { Db } from '../../lib/db.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import type { Logger } from '../../lib/logger.js';
import { createPublicRouter, publicRoute } from '../public/respond.js';
import { createLogoCache } from './logo-cache.js';
import { sponsorCategoryEnum, type Sponsor } from './schema.js';
import { findSponsor, inTime, listSponsors, logoVersion } from './service.js';
import { sponsorParamSchema } from './validation.js';

/** SPN-004 item 1: exactly these fields; never the storage key, the creation time or anything about a person. */
export const publicSponsorsSchema = z.strictObject({
  sponsors: z.array(
    z.strictObject({
      id: z.string(),
      name: z.string(),
      category: z.enum(sponsorCategoryEnum.enumValues),
      publicText: z.string().nullable(),
      websiteUrl: z.string().nullable(),
      logoUrl: z.string().nullable(),
      cateringItem: z.string().nullable(),
      thankYouText: z.string().nullable(),
    }),
  ),
});
export type PublicSponsors = z.infer<typeof publicSponsorsSchema>;

const MINUTE = 'public, max-age=60';
const YEAR = 'public, max-age=31536000, immutable';

const tournamentId = (c: Context) => c.req.param('tournamentId') ?? '';

/** SPN-005 item 3: the logo's address on this server; it changes with the image, so it can be cached for a year. */
function logoUrl(sponsor: Sponsor): string | null {
  if (!sponsor.logoKey) return null;
  return `/api/public/t/${sponsor.tournamentId}/sponsors/${sponsor.id}/logo?v=${logoVersion(sponsor.logoKey)}`;
}

/** SPN-004 item 2: by category in the enum's order (SPN-001 item 2), then in the organiser's order. */
async function publicSponsors(db: Db, tournament: string): Promise<PublicSponsors> {
  const rows = await listSponsors(db, tournament);
  return {
    sponsors: sponsorCategoryEnum.enumValues
      .flatMap((category) => rows.filter((row) => row.category === category))
      .map((row) => ({
        id: row.id,
        name: row.name,
        category: row.category,
        publicText: row.publicText,
        websiteUrl: row.websiteUrl,
        logoUrl: logoUrl(row),
        cateringItem: row.cateringItem,
        thankYouText: row.thankYouText,
      })),
  };
}

/**
 * `/api/public/t/:tournamentId/sponsors` (SPN-004, SPN-005), mounted behind the check that the tournament exists: no
 * login, public fields only. A good answer may be cached; every error is `no-store` (the public router's default).
 */
export function createPublicSponsorRoutes(db: Db, deps: { store: BlobStore | null; logger?: Logger }) {
  const readLogo = createLogoCache();

  return createPublicRouter()
    .get(
      '/',
      async (c, next) => {
        await next();
        if (c.res.status === 200) c.header('Cache-Control', MINUTE);
      },
      publicRoute(publicSponsorsSchema, (c) => publicSponsors(db, tournamentId(c)), deps.logger),
    )
    .get('/:sponsorId/logo', async (c) => {
      const params = sponsorParamSchema.safeParse(c.req.param());
      const sponsor = params.success ? await findSponsor(db, tournamentId(c), params.data.sponsorId) : null;
      const key = sponsor?.logoKey;
      if (!key) return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
      let logo: StoredBlob | null = null;
      try {
        const { store } = deps;
        if (store) logo = await readLogo(key, () => inTime((signal) => store.get(key, { signal })));
      } catch {
        // Answered below: the storage failed or did not answer in time.
      }
      if (!logo) return errorResponse(c, 503, ERROR_CODES.SPONSOR_LOGO_UNAVAILABLE);
      return c.body(new Uint8Array(logo.body), 200, {
        'Content-Type': sponsor.logoContentType ?? logo.contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': c.req.query('v') === logoVersion(key) ? YEAR : MINUTE,
      });
    });
}
