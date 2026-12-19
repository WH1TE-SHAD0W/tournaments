import type { TFunction } from "i18next";
import { namedTimeoutErrorKey, TIMEOUT_ERROR_KEY, type TimeoutError } from "./use-timeout";

/** A timeout notice's text (SCO-009 item 1): it names the player when the notice concerns one and the phone knows who. */
export function timeoutNotice(t: TFunction<"referee">, error: TimeoutError, name: string | null): string {
  const named = namedTimeoutErrorKey(error);
  return named && name ? t(named, { name }) : t(TIMEOUT_ERROR_KEY[error]);
}
