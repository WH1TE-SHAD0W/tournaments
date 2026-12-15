export type LiveEvent =
  | {
      kind: 'score';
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
      table: string;
      seq: number;
      what: 'match' | 'queue' | 'table' | 'standings' | 'bracket' | 'stage';
    };
