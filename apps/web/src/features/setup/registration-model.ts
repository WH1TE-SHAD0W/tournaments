/** The public form's path (REG-001 item 1): the QR code and the short address point at `/register?t=<key>`. */
export const REGISTER_PATH = '/register';

/** The address a player opens: this site's own origin, the form path and the window key. */
export function registrationAddress(origin: string, key: string): string {
  return `${origin}${REGISTER_PATH}?t=${encodeURIComponent(key)}`;
}
