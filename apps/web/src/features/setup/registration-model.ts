/** The public form's path (REG-001 item 1, #1226): one stable address per tournament, `/t/<tournament>/register`, no key. */
export function registerPath(tournamentId: string): string {
  return `/t/${encodeURIComponent(tournamentId)}/register`;
}

/** The address a player opens: this site's own origin and the tournament's form path. Nothing secret is in it. */
export function registrationAddress(origin: string, tournamentId: string): string {
  return `${origin}${registerPath(tournamentId)}`;
}
