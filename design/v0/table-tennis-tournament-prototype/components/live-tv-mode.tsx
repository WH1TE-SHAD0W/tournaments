"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { X, TimerReset } from "lucide-react"
import { matches, players, publicName, divisionLabel, groupLabel, roundLabel } from "@/lib/mock-data"
import { getTournamentSnapshot, subscribeToTournamentSnapshot, targetGamesToWin } from "@/lib/tournament-store"

function durationLabel(seconds: number) {
  return `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`
}

function winnerGames(games: Array<[number, number]>, side: 0 | 1) {
  return games.filter((score) => score[side] > score[side === 0 ? 1 : 0]).length
}

export function LiveTvMode({ onExit }: { onExit: () => void }) {
  const tournament = useSyncExternalStore(subscribeToTournamentSnapshot, getTournamentSnapshot, getTournamentSnapshot)
  const [now, setNow] = useState(Date.now())
  const live = tournament.live

  useEffect(() => {
    if (!live.timerStartedAt) return
    const interval = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [live.timerStartedAt])

  const elapsedSeconds = Math.max(0, Math.floor((live.timerElapsedMs + (live.timerStartedAt ? now - live.timerStartedAt : 0)) / 1000))
  const currentMatch = live.matchId ? matches.find((match) => match.id === live.matchId) : undefined
  const currentPlayers = currentMatch ? [players.find((player) => player.id === currentMatch.playerA), players.find((player) => player.id === currentMatch.playerB)] : []
  const staticLive = matches.filter((match) => match.status === "in-play" && match.id !== live.matchId).map((match) => ({
    id: match.id,
    table: match.table,
    playerA: publicName(match.playerA),
    playerB: publicName(match.playerB),
    division: match.division,
    group: match.group,
    round: match.round,
    pointsA: match.scoreA.at(-1) ?? 0,
    pointsB: match.scoreB.at(-1) ?? 0,
    gamesA: winnerGames(match.scoreA.map((score, index) => [score, match.scoreB[index] ?? 0] as [number, number]), 0),
    gamesB: winnerGames(match.scoreB.map((score, index) => [match.scoreA[index] ?? 0, score] as [number, number]), 1),
    sets: match.scoreA.map((score, index) => [score, match.scoreB[index] ?? 0] as [number, number]),
    refereeName: "—",
    active: true,
  }))
  const sessionCard = currentMatch && live.table !== null ? [{
    id: currentMatch.id,
    table: live.table,
    playerA: currentPlayers[0] ? `${currentPlayers[0].firstName} ${currentPlayers[0].lastName[0]}.` : publicName(currentMatch.playerA),
    playerB: currentPlayers[1] ? `${currentPlayers[1].firstName} ${currentPlayers[1].lastName[0]}.` : publicName(currentMatch.playerB),
    division: currentMatch.division,
    group: currentMatch.group,
    round: currentMatch.round,
    pointsA: live.points[0],
    pointsB: live.points[1],
    gamesA: winnerGames(live.games, 0),
    gamesB: winnerGames(live.games, 1),
    sets: live.games,
    refereeName: live.refereeName || "—",
    active: !live.matchCompleted,
  }] : []
  const liveCards = [...sessionCard, ...staticLive]
  const targetWins = targetGamesToWin(tournament.matchFormat)

  return <main className="tv-mode"><header className="tv-header"><a className="brand" href="/"><span className="brand-mark"><span /><span /><span /></span><span>RALLY<span className="brand-period">.</span></span></a><span className="tv-event-name">SLOVENSKÝ POHÁR <span>·</span> BRATISLAVA</span><div className="tv-live"><span className="live-pulse" />NAŽIVO</div></header><section className="tv-title"><span className="eyebrow">SLOVENSKÁ SÉRIA · BRATISLAVA</span><h1>Práve pri stole</h1><p>Živé skóre turnaja v reálnom čase</p></section>
    <section className="tv-courts">{liveCards.map((match) => <article className={`tv-court-card ${match.active ? "tv-active-session" : ""}`} key={match.id}><div className="tv-court-top"><span>STÔL {String(match.table).padStart(2, "0")}</span><span className="tv-game-pill">NAJLEPŠÍ Z {tournament.matchFormat}</span></div><div className="tv-player-row"><span className="tv-player-name">{match.playerA}</span><strong>{match.pointsA}</strong></div><div className="tv-player-row"><span className="tv-player-name">{match.playerB}</span><strong>{match.pointsB}</strong></div><div className="tv-set-history"><span>SETY</span>{match.sets.length ? match.sets.map((score, index) => <b key={index}>{score[0]}–{score[1]}</b>) : <i>Zatiaľ bez ukončeného setu</i>}<strong>{match.gamesA} : {match.gamesB}</strong></div><div className="tv-court-footer"><span>{divisionLabel(match.division)} <i>·</i> {groupLabel(match.group)} <i>·</i> {roundLabel(match.round)}</span><span>ROZHODCA: {match.refereeName}</span></div>{match.active && <div className="tv-duration"><TimerReset /><span>TRVANIE SETU</span><strong>{durationLabel(elapsedSeconds)}</strong><small>{match.gamesA >= targetWins || match.gamesB >= targetWins ? "ZÁPAS UKONČENÝ" : "SET PREBIEHA"}</small></div>}</article>)}</section>
    <section className="tv-upnext"><div className="tv-upnext-head"><span>NASLEDUJÚCE ZÁPASY</span><span>RAD</span></div>{matches.filter((match) => match.status === "scheduled").slice(0, 3).map((match, index) => <div className="tv-queue-row" key={match.id}><span className="tv-queue-position">{String(index + 1).padStart(2, "0")}</span><span className="tv-queue-players">{publicName(match.playerA)} <i>proti</i> {publicName(match.playerB)}</span><span className="tv-queue-meta">STÔL {String(match.table).padStart(2, "0")} <b>{match.startsAt}</b></span></div>)}</section>
    <footer className="tv-footer"><span>RALLY<span className="brand-period">.</span> TURNAJOVÁ SÉRIA</span><span>SLOVENSKÝ POHÁR · 2026</span><button className="tv-exit" onClick={onExit}><X />Späť na turnaj</button></footer>
  </main>
}
