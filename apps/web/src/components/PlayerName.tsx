import './player-name.css';
import { NICKNAME_SEPARATOR, type NamedPlayer } from '@/lib/player-name';

/**
 * REG-008 item 6: a player's name on a signed-in screen (referee, buffet, console): the real name, then the nickname in
 * smaller, muted text ("Jakub Kováč · *Kubo*"), only for a player who has one. Never used on a public page: a public
 * answer carries the public name only. `bdi` keeps a typed name from changing the direction of the text around it.
 */
export function PlayerName({ player }: { player: NamedPlayer }) {
  if (!player.nickname) return <>{player.name}</>;
  return (
    <bdi className="player-name">
      {player.name}{' '}
      <small className="player-nickname">
        {/* A no-break space: the separator never stays alone at the end of a line. */}
        {`${NICKNAME_SEPARATOR}\u00a0`}
        <em>{player.nickname}</em>
      </small>
    </bdi>
  );
}
