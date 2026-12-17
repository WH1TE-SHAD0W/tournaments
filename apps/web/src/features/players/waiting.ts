import type { AdminPlayer } from './players-api';

/** The statuses that wait for the admin's decision: approval mode (`pending`) and the waitlist (`waitlist`). */
export const isWaiting = (player: AdminPlayer) => player.status === 'pending' || player.status === 'waitlist';

/**
 * The waiting players, oldest registration first (REG-005 AC2). The list gives the registration time (`createdAt`); the
 * server keeps no waitlist position of its own, so this is the order the admin reads as fair. A player without a time
 * goes last; ties keep the order of the list.
 */
export function waitingOldestFirst(players: readonly AdminPlayer[]): AdminPlayer[] {
  const at = (player: AdminPlayer) => (player.createdAt ? Date.parse(player.createdAt) : Number.NaN);
  return players
    .filter(isWaiting)
    .map((player, index) => ({ player, index, time: at(player) }))
    .sort((a, b) => {
      const aNone = Number.isNaN(a.time);
      const bNone = Number.isNaN(b.time);
      if (aNone !== bNone) return aNone ? 1 : -1;
      if (!aNone && a.time !== b.time) return a.time - b.time;
      return a.index - b.index;
    })
    .map((entry) => entry.player);
}
