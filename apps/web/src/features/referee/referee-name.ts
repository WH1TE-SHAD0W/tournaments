const NAME_KEY = 'rally_referee_name';

/** The referee's typed name, remembered on this device for the next match. Never throws when storage is blocked. */
export function getRememberedRefereeName(): string {
  try {
    return globalThis.localStorage?.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function rememberRefereeName(name: string): void {
  try {
    globalThis.localStorage?.setItem(NAME_KEY, name);
  } catch {
    // The name is only a convenience; without storage the referee types it again.
  }
}
