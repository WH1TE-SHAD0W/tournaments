import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { RpcError, createTypedApiClient } from '@/lib/rpc';
import { adminKey, adminRequest } from '../admin/admin-api';
import type { Sponsor, SponsorBody } from './sponsors-model';

/** Under `adminKey()`, so a sign-out drops it with the other admin answers. */
export const sponsorsKey = (tournamentId: string) => adminKey('sponsors', tournamentId);

/** A 2 MB logo over a slow phone connection may take longer than the client's usual 20 seconds. */
const UPLOAD_TIMEOUT_MS = 90_000;
const uploadApi = createTypedApiClient('', { timeoutMs: UPLOAD_TIMEOUT_MS }).client;

const route = () => api.api.admin.t[':tournamentId'].sponsors;

/**
 * One write's request. The panel owns the request id (PLT-001): the shared client would keep an unanswered id for the
 * same body, also after other changes in between, and the server would then answer the old reply and change nothing.
 * The routes read their JSON body themselves (no validator in the typed client), so it is sent as the request's body.
 */
const write = (requestId: string, body?: unknown) => ({
  init: {
    headers: { 'X-Request-ID': requestId, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  },
});

/** A broken answer is an error, never "no sponsors". */
async function sponsorsOf(res: Response): Promise<Sponsor[]> {
  const body = (await res.json()) as { sponsors?: unknown } | null;
  if (!Array.isArray(body?.sponsors)) throw new RpcError(500, 'INTERNAL_ERROR');
  return body.sponsors as Sponsor[];
}

const sponsorOf = async (res: Response) => (await res.json()) as Sponsor;

/** SPN-002 item 1: the tournament's sponsors in the organiser's order. */
export function fetchSponsors(queryClient: QueryClient, tournamentId: string): Promise<Sponsor[]> {
  return adminRequest(queryClient, async () => sponsorsOf(await route().$get({ param: { tournamentId } })));
}

export function createSponsor(queryClient: QueryClient, tournamentId: string, body: SponsorBody, requestId: string): Promise<Sponsor> {
  return adminRequest(queryClient, async () => sponsorOf(await route().$post({ param: { tournamentId } }, write(requestId, body))));
}

/** SPN-002 item 8: an edit replaces every field of the sponsor. */
export function updateSponsor(queryClient: QueryClient, tournamentId: string, sponsorId: string, body: SponsorBody, requestId: string): Promise<Sponsor> {
  return adminRequest(queryClient, async () =>
    sponsorOf(await route()[':sponsorId'].$put({ param: { tournamentId, sponsorId } }, write(requestId, body))),
  );
}

export function deleteSponsor(queryClient: QueryClient, tournamentId: string, sponsorId: string, requestId: string): Promise<void> {
  return adminRequest(queryClient, async () => {
    await route()[':sponsorId'].$delete({ param: { tournamentId, sponsorId } }, write(requestId));
  });
}

/** SPN-002 item 7: `ids` holds every sponsor of the tournament in the new order. */
export function orderSponsors(queryClient: QueryClient, tournamentId: string, ids: string[], requestId: string): Promise<Sponsor[]> {
  return adminRequest(queryClient, async () => sponsorsOf(await route().order.$put({ param: { tournamentId } }, write(requestId, { ids }))));
}

/** SPN-003: uploads or replaces the logo. */
export function uploadLogo(queryClient: QueryClient, tournamentId: string, sponsorId: string, file: File, requestId: string): Promise<Sponsor> {
  return adminRequest(queryClient, async () => {
    const form = new FormData();
    form.append('logo', file);
    return sponsorOf(
      await uploadApi.api.admin.t[':tournamentId'].sponsors[':sponsorId'].logo.$put({ param: { tournamentId, sponsorId } }, { init: { body: form, headers: { 'X-Request-ID': requestId } } }),
    );
  });
}

export function removeLogo(queryClient: QueryClient, tournamentId: string, sponsorId: string, requestId: string): Promise<Sponsor> {
  return adminRequest(queryClient, async () => sponsorOf(await route()[':sponsorId'].logo.$delete({ param: { tournamentId, sponsorId } }, write(requestId))));
}

/** SPN-005: the logo's public address, which changes with the image. */
export function logoAddress(tournamentId: string, sponsor: Sponsor): string | null {
  if (!sponsor.logo) return null;
  return `/api/public/t/${encodeURIComponent(tournamentId)}/sponsors/${sponsor.id}/logo?v=${encodeURIComponent(sponsor.logo.version)}`;
}
