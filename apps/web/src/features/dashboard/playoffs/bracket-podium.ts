import type { PublicBracketDivision, PublicBracketMatch } from './bracket-api';

/**
 * The podium under the final (#1053 item 4), from the public bracket alone. Pure, no text and no DOM.
 *
 * 1st and 2nd place fill in once the final is final (completed, walkover, retired): its winner and the other finalist.
 * 3rd place fills in once the third-place match is final: its winner. Until then a place is `null` and the screen shows
 * a placeholder. Without a third-place match, 3rd place goes as the final placings give it (BRK-006): to the loser of the
 * one match that feeds the final (three qualifiers); a bracket that is only a final has no 3rd place row.
 */
export interface PodiumPlace {
  place: 1 | 2 | 3;
  player: { id: string; name: string } | null;
}

const FINAL = new Set(['completed', 'walkover', 'retired']);

const decided = (match: PublicBracketMatch | null | undefined) =>
  match && FINAL.has(match.status) && match.winnerId !== null && match.playerA !== null && match.playerB !== null ? match : null;

const name = (player: PublicBracketMatch['playerA']) => (player ? { id: player.id, name: player.name } : null);

export function podium(division: Pick<PublicBracketDivision, 'rounds' | 'thirdPlace'>): PodiumPlace[] {
  const drawn = division.rounds.filter((r) => r.matches.length > 0);
  const last = drawn.length > 0 ? drawn.reduce((a, b) => (b.round > a.round ? b : a)) : null;
  const final = decided(last && last.matches.length === 1 ? last.matches[0] : null);
  const winnerIsA = final ? final.playerA!.id === final.winnerId : false;
  const places: PodiumPlace[] = [
    { place: 1, player: final ? name(winnerIsA ? final.playerA : final.playerB) : null },
    { place: 2, player: final ? name(winnerIsA ? final.playerB : final.playerA) : null },
  ];
  if (division.thirdPlace) {
    const third = decided(division.thirdPlace);
    const thirdIsA = third ? third.playerA!.id === third.winnerId : false;
    places.push({ place: 3, player: third ? name(thirdIsA ? third.playerA : third.playerB) : null });
    return places;
  }
  const finalId = last && last.matches.length === 1 ? last.matches[0]!.id : null;
  const feeders = drawn.flatMap((r) => r.matches).filter((m) => finalId !== null && m.nextMatchId === finalId);
  if (feeders.length === 1) {
    const semi = decided(feeders[0]);
    const loserIsA = semi ? semi.playerA!.id !== semi.winnerId : false;
    places.push({ place: 3, player: semi ? name(loserIsA ? semi.playerA : semi.playerB) : null });
  }
  return places;
}
