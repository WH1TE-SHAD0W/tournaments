export type Division = "Open" | "Women" | "U18" | "U11" | "U13" | "U15" | "Dospelí" | (string & {})
export type MatchStatus = "scheduled" | "in-play" | "completed"
export type PlayerSex = "Muž" | "Žena" | "Neuvádza"

export type AgeBand = {
  id: string
  name: string
  minAge: number
  maxAge: number | null
  adultPool?: boolean
}

export type Player = {
  id: string
  firstName: string
  lastName: string
  age: number
  sex: PlayerSex
  division: Division
  group: string
  seed: number
}

export type Match = {
  id: string
  table: number
  division: Division
  group: string
  round: string
  playerA: string
  playerB: string
  scoreA: number[]
  scoreB: number[]
  status: MatchStatus
  startsAt: string
}

export const defaultAgeBands: AgeBand[] = [
  { id: "u11", name: "U11", minAge: 0, maxAge: 10 },
  { id: "u13", name: "U13", minAge: 11, maxAge: 12 },
  { id: "u15", name: "U15", minAge: 13, maxAge: 14 },
  { id: "u18", name: "U18", minAge: 15, maxAge: 17 },
  { id: "adult", name: "Dospelí", minAge: 18, maxAge: null, adultPool: true },
]

export function ageDivisionFor(age: number, bands: AgeBand[] = defaultAgeBands) {
  return bands.find((band) => age >= band.minAge && (band.maxAge === null || age <= band.maxAge))?.name ?? bands[bands.length - 1]?.name ?? "Dospelí"
}

export function divisionLabel(division: string) {
  const labels: Record<string, string> = { Open: "Otvorená", Women: "Ženy", U18: "U18", Dospelí: "Dospelí" }
  return labels[division] ?? division
}

export function groupLabel(group: string) {
  return group.replace(/^Group\s+/, "Skupina ")
}

export function roundLabel(round: string) {
  return round.replace("Group stage", "Skupinová fáza").replace("Quarter-final", "Štvrťfinále").replace("Semi-final", "Semifinále").replace("Final", "Finále")
}

export function matchStatusLabel(status: MatchStatus) {
  return status === "in-play" ? "PRÁVE SA HRÁ" : status === "scheduled" ? "NASLEDUJE" : "KONEČNÝ VÝSLEDOK"
}

const playerEntries: Array<[string, string, number, PlayerSex]> = [
  ["Jakub", "Kováč", 9, "Muž"], ["Martin", "Horváth", 10, "Muž"], ["Tomáš", "Varga", 8, "Muž"], ["Lukáš", "Novotný", 9, "Muž"],
  ["Peter", "Szabó", 11, "Muž"], ["Marek", "Baláž", 12, "Muž"], ["Samuel", "Tóth", 11, "Muž"], ["Filip", "Molnár", 12, "Muž"],
  ["Adam", "Polák", 13, "Muž"], ["Michal", "Král", 14, "Muž"], ["Andrej", "Kováčik", 13, "Muž"], ["Denis", "Hudec", 14, "Muž"],
  ["Daniel", "Bartoš", 15, "Muž"], ["Patrik", "Kováč", 16, "Muž"], ["Juraj", "Blaško", 17, "Muž"], ["Oliver", "Urban", 15, "Muž"],
  ["Matej", "Polák", 16, "Muž"], ["Šimon", "Veselý", 17, "Muž"], ["Dominika", "Šimková", 15, "Žena"], ["Veronika", "Farkašová", 17, "Žena"],
  ["Michal", "Bartoš", 18, "Muž"], ["Marek", "Tóth", 20, "Muž"], ["Samuel", "Novák", 22, "Muž"], ["Filip", "Kováč", 24, "Muž"],
  ["Tobias", "Hruška", 19, "Muž"], ["Roman", "Krištof", 27, "Muž"], ["Andrea", "Balážová", 31, "Žena"], ["Daniela", "Švecová", 35, "Žena"],
  ["Martina", "Urbanová", 21, "Žena"], ["Petra", "Šimková", 29, "Žena"], ["Lucia", "Kováčová", 23, "Žena"], ["Tomáš", "Veselý", 40, "Muž"],
]

