import type { Match, Player } from "@/lib/mock-data"

export type GroupRecord = { id: string; name: string; division: string; playerIds: string[] }
export type GroupStanding = { player: Player; matchesWon: number; setsWon: number; setsLost: number; pointsWon: number; pointsLost: number }

export function calculateGroupStandings(group: GroupRecord, players: Player[], matches: Match[]): GroupStanding[] {
  const completedMatches = matches.filter((match) => match.status === "completed" && match.division === group.division && match.group === group.name)
  return group.playerIds.map((playerId) => {
    const player = players.find((item) => item.id === playerId)
    if (!player) return null
    let matchesWon = 0
    let setsWon = 0
    let setsLost = 0
    let pointsWon = 0
    let pointsLost = 0
    for (const match of completedMatches) {
      const isA = match.playerA === playerId
      const isB = match.playerB === playerId
      if (!isA && !isB) continue
      const ownScores = isA ? match.scoreA : match.scoreB
      const opponentScores = isA ? match.scoreB : match.scoreA
      const ownSets = ownScores.filter((score, index) => score > (opponentScores[index] ?? 0)).length
      const opponentSets = opponentScores.filter((score, index) => score > (ownScores[index] ?? 0)).length
      matchesWon += Number(ownSets > opponentSets)
      setsWon += ownScores.length
      setsLost += opponentScores.length
      pointsWon += ownScores.reduce((sum, score) => sum + score, 0)
      pointsLost += opponentScores.reduce((sum, score) => sum + score, 0)
    }
    return { player, matchesWon, setsWon, setsLost, pointsWon, pointsLost }
  }).filter((standing): standing is GroupStanding => standing !== null)
    .sort((a, b) => b.matchesWon - a.matchesWon || b.setsWon - a.setsWon || b.pointsWon - a.pointsWon || (b.setsWon - b.setsLost) - (a.setsWon - a.setsLost) || (b.pointsWon - b.pointsLost) - (a.pointsWon - a.pointsLost) || a.player.id.localeCompare(b.player.id))
}

export function getQualifiedPlayers(groups: GroupRecord[], players: Player[], matches: Match[]) {
  const qualifiers: Record<string, string[]> = {}
  for (const group of groups) {
    const topTwo = calculateGroupStandings(group, players, matches).slice(0, 2).map((standing) => standing.player.id)
    qualifiers[group.division] = [...(qualifiers[group.division] ?? []), ...topTwo]
  }
  return qualifiers
}

export function generateBergerRounds(playerIds: string[]) {
  if (playerIds.length < 2) return []
  const rotation = [...playerIds]
  if (rotation.length % 2 === 1) rotation.push("")
  const rounds: Array<Array<{ playerA: string; playerB: string }>> = []
  for (let round = 0; round < rotation.length - 1; round += 1) {
    const pairings: Array<{ playerA: string; playerB: string }> = []
    for (let index = 0; index < rotation.length / 2; index += 1) {
      const playerA = rotation[index]
      const playerB = rotation[rotation.length - 1 - index]
      if (playerA && playerB) pairings.push(round % 2 === 0 ? { playerA, playerB } : { playerA: playerB, playerB: playerA })
    }
    rounds.push(pairings)
    const last = rotation.pop()!
    rotation.splice(1, 0, last)
  }
  return rounds
}

export function shuffleArray<T>(items: T[]) {
  const shuffled = [...items]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1))
    ;[shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]]
  }
  return shuffled
}
