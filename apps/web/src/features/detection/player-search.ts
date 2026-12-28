/** `?player=<id>` of "Detekcie": the player the players list opened (DET-007 items 1 and 7). */
export function playerSearch(search: Record<string, unknown>): { player?: string } {
  return typeof search.player === 'string' ? { player: search.player } : {};
}
