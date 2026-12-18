import type { LiveSocket, VisibilitySource } from './client';
import type { LiveEvent } from './protocol';

/** A socket that records what is sent and lets a test play the server. Test helper, not shipped code. */
export class FakeSocket implements LiveSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  onopen: LiveSocket['onopen'] = null;
  onclose: LiveSocket['onclose'] = null;
  onmessage: LiveSocket['onmessage'] = null;
  onerror: LiveSocket['onerror'] = null;
  sent: Array<{ action: string; table: string }> = [];
  closedByClient: number | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close(code?: number) {
    this.closedByClient = code ?? 1005;
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(message: unknown) {
    this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) });
  }
  ack(table: string) {
    this.receive({ type: 'subscribed', table });
  }
  event(event: LiveEvent) {
    this.receive({ type: 'event', event });
  }
  serverClose(code: number) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  subscribes(): string[] {
    return this.sent.filter((m) => m.action === 'subscribe').map((m) => m.table);
  }
  unsubscribes(): string[] {
    return this.sent.filter((m) => m.action === 'unsubscribe').map((m) => m.table);
  }
}

export function fakeVisibility(): VisibilitySource & { set(visible: boolean): void } {
  let visible = true;
  const listeners = new Set<() => void>();
  return {
    isVisible: () => visible,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    set(v) {
      visible = v;
      for (const l of [...listeners]) l();
    },
  };
}

export const score = (table: string, seq: number, over: Partial<Extract<LiveEvent, { kind: 'score' }>> = {}): LiveEvent => ({
  kind: 'score',
  tournament: 'trn1',
  table,
  seq,
  match: 'match-1',
  sets: [1, 0],
  points: [seq, 3],
  server: 'A',
  setIndex: 1,
  timeoutEndsAt: null,
  ...over,
});

export const refresh = (
  table: string,
  seq: number,
  what: Extract<LiveEvent, { kind: 'refresh' }>['what'],
): LiveEvent => ({ kind: 'refresh', tournament: 'trn1', table, seq, what });
