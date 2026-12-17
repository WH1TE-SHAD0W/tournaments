// The status the server gave the player at registration (REG-005), handed from the form to the
// confirmation page in memory only. It is a statement about the moment of registration: the admin may
// change it later, and after a reload it is gone and the page says nothing about it.
export type RegistrationStatus = 'active' | 'waitlist' | 'pending';

let handedOverStatus: RegistrationStatus | null = null;

export function toRegistrationStatus(value: unknown): RegistrationStatus | null {
  return value === 'active' || value === 'waitlist' || value === 'pending' ? value : null;
}

export function handOverRegistrationStatus(value: unknown): void {
  handedOverStatus = toRegistrationStatus(value);
}

export function getHandedOverRegistrationStatus(): RegistrationStatus | null {
  return handedOverStatus;
}