export const players: Player[] = playerEntries.map(([firstName, lastName, age, sex], index) => {
  const division = ageDivisionFor(age)
  const divisionIndex = playerEntries.slice(0, index).filter((entry) => ageDivisionFor(entry[2]) === division).length
  return {
    id: `P${String(index + 1).padStart(2, "0")}`,
    firstName,
    lastName,
    age,
    sex,
    division,
    group: `Group ${String.fromCharCode(65 + Math.floor(divisionIndex / 4))}`,
    seed: (divisionIndex % 4) + 1,
  }
})

export const publicName = (id: string) => {
  const player = players.find((item) => item.id === id)
  return player ? `${player.firstName} ${player.lastName[0]}.` : "Neurčený hráč"
}

export const tables = Array.from({ length: 6 }, (_, index) => ({ id: index + 1, name: `Stôl ${String(index + 1).padStart(2, "0")}` }))

export const matches: Match[] = [
  { id: "M-201", table: 1, division: "U11", group: "Group A", round: "Skupinová fáza · 3. kolo", playerA: "P01", playerB: "P03", scoreA: [11, 8, 7], scoreB: [8, 11, 11], status: "in-play", startsAt: "PRÁVE" },
  { id: "M-202", table: 2, division: "U18", group: "Group A", round: "Skupinová fáza · 2. kolo", playerA: "P13", playerB: "P16", scoreA: [11, 11], scoreB: [7, 8], status: "in-play", startsAt: "PRÁVE" },
  { id: "M-203", table: 3, division: "U13", group: "Group A", round: "Skupinová fáza · 3. kolo", playerA: "P05", playerB: "P07", scoreA: [], scoreB: [], status: "scheduled", startsAt: "10:24" },
  { id: "M-204", table: 4, division: "Dospelí", group: "Group A", round: "Skupinová fáza · 2. kolo", playerA: "P21", playerB: "P22", scoreA: [], scoreB: [], status: "scheduled", startsAt: "10:27" },
  { id: "M-207", table: 4, division: "Dospelí", group: "Group B", round: "Skupinová fáza · 3. kolo", playerA: "P25", playerB: "P28", scoreA: [], scoreB: [], status: "scheduled", startsAt: "11:02" },
  { id: "M-205", table: 5, division: "U18", group: "Group B", round: "Skupinová fáza · 3. kolo", playerA: "P17", playerB: "P20", scoreA: [], scoreB: [], status: "scheduled", startsAt: "10:31" },
  { id: "M-206", table: 6, division: "U15", group: "Group A", round: "Skupinová fáza · 2. kolo", playerA: "P09", playerB: "P11", scoreA: [], scoreB: [], status: "scheduled", startsAt: "10:34" },
  { id: "M-198", table: 1, division: "U11", group: "Group A", round: "Skupinová fáza · 2. kolo", playerA: "P01", playerB: "P02", scoreA: [11, 9, 11], scoreB: [7, 11, 8], status: "completed", startsAt: "09:55" },
  { id: "M-199", table: 2, division: "U18", group: "Group A", round: "Skupinová fáza · 1. kolo", playerA: "P13", playerB: "P14", scoreA: [11, 11, 9, 11], scoreB: [9, 7, 11, 8], status: "completed", startsAt: "09:48" },
  { id: "M-200", table: 3, division: "Dospelí", group: "Group A", round: "Skupinová fáza · 1. kolo", playerA: "P21", playerB: "P23", scoreA: [11, 11, 11], scoreB: [5, 8, 9], status: "completed", startsAt: "09:42" },
  { id: "M-197", table: 4, division: "U13", group: "Group A", round: "Skupinová fáza · 2. kolo", playerA: "P05", playerB: "P06", scoreA: [8, 11, 11, 11], scoreB: [11, 9, 6, 8], status: "completed", startsAt: "09:39" },
]

