/** A player as a signed-in answer names them: the real name, and the nickname when they have one (REG-008 item 11). */
export interface NamedPlayer {
  name: string;
  nickname?: string | null;
}

/** Between the real name and the nickname (REG-008 item 6). */
export const NICKNAME_SEPARATOR = '·';

/** The same name as plain text, for places that cannot style a part of it: a select's options and list lines. */
export function playerNameText(player: NamedPlayer): string {
  return player.nickname ? `${player.name} ${NICKNAME_SEPARATOR} ${player.nickname}` : player.name;
}
