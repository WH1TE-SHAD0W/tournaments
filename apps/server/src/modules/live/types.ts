export type LiveEvent =
  | {
      kind: 'score';
      /** LIV-002 item 5: the tournament the table belongs to. */
      tournament: string;
      table: string;
      seq: number;
      match: string;
      sets: [number, number];
      points: [number, number];
      server: 'A' | 'B';
      setIndex: number;
      timeoutEndsAt: string | null;
    }
  | {
      kind: 'refresh';
      /** LIV-002 item 5: the tournament the table belongs to. */
      tournament: string;
      table: string;
      seq: number;
      what: 'match' | 'queue' | 'table' | 'standings' | 'bracket' | 'stage';
    };
