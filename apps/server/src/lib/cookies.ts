import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { CookieOptions } from "hono/utils/cookie";

/**
 * Baseline cookie attributes required across the server (PLT-003 item 2).
 */
export const SECURE_COOKIE_ATTRIBUTES = {
  httpOnly: true,
  secure: true,
  sameSite: "Lax",
  path: "/",
} as const;

export type EnforcedCookieOptions = CookieOptions & {
  readonly httpOnly: true;
  readonly secure: true;
  readonly sameSite: "Lax";
  readonly path: string;
};

/**
 * Merge caller cookie options with the required security attributes.
 * Callers may customize attributes such as `maxAge`, `expires`, `domain`, or `path`,
 * but `httpOnly: true`, `secure: true`, and `sameSite: "Lax"` are always enforced.
 */
export function getCookieOptions(
  overrides: CookieOptions = {},
): EnforcedCookieOptions {
  return {
    ...overrides,
    path: overrides.path ?? SECURE_COOKIE_ATTRIBUTES.path,
    httpOnly: SECURE_COOKIE_ATTRIBUTES.httpOnly,
    secure: SECURE_COOKIE_ATTRIBUTES.secure,
    sameSite: SECURE_COOKIE_ATTRIBUTES.sameSite,
  };
}

/**
 * Set a cookie on the Hono response with `Secure`, `HttpOnly`, and `SameSite=Lax` enforced.
 */
export function setAppCookie(
  c: Context,
  name: string,
  value: string,
  options?: CookieOptions,
): void {
  setCookie(c, name, value, getCookieOptions(options));
}

/**
 * Clear a cookie on the Hono response while preserving `Secure`, `HttpOnly`, and `SameSite=Lax`.
 */
export function clearAppCookie(
  c: Context,
  name: string,
  options?: CookieOptions,
): string | undefined {
  return deleteCookie(c, name, getCookieOptions(options));
}

export { getCookie, getCookie as getAppCookie };
