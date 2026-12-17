import { z } from 'zod';

/**
 * What `live_match_states.undo_history` holds: who scored each point of the current set, and the same for every
 * confirmed set so exact undo can reopen it (RUL-003; an empty entry means the order is unknown). It is live
 * state, deleted with the live row when the match ends, never a history shown anywhere (LIV-001 item 3).
 *
 * Two stored forms are read: the list written by #340 (current set only) and the object `{ pointHistory,
 * setPointHistory }`. Anything unreadable is treated as unknown (empty), never as an error.
 */
const scorer = z.union([z.literal(1), z.literal(2)]);
const objectForm = z.object({
  pointHistory: z.array(scorer),
  setPointHistory: z.array(z.array(scorer)).default([]),
});
const listForm = z.array(scorer);

export interface UndoHistory {
  pointHistory: (1 | 2)[];
  setPointHistory: (1 | 2)[][];
}

export function parseUndoHistory(raw: unknown): UndoHistory {
  const obj = objectForm.safeParse(raw);
  if (obj.success) return obj.data;
  const list = listForm.safeParse(raw);
  if (list.success) return { pointHistory: list.data, setPointHistory: [] };
  return { pointHistory: [], setPointHistory: [] };
}

/** The per-set point history carried by a rules state (empty when none is known). */
export function setHistoryOf(state: { readonly setPointHistory?: readonly (readonly (1 | 2)[])[] }): (1 | 2)[][] {
  return (state.setPointHistory ?? []).map((set) => [...set]);
}
