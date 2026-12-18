/** The public form's path (REG-001 item 1, #1030): the QR code and the short address point at `/t/<tournament>/register?t=<key>`. */
export function registerPath(tournamentId: string): string {
  return `/t/${encodeURIComponent(tournamentId)}/register`;
}

/** The address a player opens: this site's own origin, the tournament's form path and the window key. */
export function registrationAddress(origin: string, tournamentId: string, key: string): string {
  return `${origin}${registerPath(tournamentId)}?t=${encodeURIComponent(key)}`;
}
