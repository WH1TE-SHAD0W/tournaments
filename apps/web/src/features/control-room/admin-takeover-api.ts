import { api } from '@/lib/api';

/**
 * Takes over a match in play from the board (SCO-004 AC3, `POST /api/admin/matches/:id/takeover`). The admin has no
 * phone of their own: `deviceId` is the console's id for this takeover, which holds the lock from now on. The typed
 * client sends the request id (`X-Request-ID`) and keeps it for a repeat of the same body after no answer, so the
 * server takes the match over once. The answer is the new version; the referee name on the match is kept.
 */
interface TakeoverRoute {
  ':id': {
    takeover: {
      $post: (args: { param: { id: string }; json: { version: number; deviceId: string } }) => Promise<Response>;
    };
  };
}
/** The matches router is typed here, like the board route (board-api.ts); the call still goes through the typed client. */
const takeoverRoute = () => (api.api.admin as unknown as { matches: TakeoverRoute }).matches;

export async function takeOverMatchAsAdmin(
  matchId: string,
  version: number,
  deviceId: string,
): Promise<{ takeover: { version: number } }> {
  const res = await takeoverRoute()[':id'].takeover.$post({ param: { id: matchId }, json: { version, deviceId } });
  return (await res.json()) as { takeover: { version: number } };
}
