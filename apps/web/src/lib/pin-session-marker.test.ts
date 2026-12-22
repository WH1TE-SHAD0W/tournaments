// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { clearPinSession, markPinSession, pinSessionRole } from './pin-session-marker';

afterEach(() => localStorage.clear());

describe('DSH-012 item 8: the PIN-session note in this browser (#1226)', () => {
  it('DSH-012 AC8: a sign-in leaves a note for its own tournament only, holding the role and nothing else', () => {
    expect(pinSessionRole('t1')).toBeNull();
    markPinSession('t1', 'referee');
    expect(pinSessionRole('t1')).toBe('referee');
    expect(pinSessionRole('t2')).toBeNull();
    expect(localStorage.getItem('rally_pin_session:t1')).toBe('referee');
    // The other PIN role replaces it (BUF-011): one note per tournament.
    markPinSession('t1', 'buffet');
    expect(localStorage.getItem('rally_pin_session:t1')).toBe('buffet');
    expect(localStorage.length).toBe(1);
  });

  it('DSH-012 AC8: a sign-out removes the note; anything else stored there is not a session', () => {
    markPinSession('t1', 'buffet');
    clearPinSession('t1', 'referee');
    expect(pinSessionRole('t1')).toBe('buffet');
    clearPinSession('t1', 'buffet');
    expect(pinSessionRole('t1')).toBeNull();
    localStorage.setItem('rally_pin_session:t1', 'something-else');
    expect(pinSessionRole('t1')).toBeNull();
  });

  it('DSH-015 AC6: a PIN sign-in removes the notes of every other tournament and touches nothing else', () => {
    localStorage.setItem('rally_pin_session:t2', 'buffet');
    localStorage.setItem('rally_pin_session:t3', 'referee');
    localStorage.setItem('tournaments:device_id', 'device-1');
    markPinSession('t1', 'referee');
    expect(Object.keys({ ...localStorage }).sort()).toEqual(['rally_pin_session:t1', 'tournaments:device_id']);
  });
});
