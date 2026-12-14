"use client"

import { useMemo, useState, useSyncExternalStore, type DragEvent, type FormEvent } from "react"
import Link from "next/link"
import { Activity, ArrowDownUp, ArrowRight, BadgeCheck, Braces, CalendarDays, Check, ChevronDown, ChevronRight, CircleAlert, ClipboardList, Download, FileSpreadsheet, Flag, GripVertical, LayoutDashboard, MapPin, Medal, MoreHorizontal, Pencil, Plus, Search, Settings2, Shuffle, Table2, Trophy, Users, X } from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { ageDivisionFor, auditLog as seedAudit, defaultAgeBands, divisionLabel, groupLabel, groups as seedGroups, issues as seedIssues, matches as seedMatches, players as seedPlayers, playoffMatches, publicName, type AgeBand, type Division, type Match, type Player } from "@/lib/mock-data"
import { calculateGroupStandings, generateBergerRounds, getQualifiedPlayers, shuffleArray } from "@/lib/tournament-logic"
import { getTournamentSnapshot, subscribeToTournamentSnapshot, updateTournamentSnapshot, type AdultSplitMode, type MatchFormat, type TournamentSnapshot } from "@/lib/tournament-store"
import { AuditView, BracketView, ControlView, DivisionsView, ExportView, GroupsView, IssuesView, PanelHeading, PlayersView, SetupCheck, StatCard } from "@/components/admin-screens"

type AdminPage = "setup" | "divisions" | "players" | "groups" | "bracket" | "control" | "issues" | "audit" | "export"
type DivisionRow = { name: string; minimumPlayers: number }
type AdminGroup = { id: string; name: string; division: string; playerIds: string[] }
type AdminIssue = { id: string; title: string; detail: string; time: string; type: string; status: "Otvorené" | "Vyriešené" }
type AuditEntry = { id: string; action: string; actor: string; time: string }
type BergerFixture = { id: string; division: string; group: string; round: number; playerA: string; playerB: string }
type PageInfo = { title: string; eyebrow: string; description: string }

const pageInfo: Record<AdminPage, PageInfo> = {
  setup: { title: "Nastavenie turnaja", eyebrow: "OVLÁDANIE PODUJATIA", description: "Uprav údaje turnaja a priprav podujatie pred prvým zápasom." },
  divisions: { title: "Vekové kategórie", eyebrow: "ŠTRUKTÚRA ŽREBU", description: "Vytváraj kategórie, vyvažuj skupiny a spravuj hráčov." },
  players: { title: "Hráči", eyebrow: "ZOZNAM HRÁČOV", description: "Vyhľadaj prihlášky a uprav kategóriu hráča." },
  groups: { title: "Náhľad skupín", eyebrow: "SKUPINOVÁ FÁZA", description: "Rozdeľ hráčov do skupín a priprav spravodlivý rozpis." },
  bracket: { title: "Náhľad pavúka", eyebrow: "PLAY-OFF", description: "Skontroluj postupujúcich a vymeň ich nasadenie v pavúku." },
  control: { title: "Živá réžia", eyebrow: "TURNAJOVÁ HALA", description: "Sleduj stoly, automaticky rozdeľ zápasy a uprav priradenia." },
  issues: { title: "Hlásenia rozhodcov", eyebrow: "ROZHODCOVSKÝ PULT", description: "Skontroluj nahlásené problémy a uzavri vyriešené prípady." },
  audit: { title: "Záznam zmien", eyebrow: "HISTÓRIA AKTIVÍT", description: "Prehľad zmien vykonaných v tomto prototype." },
  export: { title: "Export údajov", eyebrow: "MIESTNY EXPORT", description: "Stiahni CSV súbory z aktuálnych údajov turnaja." },
}

const navItems: Array<{ id: AdminPage; label: string; icon: LucideIcon }> = [
  { id: "setup", label: "Nastavenie", icon: Settings2 },
  { id: "divisions", label: "Kategórie", icon: Braces },
  { id: "players", label: "Hráči", icon: Users },
  { id: "groups", label: "Skupiny", icon: LayoutDashboard },
  { id: "bracket", label: "Pavúk", icon: Trophy },
  { id: "control", label: "Živá réžia", icon: Activity },
  { id: "issues", label: "Hlásenia", icon: Flag },
  { id: "audit", label: "Záznam zmien", icon: ClipboardList },
  { id: "export", label: "Export", icon: FileSpreadsheet },
]

