/** `?pool=sstz` of the divisions screen (DIV-015 item 2); without it the screen opens on "Bežní". */
export function poolSearch(search: Record<string, unknown>): { pool?: 'sstz' } {
  return search.pool === 'sstz' ? { pool: 'sstz' } : {};
}
