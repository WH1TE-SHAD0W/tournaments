/** `?division=<id>` on the groups and bracket sections (#1118): an id the screens look up; anything else is dropped. */
export function divisionSearch(search: Record<string, unknown>): { division?: string } {
  const value = search.division;
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? { division: value } : {};
}