const fullName = (player: Player) => `${player.firstName} ${player.lastName}`
const initials = (player: Player) => `${player.firstName[0]}${player.lastName[0]}`.toUpperCase()
const csvEscape = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`

function groupsFromPlayers(roster: Player[], size = 4): AdminGroup[] {
  return Array.from(new Set(roster.map((player) => player.division))).flatMap((division) => {
    const members = roster.filter((player) => player.division === division).sort((a, b) => a.id.localeCompare(b.id))
    return Array.from({ length: Math.ceil(members.length / size) }, (_, index) => ({
      id: `${division}-Group ${String.fromCharCode(65 + index)}-${index}`,
      name: `Group ${String.fromCharCode(65 + index)}`,
      division,
      playerIds: members.slice(index * size, (index + 1) * size).map((player) => player.id),
    }))
  })
}

function recalculatePlayers(roster: Player[], bands: AgeBand[]) {
  const agePlaced = roster.map((player) => ({ ...player, division: ageDivisionFor(player.age, bands) as Division }))
  const grouped = groupsFromPlayers(agePlaced)
  const playerGroup = new Map(grouped.flatMap((group) => group.playerIds.map((id) => [id, group.name] as const)))
  const placedPlayers = agePlaced.map((player, index) => ({ ...player, group: playerGroup.get(player.id) ?? "Group A", seed: (index % 4) + 1 }))
  return { players: placedPlayers, groups: groupsFromPlayers(placedPlayers) }
}

function createInitialSeeds() {
  const initialGroups = seedGroups.map((group, index) => ({ id: `${group.division}-${group.name}-${index}`, name: group.name, division: group.division, playerIds: group.players.map((player) => player.id) }))
  return getQualifiedPlayers(initialGroups, seedPlayers, seedMatches)
}

export function AdminConsole() {
  const sharedTournament = useSyncExternalStore(subscribeToTournamentSnapshot, getTournamentSnapshot, getTournamentSnapshot)
  const [page, setPage] = useState<AdminPage>("setup")
  const [players, setPlayers] = useState<Player[]>(() => seedPlayers.map((player) => ({ ...player })))
  const [divisions, setDivisions] = useState<DivisionRow[]>(() => sharedTournament.ageBands.map((band) => ({ name: band.name, minimumPlayers: 4 })))
  const [groupAssignments, setGroupAssignments] = useState<AdminGroup[]>(() => seedGroups.map((group, index) => ({ id: `${group.division}-${group.name}-${index}`, name: group.name, division: group.division, playerIds: group.players.map((player) => player.id) })))
  const [bracketSeeds, setBracketSeeds] = useState<Record<string, string[]>>(createInitialSeeds)
  const [seededPlayerIds, setSeededPlayerIds] = useState<string[]>(() => seedPlayers.filter((player) => player.seed === 1).map((player) => player.id))
  const [seedStrategy, setSeedStrategy] = useState<"separate" | "together">("separate")
  const [bergerSchedule, setBergerSchedule] = useState<BergerFixture[]>([])
  const [matches, setMatches] = useState<Match[]>(() => seedMatches.map((match) => ({ ...match, scoreA: [...match.scoreA], scoreB: [...match.scoreB] })))
  const [issues, setIssues] = useState<AdminIssue[]>(() => seedIssues.map((issue) => ({ ...issue, status: "Otvorené" })))
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>(() => seedAudit.map((entry) => ({ ...entry })))
  const [eventName, setEventName] = useState("Slovenský pohár")
  const [location, setLocation] = useState("Bratislava, Slovensko")
  const [eventDate, setEventDate] = useState("2026-12-20")
  const [tableCount, setTableCount] = useState(6)
  const [refereePin, setRefereePin] = useState("2468")
  const [notice, setNotice] = useState("")
  const adultBand = sharedTournament.ageBands.find((band) => band.adultPool) ?? sharedTournament.ageBands.find((band) => band.maxAge === null) ?? sharedTournament.ageBands[sharedTournament.ageBands.length - 1]
  const adultCount = players.filter((player) => player.age >= (adultBand?.minAge ?? 18)).length
  const qualifiedByDivision = useMemo(() => getQualifiedPlayers(groupAssignments, players, matches), [groupAssignments, players, matches])

  const recordAction = (action: string) => {
    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    setAuditEntries((current) => [{ id: `AUD-${Date.now()}`, action, actor: "Správca turnaja", time: `${time} · práve teraz` }, ...current])
    setNotice(`${action} · uložené iba v prototype`)
    window.setTimeout(() => setNotice(""), 2600)
  }

  const placePlayersInDivision = (playerIds: string[], targetDivision: string) => {
    const movingPlayers = players.filter((player) => playerIds.includes(player.id))
    if (!movingPlayers.length) return
    const existingTargets = groupAssignments.filter((group) => group.division === targetDivision).map((group) => ({ ...group, playerIds: group.playerIds.filter((id) => !playerIds.includes(id)) }))
    const playerGroups = new Map<string, string>()
    const targetGroups = [...existingTargets]
    for (const player of movingPlayers) {
      let target = targetGroups.find((group) => group.playerIds.length < 4)
      if (!target) {
        let letter = targetGroups.length
        let groupName = `Group ${String.fromCharCode(65 + letter)}`
        while (targetGroups.some((group) => group.name === groupName)) { letter += 1; groupName = `Group ${String.fromCharCode(65 + letter)}` }
        target = { id: `${targetDivision}-${groupName}-${Date.now()}-${targetGroups.length}`, name: groupName, division: targetDivision, playerIds: [] }
        targetGroups.push(target)
      }
      target.playerIds.push(player.id)
      playerGroups.set(player.id, target.name)
    }
    const moving = new Set(playerIds)
    const retainedGroups = groupAssignments.map((group) => ({ ...group, playerIds: group.playerIds.filter((id) => !moving.has(id)) })).filter((group) => group.division !== targetDivision && group.playerIds.length > 0)
    const nextGroups = [...retainedGroups, ...targetGroups]
    const nextPlayers = players.map((player) => playerGroups.has(player.id) ? { ...player, division: targetDivision as Division, group: playerGroups.get(player.id)! } : player)
    const nextMatches = matches.map((match) => {
      const movedPlayer = movingPlayers.find((player) => player.id === match.playerA || player.id === match.playerB)
      const groupName = movedPlayer ? playerGroups.get(movedPlayer.id) : undefined
      return groupName ? { ...match, division: targetDivision as Division, group: groupName } : match
    })
    setGroupAssignments(nextGroups)
    setPlayers(nextPlayers)
    setMatches(nextMatches)
    setBracketSeeds(getQualifiedPlayers(nextGroups, nextPlayers, nextMatches))
    return { nextGroups, nextPlayers, nextMatches }
  }

  const updatePlayerDivision = (playerIds: string[], targetDivision: string, auditLabel = "Hráči presunutí medzi kategóriami") => {
    if (!divisions.some((division) => division.name === targetDivision)) return
    placePlayersInDivision(playerIds, targetDivision)
    recordAction(`${auditLabel} → ${divisionLabel(targetDivision)}`)
  }

  const createDivision = (name: string) => {
    const cleanName = name.trim()
    if (!cleanName || divisions.some((division) => division.name.toLowerCase() === cleanName.toLowerCase())) { setNotice("Zadaj jedinečný názov kategórie."); return false }
    setDivisions((current) => [...current, { name: cleanName, minimumPlayers: 4 }])
    setGroupAssignments((current) => [...current, { id: `${cleanName}-Group A-${Date.now()}`, name: "Group A", division: cleanName, playerIds: [] }])
    setBracketSeeds((current) => ({ ...current, [cleanName]: [] }))
    recordAction(`Vytvorená kategória ${cleanName}`)
    return true
  }

  const renameDivision = (source: string, destination: string) => {
    const cleanName = destination.trim()
    if (!cleanName || divisions.some((division) => division.name !== source && division.name.toLowerCase() === cleanName.toLowerCase())) { setNotice("Zadaj jedinečný názov kategórie."); return false }
    setDivisions((current) => current.map((division) => division.name === source ? { ...division, name: cleanName } : division))
    setPlayers((current) => current.map((player) => player.division === source ? { ...player, division: cleanName as Division } : player))
    setGroupAssignments((current) => current.map((group) => group.division === source ? { ...group, division: cleanName } : group))
    setMatches((current) => current.map((match) => match.division === source ? { ...match, division: cleanName as Division } : match))
    setBracketSeeds((current) => { const next = { ...current, [cleanName]: current[source] ?? [] }; delete next[source]; return next })
    recordAction(`Premenovaná kategória ${source} na ${cleanName}`)
    return true
  }

  const splitDivision = (source: string, destination: string) => {
    const cleanName = destination.trim()
    const members = players.filter((player) => player.division === source)
    if (members.length < 2) { setNotice("Na rozdelenie sú potrební aspoň dvaja hráči."); return false }
    if (!cleanName || divisions.some((division) => division.name.toLowerCase() === cleanName.toLowerCase())) { setNotice("Zadaj jedinečný názov novej kategórie."); return false }
    const movedPlayers = members.slice(Math.ceil(members.length / 2))
    const moved = movedPlayers.map((player) => player.id)
    const movedGroups = Array.from(new Set(movedPlayers.map((player) => player.group))).map((groupName) => ({ id: `${cleanName}-${groupName}-${Date.now()}-${groupName}`, name: groupName, division: cleanName, playerIds: movedPlayers.filter((player) => player.group === groupName).map((player) => player.id) }))
    const nextGroups = [...groupAssignments.map((group) => ({ ...group, playerIds: group.playerIds.filter((id) => !moved.includes(id)) })).filter((group) => group.playerIds.length > 0), ...movedGroups]
    const nextPlayers = players.map((player) => moved.includes(player.id) ? { ...player, division: cleanName as Division } : player)
    const nextMatches = matches.map((match) => { const movedPlayer = movedPlayers.find((player) => player.id === match.playerA || player.id === match.playerB); return movedPlayer ? { ...match, division: cleanName as Division, group: movedPlayer.group } : match })
    setDivisions((current) => [...current, { name: cleanName, minimumPlayers: 4 }])
    setGroupAssignments(nextGroups)
    setPlayers(nextPlayers)
    setMatches(nextMatches)
    setBracketSeeds(getQualifiedPlayers(nextGroups, nextPlayers, nextMatches))
    recordAction(`Rozdelená kategória ${source} · ${moved.length} hráčov do ${cleanName}`)
    return true
  }

  const mergeDivisions = (source: string, destination: string) => {
    if (!destination || source === destination) return false
    const movedIds = players.filter((player) => player.division === source).map((player) => player.id)
    const nextState = placePlayersInDivision(movedIds, destination)
    if (!nextState) return false
    setDivisions((current) => current.filter((division) => division.name !== source))
    setBracketSeeds(getQualifiedPlayers(nextState.nextGroups, nextState.nextPlayers, nextState.nextMatches))
    recordAction(`Zlúčené kategórie ${source} a ${destination}`)
    return true
  }

  const movePlayerToGroup = (playerId: string, targetGroupId: string) => {
    const target = groupAssignments.find((group) => group.id === targetGroupId)
    if (!target) return
    const nextGroups = groupAssignments.map((group) => ({ ...group, playerIds: group.id === target.id ? [...group.playerIds.filter((id) => id !== playerId), playerId] : group.playerIds.filter((id) => id !== playerId) }))
    const nextPlayers = players.map((player) => player.id === playerId ? { ...player, division: target.division as Division, group: target.name } : player)
    const nextMatches = matches.map((match) => match.playerA === playerId || match.playerB === playerId ? { ...match, division: target.division as Division, group: target.name } : match)
    setGroupAssignments(nextGroups)
    setPlayers(nextPlayers)
    setMatches(nextMatches)
    setBracketSeeds(getQualifiedPlayers(nextGroups, nextPlayers, nextMatches))
    recordAction(`Presunutý hráč ${publicName(playerId)} do ${groupLabel(target.name)} · ${divisionLabel(target.division)}`)
  }

  const updateAgeBand = (bandId: string, changes: Partial<AgeBand>) => {
    const nextBands = sharedTournament.ageBands.map((band) => band.id === bandId ? { ...band, ...changes } : band).sort((a, b) => a.minAge - b.minAge)
    const normalized = recalculatePlayers(players, nextBands)
    updateTournamentSnapshot({ ageBands: nextBands })
    setPlayers(normalized.players)
    setGroupAssignments(normalized.groups)
    setDivisions(nextBands.map((band) => ({ name: band.name, minimumPlayers: 4 })))
    const nextMatches = matches.map((match) => { const player = normalized.players.find((item) => item.id === match.playerA); return player ? { ...match, division: player.division, group: player.group } : match })
    setMatches(nextMatches)
    setBracketSeeds(getQualifiedPlayers(normalized.groups, normalized.players, nextMatches))
  }

  const addAgeBand = (band: AgeBand) => {
    const nextBands = [...sharedTournament.ageBands, band].sort((a, b) => a.minAge - b.minAge)
    updateTournamentSnapshot({ ageBands: nextBands })
    setDivisions(nextBands.map((item) => ({ name: item.name, minimumPlayers: 4 })))
    recordAction(`Pridaná veková kategória ${band.name}`)
  }

  const updateAdultPool = (updates: Partial<Pick<TournamentSnapshot, "adultSplitMode" | "adultGroupCount" | "playersPerAdultGroup">>) => updateTournamentSnapshot(updates)
  const updateMatchFormat = (matchFormat: MatchFormat) => { updateTournamentSnapshot({ matchFormat }); recordAction(`Formát zápasu nastavený na najlepší z ${matchFormat}`) }

  const autoShuffleGroups = () => {
    const nextGroups: AdminGroup[] = []
    const nextPlayers = new Map<string, { division: string; group: string }>()
    const adultBand = sharedTournament.ageBands.find((band) => band.adultPool) ?? sharedTournament.ageBands.find((band) => band.maxAge === null)
    const pools = sharedTournament.ageBands.filter((band) => band !== adultBand).map((band) => ({ name: band.name, players: players.filter((player) => player.age >= band.minAge && (band.maxAge === null || player.age <= band.maxAge)), isAdult: false as boolean }))
    if (adultBand) pools.push({ name: "Dospelí", players: players.filter((player) => player.age >= adultBand.minAge), isAdult: true })
    const seeded = new Set(seededPlayerIds)
    for (const pool of pools) {
      const memberIds = pool.players.map((player) => player.id)
      if (!memberIds.length) continue
      const groupCount = pool.isAdult && sharedTournament.adultSplitMode === "groups" ? Math.max(1, Math.min(sharedTournament.adultGroupCount, memberIds.length)) : Math.ceil(memberIds.length / Math.max(1, pool.isAdult ? sharedTournament.playersPerAdultGroup : 4))
      const groupSize = pool.isAdult && sharedTournament.adultSplitMode === "groups" ? Math.ceil(memberIds.length / groupCount) : pool.isAdult ? sharedTournament.playersPerAdultGroup : 4
      const groupsForPool = Array.from({ length: groupCount }, (_, index) => ({ id: `${pool.name}-Group ${String.fromCharCode(65 + index)}-${Date.now()}-${index}`, name: `Group ${String.fromCharCode(65 + index)}`, division: pool.name, playerIds: [] as string[] }))
      const seededIds = pool.players.filter((player) => seeded.has(player.id)).map((player) => player.id)
      const remainingIds = shuffleArray(pool.players.filter((player) => !seeded.has(player.id)).map((player) => player.id))
      seededIds.forEach((id, index) => { const targetIndex = seedStrategy === "together" ? Math.min(Math.floor(index / groupSize), groupCount - 1) : index % groupCount; if (groupsForPool[targetIndex].playerIds.length < groupSize) groupsForPool[targetIndex].playerIds.push(id); else remainingIds.push(id) })
      let nextGroupIndex = 0
      for (const id of remainingIds) {
        let attempts = 0
        while (groupsForPool[nextGroupIndex].playerIds.length >= groupSize && attempts < groupCount) { nextGroupIndex = (nextGroupIndex + 1) % groupCount; attempts += 1 }
        groupsForPool[nextGroupIndex].playerIds.push(id)
        nextGroupIndex = (nextGroupIndex + 1) % groupCount
      }
      groupsForPool.forEach((group) => { nextGroups.push(group); group.playerIds.forEach((id) => nextPlayers.set(id, { division: pool.name, group: group.name })) })
    }
    const shuffledPlayers = players.map((player) => { const assignment = nextPlayers.get(player.id); return assignment ? { ...player, division: assignment.division as Division, group: assignment.group } : player })
    const nextMatches = matches.map((match) => { const player = shuffledPlayers.find((item) => item.id === match.playerA); return player ? { ...match, division: player.division, group: player.group } : match })
    setGroupAssignments(nextGroups)
    setPlayers(shuffledPlayers)
    setMatches(nextMatches)
    setDivisions(sharedTournament.ageBands.map((band) => ({ name: band.adultPool ? "Dospelí" : band.name, minimumPlayers: 4 })))
    setBracketSeeds(getQualifiedPlayers(nextGroups, shuffledPlayers, nextMatches))
    recordAction(`Premiešané skupiny · ${nextGroups.length} skupín · nasadenie ${seedStrategy === "separate" ? "oddelene" : "spolu"}`)
  }

  const generateGroupSchedule = () => {
    const rounds: BergerFixture[] = []
    for (const group of groupAssignments) generateBergerRounds(group.playerIds).forEach((pairings, roundIndex) => pairings.forEach((pairing, pairingIndex) => rounds.push({ id: `${group.id}-R${roundIndex + 1}-M${pairingIndex + 1}`, division: group.division, group: group.name, round: roundIndex + 1, playerA: pairing.playerA, playerB: pairing.playerB })))
    setBergerSchedule(rounds)
    recordAction(`Vytvorený Bergerov rozpis · ${rounds.length} zápasov`)
  }

  const changeMatchTable = (matchId: string, nextTable: number) => { setMatches((current) => current.map((match) => match.id === matchId ? { ...match, table: nextTable } : match)); recordAction(`Zápas ${matchId} priradený k stolu ${nextTable}`) }
  const autoAssignMatches = () => {
    const busyTables = new Set(matches.filter((match) => match.status === "in-play").map((match) => match.table))
    const freeTableIds = Array.from({ length: tableCount }, (_, index) => index + 1).filter((tableId) => !busyTables.has(tableId))
    const scheduled = matches.filter((match) => match.status === "scheduled").sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    const mapping = new Map(scheduled.map((match, index) => [match.id, freeTableIds[index] ?? match.table]))
    setMatches((current) => current.map((match) => mapping.has(match.id) ? { ...match, table: mapping.get(match.id)! } : match))
    recordAction(`Automaticky priradených ${scheduled.length} zápasov k voľným stolom`)
  }
  const resolveIssue = (issueId: string) => { setIssues((current) => current.map((issue) => issue.id === issueId ? { ...issue, status: "Vyriešené" } : issue)); recordAction(`Vyriešené hlásenie ${issueId}`) }
  const swapBracketSeeds = (division: string, firstIndex: number, secondIndex: number) => {
    setBracketSeeds((current) => { const order = [...(current[division] ?? [])]; if (firstIndex >= order.length || secondIndex >= order.length || firstIndex === secondIndex) return current; [order[firstIndex], order[secondIndex]] = [order[secondIndex], order[firstIndex]]; return { ...current, [division]: order } })
    recordAction(`Vymenené nasadenie ${divisionLabel(division)} · ${firstIndex + 1} a ${secondIndex + 1}`)
  }
  const downloadCsv = (filename: string, headers: string[], rows: Array<Array<string | number>>) => {
    const csv = [headers, ...rows].map((row) => row.map(csvEscape).join(",")).join("\n")
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }))
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = filename
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    recordAction(`Exportovaný súbor ${filename}`)
  }

  const openIssues = issues.filter((issue) => issue.status === "Otvorené").length
  const pageMeta = pageInfo[page]
  const qualifiers = qualifiedByDivision

  return <main className="admin-app">
    <header className="admin-header"><Link href="/" className="brand" aria-label="Domov turnaja Rally"><span className="brand-mark"><span /><span /><span /></span><span>RALLY<span className="brand-period">.</span></span></Link><div className="admin-top-context"><span className="admin-context-dot" />SPRÁVA TURNAJA <span>/</span> SPRÁVCA</div><div className="admin-header-actions"><span className="admin-local-pill"><span />MIESTNA UKÁŽKA</span><Link href="/referee" className="admin-referee-link">Konzola rozhodcu <ArrowRight /></Link></div></header>
    <div className="admin-frame"><aside className="admin-sidebar"><div className="admin-sidebar-event"><span className="admin-sidebar-eyebrow">AKTUÁLNY TURNAJ</span><strong>{eventName}</strong><span><MapPin />{location}</span></div><nav className="admin-navigation" aria-label="Časti správy turnaja">{navItems.map((item) => { const Icon = item.icon; return <button key={item.id} className={page === item.id ? "admin-nav-active" : ""} onClick={() => setPage(item.id)} aria-current={page === item.id ? "page" : undefined}><Icon /><span>{item.label}</span>{item.id === "issues" && openIssues > 0 && <b>{openIssues}</b>}</button> })}</nav><div className="admin-sidebar-bottom"><span className="admin-sync-dot" />Zmeny zostávajú v tomto zariadení</div></aside>
      <div className="admin-main-column"><nav className="admin-mobile-nav" aria-label="Časti správy turnaja">{navItems.map((item) => <button key={item.id} className={page === item.id ? "admin-nav-active" : ""} onClick={() => setPage(item.id)}>{item.label}{item.id === "issues" && openIssues > 0 && <b>{openIssues}</b>}</button>)}</nav><div className="admin-content"><div className="admin-page-heading"><div><div className="admin-eyebrow">{pageMeta.eyebrow}</div><h1>{pageMeta.title}</h1><p>{pageMeta.description}</p></div><div className="admin-heading-meta"><span className="admin-state-pill"><i />{page === "control" ? "NAŽIVO" : "NÁVRH PRIPRAVENÝ"}</span><span>SLOVENSKÝ POHÁR · 2026</span></div></div>
        {page === "setup" && <SetupView eventName={eventName} setEventName={setEventName} location={location} setLocation={setLocation} eventDate={eventDate} setEventDate={setEventDate} tableCount={tableCount} setTableCount={setTableCount} refereePin={refereePin} setRefereePin={setRefereePin} players={players} divisions={divisions} groups={groupAssignments} openIssues={openIssues} ageBands={sharedTournament.ageBands} adultCount={adultCount} adultSplitMode={sharedTournament.adultSplitMode} adultGroupCount={sharedTournament.adultGroupCount} playersPerAdultGroup={sharedTournament.playersPerAdultGroup} matchFormat={sharedTournament.matchFormat} onUpdateAgeBand={updateAgeBand} onAddAgeBand={addAgeBand} onAdultPoolChange={updateAdultPool} onMatchFormatChange={updateMatchFormat} onSave={() => recordAction("Uložené nastavenie turnaja")} />}
        {page === "divisions" && <DivisionsView divisions={divisions} players={players} onCreate={createDivision} onRename={renameDivision} onSplit={splitDivision} onMerge={mergeDivisions} />}
        {page === "players" && <PlayersView players={players} divisions={divisions} onMove={updatePlayerDivision} />}
        {page === "groups" && <GroupsView groups={groupAssignments} players={players} matches={matches} seededPlayerIds={seededPlayerIds} setSeededPlayerIds={setSeededPlayerIds} seedStrategy={seedStrategy} setSeedStrategy={setSeedStrategy} schedule={bergerSchedule} onAutoShuffle={autoShuffleGroups} onGenerateSchedule={generateGroupSchedule} onMove={movePlayerToGroup} />}
        {page === "bracket" && <BracketView divisions={divisions} players={players} bracketSeeds={bracketSeeds} qualifiers={qualifiers} matchFormat={sharedTournament.matchFormat} onSwap={swapBracketSeeds} />}
        {page === "control" && <ControlView matches={matches} onReassign={changeMatchTable} onAutoAssign={autoAssignMatches} tableCount={tableCount} />}
        {page === "issues" && <IssuesView issues={issues} onResolve={resolveIssue} />}
        {page === "audit" && <AuditView entries={auditEntries} />}
        {page === "export" && <ExportView players={players} matches={matches} issues={issues} audit={auditEntries} onDownload={downloadCsv} />}
        <footer className="admin-content-footer"><span>RALLY<span className="brand-period">.</span> TURNAJOVÁ SÉRIA</span><span>ÚDAJE PROTOTYPU · NESYNCHRONIZOVANÉ</span><span>IBA MIESTNY STAV</span></footer>
      </div></div>
    </div>
    {notice && <div className="admin-toast" role="status"><Check />{notice}<button aria-label="Zavrieť upozornenie" onClick={() => setNotice("")}><X /></button></div>}
  </main>
}

type SetupViewProps = {
  eventName: string; setEventName: (value: string) => void; location: string; setLocation: (value: string) => void; eventDate: string; setEventDate: (value: string) => void; tableCount: number; setTableCount: (value: number) => void; refereePin: string; setRefereePin: (value: string) => void; players: Player[]; divisions: DivisionRow[]; groups: AdminGroup[]; openIssues: number; ageBands: AgeBand[]; adultCount: number; adultSplitMode: AdultSplitMode; adultGroupCount: number; playersPerAdultGroup: number; matchFormat: MatchFormat; onUpdateAgeBand: (id: string, changes: Partial<AgeBand>) => void; onAddAgeBand: (band: AgeBand) => void; onAdultPoolChange: (changes: Partial<Pick<TournamentSnapshot, "adultSplitMode" | "adultGroupCount" | "playersPerAdultGroup">>) => void; onMatchFormatChange: (format: MatchFormat) => void; onSave: () => void
}

function SetupView(props: SetupViewProps) {
  const { eventName, setEventName, location, setLocation, eventDate, setEventDate, tableCount, setTableCount, refereePin, setRefereePin, players, divisions, groups, openIssues, ageBands, adultCount, adultSplitMode, adultGroupCount, playersPerAdultGroup, matchFormat, onUpdateAgeBand, onAddAgeBand, onAdultPoolChange, onMatchFormatChange, onSave } = props
  const formattedDate = eventDate ? new Intl.DateTimeFormat("sk-SK", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${eventDate}T12:00:00`)) : "Dátum nie je určený"
  return <div className="admin-screen-content"><section className="admin-setup-hero"><div><span className="admin-setup-overline">SLOVENSKÝ POHÁR <i>·</i> 1. KOLO</span><h2>{eventName}</h2><p>{formattedDate} <span>·</span> {location}</p></div><span className="admin-hero-status"><i />NASTAVENIE OTVORENÉ</span></section>
    <div className="admin-stat-grid"><StatCard label="PRIHLÁSENÍ HRÁČI" value={players.length} icon={Users} meta="Vo všetkých kategóriách" /><StatCard label="KATEGÓRIE" value={divisions.length} icon={Braces} meta={`${groups.length} skupín v žrebe`} /><StatCard label="STOLY" value={tableCount} icon={Table2} meta="Spoločná hracia plocha" /><StatCard label="OTVORENÉ HLÁSENIA" value={openIssues} icon={Flag} meta="Pult rozhodcov" /></div>
    <div className="admin-two-column"><section className="admin-panel"><PanelHeading eyebrow="ÚDAJE O PODUJATÍ" title="Nastavenie turnaja" /><div className="admin-form-grid"><label className="admin-field admin-field-wide">NÁZOV TURNAJA<input value={eventName} onChange={(event) => setEventName(event.target.value)} /></label><label className="admin-field">MIESTO KONANIA<input value={location} onChange={(event) => setLocation(event.target.value)} /></label><label className="admin-field">DÁTUM ZAČIATKU<input type="date" value={eventDate} onChange={(event) => setEventDate(event.target.value)} /></label><label className="admin-field">POČET STOLOV<select value={tableCount} onChange={(event) => setTableCount(Number(event.target.value))}>{Array.from({ length: 7 }, (_, index) => index + 4).map((count) => <option key={count} value={count}>{count} stolov</option>)}</select></label><label className="admin-field">SPOLOČNÝ PIN ROZHODCOV<input value={refereePin} inputMode="numeric" maxLength={4} onChange={(event) => setRefereePin(event.target.value.replace(/\D/g, "").slice(0, 4))} /></label><label className="admin-field admin-field-wide">FORMÁT ZÁPASU · POČET SETOV<select value={matchFormat} onChange={(event) => onMatchFormatChange(Number(event.target.value) as MatchFormat)}><option value={3}>Najlepší z 3 · na 2 víťazné sety</option><option value={5}>Najlepší z 5 · na 3 víťazné sety</option><option value={7}>Najlepší zo 7 · na 4 víťazné sety</option></select></label></div><button className="admin-primary-button" onClick={onSave}>Uložiť nastavenie <Check /></button></section>
      <section className="admin-panel"><PanelHeading eyebrow="PREHĽAD ŽREBU" title="Aktuálna štruktúra" action={<span className="admin-muted-count">{players.length} HRÁČOV CELKOM</span>} /><div className="admin-overview-divisions">{divisions.map((division) => { const count = players.filter((player) => player.division === division.name).length; return <div className="admin-overview-row" key={division.name}><span className="admin-division-mark">{division.name.slice(0, 1)}</span><span className="admin-overview-division-name"><strong>{divisionLabel(division.name)}</strong><small>Skupiny: {groups.filter((group) => group.division === division.name).length}</small></span><span className="admin-overview-player-count">{count}<small>hráčov</small></span></div> })}</div><div className="admin-setup-note"><CircleAlert /><span>Zmeny nastavenia zostávajú v tomto prototype a nezobrazia sa vo verejnom prehľade.</span></div></section></div>
    <div className="admin-two-column"><AgeBandEditor bands={ageBands} onUpdate={onUpdateAgeBand} onAdd={onAddAgeBand} /><AdultPoolSetup count={adultCount} splitMode={adultSplitMode} groupCount={adultGroupCount} playersPerGroup={playersPerAdultGroup} onChange={onAdultPoolChange} /></div>
    <section className="admin-panel admin-setup-checklist"><PanelHeading eyebrow="PRED PRVÝM PODANÍM" title="Kontrolný zoznam" /><div className="admin-checklist-grid"><SetupCheck label="Údaje o turnaji" detail="Názov, miesto a dátum" /><SetupCheck label="Kategórie a skupiny" detail={`${divisions.length} kategórií`} /><SetupCheck label="Hráči v žrebe" detail={`${players.length} prihlásených hráčov`} /><SetupCheck label="Stoly a rozhodcovia" detail={`${tableCount} stolov · PIN nastavený`} /></div></section>
  </div>
}

