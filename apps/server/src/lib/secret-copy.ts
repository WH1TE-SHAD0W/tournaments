import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { getPinEncryptionKey } from './env.js';

/** Marks a stored copy; a value without it is not a copy this module wrote. */
const COPY_PREFIX = 'pc1.';

/**
 * What a copy is for. Each purpose gets its own key derived from the one `.env` key (HKDF with its own label), so a
 * copy of one secret cannot be read as a copy of another (PLT-013): the referee PIN (ADM-004) and the buffet PIN
 * (BUF-001 item 2), and the token of a player's personal link (REG-007 item 13).
 */
export type SecretCopyPurpose = 'referee-pin' | 'buffet-pin' | 'personal-link';

function keyFor(purpose: SecretCopyPurpose): Buffer {
  return Buffer.from(hkdfSync('sha256', getPinEncryptionKey(), Buffer.alloc(0), `tournaments/secret-copy/${purpose}-v1`, 32));
}

/**
 * An encrypted copy of a short secret (ADM-004 item 4, PRV-005 item 1): AES-256-GCM with a fresh random 12-byte nonce.
 * `scope` is the additional authenticated data, so a copy moved elsewhere does not open: the tournament id for a PIN,
 * the token's hash for a personal link (so a copy beside another hash, left by an older version of the app, is unreadable). The plaintext is never logged or returned from here.
 */
export function encryptSecretCopy(purpose: SecretCopyPurpose, scope: string, plaintext: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(purpose), nonce);
  cipher.setAAD(Buffer.from(`${purpose}:${scope}`, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return COPY_PREFIX + Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64url');
}

/**
 * The plaintext of a copy, or null when it cannot be read: no copy, another key in `.env`, another scope, or
 * damaged data (PLT-013 item 3). Never throws, so an unreadable copy is never a server error that leaks the data.
 */
export function decryptSecretCopy(purpose: SecretCopyPurpose, scope: string, stored: string | null | undefined): string | null {
  if (!stored || !stored.startsWith(COPY_PREFIX)) return null;
  try {
    const raw = Buffer.from(stored.slice(COPY_PREFIX.length), 'base64url');
    if (raw.length < 12 + 16 + 1) return null;
    const decipher = createDecipheriv('aes-256-gcm', keyFor(purpose), raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(`${purpose}:${scope}`, 'utf8'));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
