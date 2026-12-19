// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { clearPinSession, hasPinSession, markPinSession } from './pin-session-marker';

afterEach(() => localStorage.clear());

describe('DSH-012 item 8: the PIN-session note in this browser (#1226)', () => {
  it('DSH-012 AC8: a sign-in leaves a note for its own tournament only, holding the role and nothing else', () => {
    expect(hasPinSession('t1')).toBe(false);
    markPinSession('t1', 'referee');
    expect(hasPinSession('t1')).toBe(true);
    expect(hasPinSession('t2')).toBe(false);
    expect(localStorage.getItem('rally_pin_session:t1')).toBe('referee');
    // The other PIN role replaces it (BUF-011): one note per tournament.
    markPinSession('t1', 'buffet');
    expect(localStorage.getItem('rally_pin_session:t1')).toBe('buffet');
    expect(localStorage.length).toBe(1);
  });

  it('DSH-012 AC8: a sign-out removes the note; anything else stored there is not a session', () => {
    markPinSession('t1', 'buffet');
    clearPinSession('t1');
    expect(hasPinSession('t1')).toBe(false);
    localStorage.setItem('rally_pin_session:t1', 'something-else');
    expect(hasPinSession('t1')).toBe(false);
  });
});