export const groups = Array.from(new Set(players.map((player) => player.division))).flatMap((division) => {
  const divisionPlayers = players.filter((player) => player.division === division)
  const groupCount = Math.ceil(divisionPlayers.length / 4)
  return Array.from({ length: groupCount }, (_, groupIndex) => {
    const name = `Group ${String.fromCharCode(65 + groupIndex)}`
    const members = divisionPlayers.filter((player) => player.group === name)
    const standings = members.map((player) => {
      const playedMatches = matches.filter((match) => match.status === "completed" && match.division === division && match.group === name && (match.playerA === player.id || match.playerB === player.id))
      const stats = playedMatches.reduce((result, match) => {
        const isA = match.playerA === player.id
        const won = isA ? match.scoreA.filter((score, index) => score > match.scoreB[index]).length : match.scoreB.filter((score, index) => score > match.scoreA[index]).length
        const lost = isA ? match.scoreB.filter((score, index) => score > match.scoreA[index]).length : match.scoreA.filter((score, index) => score > match.scoreB[index]).length
        const scoresFor = isA ? match.scoreA : match.scoreB
        const scoresAgainst = isA ? match.scoreB : match.scoreA
        const setPointsFor = scoresFor.reduce((sum, score) => sum + score, 0)
        const setPointsAgainst = scoresAgainst.reduce((sum, score) => sum + score, 0)
        return { matchesWon: result.matchesWon + Number(won > lost), matchesLost: result.matchesLost + Number(lost > won), setsWon: result.setsWon + scoresFor.length, setsLost: result.setsLost + scoresAgainst.length, pointsWon: result.pointsWon + setPointsFor, pointsLost: result.pointsLost + setPointsAgainst }
      }, { matchesWon: 0, matchesLost: 0, setsWon: 0, setsLost: 0, pointsWon: 0, pointsLost: 0 })
      return { player, played: playedMatches.length, wins: stats.matchesWon, losses: stats.matchesLost, points: stats.matchesWon * 2 + stats.matchesLost, ...stats }
    }).sort((a, b) => b.matchesWon - a.matchesWon || b.setsWon - a.setsWon || (b.pointsWon - b.pointsLost) - (a.pointsWon - a.pointsLost) || b.pointsWon - a.pointsWon)
    return { name, division, players: members, standings }
  })
})

export const playoffMatches = [
  { round: "Semifinále", division: "U11" as Division, playerA: "P01", playerB: "P02", scoreA: "3", scoreB: "1", status: "completed" },
  { round: "Finále", division: "U11" as Division, playerA: "P01", playerB: "P02", scoreA: "1", scoreB: "1", status: "in-play" },
  { round: "Semifinále", division: "U13" as Division, playerA: "P05", playerB: "P06", scoreA: "3", scoreB: "2", status: "completed" },
  { round: "Finále", division: "U13" as Division, playerA: "P05", playerB: "P07", scoreA: "—", scoreB: "—", status: "upcoming" },
  { round: "Semifinále", division: "U18" as Division, playerA: "P13", playerB: "P17", scoreA: "2", scoreB: "1", status: "in-play" },
  { round: "Finále", division: "U18" as Division, playerA: "P13", playerB: "P16", scoreA: "—", scoreB: "—", status: "upcoming" },
  { round: "Semifinále", division: "Dospelí" as Division, playerA: "P21", playerB: "P25", scoreA: "3", scoreB: "1", status: "completed" },
  { round: "Finále", division: "Dospelí" as Division, playerA: "P21", playerB: "P22", scoreA: "0", scoreB: "0", status: "upcoming" },
]

export const issues = [
  { id: "ISS-041", title: "Žiadosť o opravu skóre", detail: "Stôl 4 · U13, skupina A · M-197", time: "pred 2 min", type: "Skóre" },
  { id: "ISS-040", title: "Hráč sa nedostavil", detail: "Stôl 6 · U15, skupina A · M-206", time: "pred 8 min", type: "Nedostavenie" },
]

export const auditLog = Array.from({ length: 20 }, (_, index) => ({
  id: `AUD-${String(320 - index).padStart(3, "0")}`,
  action: ["Zápas priradený k stolu 02", "Výsledok potvrdený · 3–1", "Hráč presunutý do kategórie U11", "Rozpis skupín zverejnený", "Rozhodca nahlásil problém"][index % 5],
  actor: ["Administrátor turnaja", "Rozhodca · stôl 02", "Administrátor turnaja", "Systém", "Rozhodca · stôl 04"][index % 5],
  time: `pred ${index + 1} min`,
}))
