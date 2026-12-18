/** The cards given in a match, by side (SCO-016 item 1). */
export type MatchCards = { A: { yellow: boolean; red: boolean }; B: { yellow: boolean; red: boolean } };
export const NO_CARDS: MatchCards = { A: { yellow: false, red: false }, B: { yellow: false, red: false } };

/** What the referee is asked to confirm from a player's control row (SCO-009 items 1 and 5, SCO-016 items 2 to 4). */
export type ControlKind = "timeout" | "timeout-remove" | "yellow" | "yellow-remove" | "red";
