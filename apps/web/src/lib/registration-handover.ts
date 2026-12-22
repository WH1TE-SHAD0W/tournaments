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

// The name the public pages show for the player just registered (REG-008 items 1 and 5), as the server answered it, and
// whether it is a nickname. In memory only, like the status: after a reload the page says nothing about it.
export interface PublicNameChoice {
  name: string;
  isNickname: boolean;
}

let handedOverPublicName: PublicNameChoice | null = null;

export function handOverPublicName(name: unknown, isNickname: boolean): void {
  handedOverPublicName = typeof name === 'string' && name !== '' ? { name, isNickname } : null;
}

export function getHandedOverPublicName(): PublicNameChoice | null {
  return handedOverPublicName;
}