function AgeBandEditor({ bands, onUpdate, onAdd }: { bands: AgeBand[]; onUpdate: (id: string, changes: Partial<AgeBand>) => void; onAdd: (band: AgeBand) => void }) {
  const [name, setName] = useState("")
  const [minAge, setMinAge] = useState("18")
  const [maxAge, setMaxAge] = useState("20")
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); const clean = name.trim(); if (!clean || bands.some((band) => band.name.toLowerCase() === clean.toLowerCase())) return; onAdd({ id: `vek-${Date.now()}`, name: clean, minAge: Number(minAge), maxAge: Number(maxAge) }); setName("") }
  return <section className="admin-panel admin-age-panel"><PanelHeading eyebrow="FLEXIBILNÉ VEKOVÉ KATEGÓRIE" title="Vekové hranice" /><div className="admin-age-band-list">{bands.map((band) => <div className="admin-age-band-row" key={band.id}><label><span>NÁZOV</span><input value={band.name} onChange={(event) => onUpdate(band.id, { name: event.target.value })} /></label><label><span>OD VEKU</span><input type="number" min="0" max="99" value={band.minAge} onChange={(event) => onUpdate(band.id, { minAge: Number(event.target.value) })} /></label><label><span>DO VEKU</span>{band.maxAge === null ? <div className="admin-age-open-end">Bez hornej hranice</div> : <input type="number" min="0" max="99" value={band.maxAge} onChange={(event) => onUpdate(band.id, { maxAge: Number(event.target.value) })} />}</label>{band.adultPool && <span className="admin-adult-band-tag">SPOLOČNÝ ŽREB DOSPELÝCH</span>}</div>)}</div><form className="admin-age-add-form" onSubmit={submit}><label><span className="sr-only">Názov vekovej kategórie</span><input placeholder="Nová kategória, napr. U21" value={name} onChange={(event) => setName(event.target.value)} /></label><label><span className="sr-only">Vek od</span><input type="number" min="0" value={minAge} onChange={(event) => setMinAge(event.target.value)} /></label><span>—</span><label><span className="sr-only">Vek do</span><input type="number" min="0" value={maxAge} onChange={(event) => setMaxAge(event.target.value)} /></label><button className="admin-small-primary" type="submit"><Plus />Pridať kategóriu</button></form></section>
}

function AdultPoolSetup({ count, splitMode, groupCount, playersPerGroup, onChange }: { count: number; splitMode: AdultSplitMode; groupCount: number; playersPerGroup: number; onChange: (changes: Partial<Pick<TournamentSnapshot, "adultSplitMode" | "adultGroupCount" | "playersPerAdultGroup">>) => void }) {
  return <section className="admin-panel admin-adult-pool"><PanelHeading eyebrow="SPOLOČNÁ KATEGÓRIA DOSPELÝCH" title="Dospelí hráči" action={<span className="admin-pool-count">{count} HRÁČOV</span>} /><p>Všetci dospelí hráči sa najprv zaradia do spoločného žrebu a potom do vyvážených skupín.</p><label className="admin-field">ROZDELENIE PODĽA<select value={splitMode} onChange={(event) => onChange({ adultSplitMode: event.target.value as AdultSplitMode })}><option value="groups">Počtu skupín</option><option value="players">Počtu hráčov v skupine</option></select></label><label className="admin-field">{splitMode === "groups" ? "POČET SKUPÍN" : "HRÁČOV V SKUPINE"}<input type="number" min="1" max="16" value={splitMode === "groups" ? groupCount : playersPerGroup} onChange={(event) => onChange(splitMode === "groups" ? { adultGroupCount: Number(event.target.value) } : { playersPerAdultGroup: Number(event.target.value) })} /></label><div className="admin-pool-explainer"><Users />Dospelí sú v spoločnom žrebe bez ohľadu na pohlavie.</div></section>
}
