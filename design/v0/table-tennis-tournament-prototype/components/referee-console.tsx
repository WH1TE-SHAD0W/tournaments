"use client"

import { useEffect, useMemo, useState, useSyncExternalStore, type FormEvent } from "react"
import Link from "next/link"
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, CircleHelp, Clock3, Flag, MapPin, Minus, MoreHorizontal, Play, Plus, RotateCcw, ShieldCheck, TimerReset, Trophy, TriangleAlert, WifiOff, X } from "lucide-react"
import { divisionLabel, groupLabel, matches, players, publicName, roundLabel, tables, type Match } from "@/lib/mock-data"
import { getTournamentSnapshot, subscribeToTournamentSnapshot, targetGamesToWin, updateLiveSession } from "@/lib/tournament-store"

type Screen = "pin" | "tables" | "table" | "scoring"
type Sheet = "tools" | "set" | "finish" | "correction" | "walkover" | "retirement" | "issue"
type Side = "a" | "b"
type GameScore = [number, number]
type ScoreSnapshot = { points: GameScore; games: GameScore[]; winner: Side | null; matchCompleted: boolean }

const DEMO_PIN = "2468"

function playerFullName(id: string) {
  const player = players.find((item) => item.id === id)
  return player ? `${player.firstName} ${player.lastName}` : "Neurčený hráč"
}

function matchForTable(table: number): Match {
  return matches.find((match) => match.table === table && match.status === "scheduled") ?? matches.find((match) => match.table === table && match.status === "in-play") ?? matches[0]
}

function formatTimer(seconds: number) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0")
  return `${minutes}:${(seconds % 60).toString().padStart(2, "0")}`
}

export function RefereeConsole() {
  const sharedTournament = useSyncExternalStore(subscribeToTournamentSnapshot, getTournamentSnapshot, getTournamentSnapshot)
  const sharedLive = sharedTournament.live
  const [screen, setScreen] = useState<Screen>("pin")
  const [pin, setPin] = useState("")
  const [pinError, setPinError] = useState("")
  const [refereeName, setRefereeName] = useState(sharedLive.refereeName)
  const [selectedTable, setSelectedTable] = useState(sharedLive.table ?? 4)
  const [focusedSide, setFocusedSide] = useState<Side>("a")
  const [points, setPoints] = useState<GameScore>(sharedLive.points)
  const [gameScores, setGameScores] = useState<GameScore[]>(sharedLive.games)
  const [undoHistory, setUndoHistory] = useState<ScoreSnapshot[]>([])
  const [pendingSetScore, setPendingSetScore] = useState<GameScore | null>(null)
  const [scoreError, setScoreError] = useState("")
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [winner, setWinner] = useState<Side | null>(null)
  const [correctionGame, setCorrectionGame] = useState("0")
  const [correctionScoreA, setCorrectionScoreA] = useState("")
  const [correctionScoreB, setCorrectionScoreB] = useState("")
  const [correctionReason, setCorrectionReason] = useState("")
  const [issueType, setIssueType] = useState("Rozdiel v skóre")
  const [issueDetails, setIssueDetails] = useState("")
  const [noShowStartedAt, setNoShowStartedAt] = useState<number | null>(null)
  const [clockNow, setClockNow] = useState(Date.now())
  const [toast, setToast] = useState("")
  const [matchCompleted, setMatchCompleted] = useState(false)

  const activeMatch = useMemo(() => matchForTable(selectedTable), [selectedTable])
  const nextMatch = useMemo(() => matches.find((match) => match.table === selectedTable && match.status === "scheduled" && match.id !== activeMatch.id), [activeMatch.id, selectedTable])
  const takenTables = new Set(matches.filter((match) => match.status === "in-play").map((match) => match.table))
  const gameWins: GameScore = gameScores.reduce<GameScore>((wins, score) => [wins[0] + Number(score[0] > score[1]), wins[1] + Number(score[1] > score[0])], [0, 0])
  const targetWins = targetGamesToWin(sharedTournament.matchFormat)
  const noShowSeconds = noShowStartedAt ? Math.max(0, Math.floor((clockNow - noShowStartedAt) / 1000)) : 0
  const liveElapsedSeconds = Math.max(0, Math.floor((sharedLive.timerElapsedMs + (sharedLive.timerStartedAt ? clockNow - sharedLive.timerStartedAt : 0)) / 1000))
  const winnerSide = gameWins[0] >= targetWins ? "a" : gameWins[1] >= targetWins ? "b" : null
  const selectedWinner = winner ?? winnerSide

  useEffect(() => {
    if (!noShowStartedAt && !sharedLive.timerStartedAt) return
    const interval = window.setInterval(() => setClockNow(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [noShowStartedAt, sharedLive.timerStartedAt])

  useEffect(() => {
    if (!toast) return
    const timeout = window.setTimeout(() => setToast(""), 3200)
    return () => window.clearTimeout(timeout)
  }, [toast])

  const rememberScoreState = () => setUndoHistory((history) => [...history.slice(-39), { points: [...points] as GameScore, games: gameScores.map((game) => [...game] as GameScore), winner, matchCompleted }])

  const signIn = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (refereeName.trim().length < 2) {
      setPinError("Najprv zadaj meno rozhodcu.")
      return
    }
    if (pin !== DEMO_PIN) {
      setPinError("PIN nesúhlasí. Skontroluj ukážkový PIN nižšie.")
      return
    }
    const cleanName = refereeName.trim().replace(/\s+/g, " ")
    setRefereeName(cleanName)
    setPinError("")
    updateLiveSession({ refereeName: cleanName })
    setScreen("tables")
  }

  const selectTable = (table: number) => {
    if (takenTables.has(table)) return
    const match = matchForTable(table)
    setSelectedTable(table)
    setGameScores([])
    setPoints([0, 0])
    setUndoHistory([])
    setMatchCompleted(false)
    updateLiveSession({ matchId: match.id, table, refereeName: refereeName.trim(), points: [0, 0], games: [], timerStartedAt: null, timerElapsedMs: 0, matchCompleted: false })
    setScreen("table")
  }

  const changePoints = (side: Side, value: number) => {
    const next: GameScore = [...points]
    next[side === "a" ? 0 : 1] = value
    rememberScoreState()
    setPoints(next)
    updateLiveSession({ points: next })
    setScoreError("")
    if (Math.max(next[0], next[1]) >= 11 && Math.abs(next[0] - next[1]) >= 2) {
      setPendingSetScore(next)
      setSheet("set")
    }
  }

  const adjustPoint = (side: Side, delta: number) => {
    const index = side === "a" ? 0 : 1
    changePoints(side, Math.max(0, points[index] + delta))
  }

  const saveGame = () => {
    const [scoreA, scoreB] = points
    if (Math.max(scoreA, scoreB) < 11 || Math.abs(scoreA - scoreB) < 2) {
      setScoreError("Set sa končí pri 11 bodoch a rozdiele aspoň 2 body.")
      return
    }
    setPendingSetScore(points)
    setSheet("set")
  }

  const confirmSet = () => {
    if (!pendingSetScore) return
    rememberScoreState()
    const nextScores = [...gameScores, pendingSetScore]
    const nextWinsA = nextScores.filter(([a, b]) => a > b).length
    const nextWinsB = nextScores.filter(([a, b]) => b > a).length
    setGameScores(nextScores)
    setPoints([0, 0])
    setPendingSetScore(null)
    setScoreError("")
    updateLiveSession({ games: nextScores, points: [0, 0], timerStartedAt: Date.now(), timerElapsedMs: 0, matchCompleted: false })
    setToast(`Set ${nextScores.length} potvrdený · ${pendingSetScore[0]}–${pendingSetScore[1]}`)
    if (nextWinsA >= targetGamesToWin(sharedTournament.matchFormat) || nextWinsB >= targetGamesToWin(sharedTournament.matchFormat)) {
      setWinner(nextWinsA > nextWinsB ? "a" : "b")
      setSheet("finish")
    } else {
      setSheet(null)
    }
  }

  const undoLast = () => {
    const previous = undoHistory[undoHistory.length - 1]
    if (!previous) { setToast("Nie je čo vrátiť."); return }
    setUndoHistory((history) => history.slice(0, -1))
    setPoints(previous.points)
    setGameScores(previous.games)
    setWinner(previous.winner)
    setMatchCompleted(previous.matchCompleted)
    setPendingSetScore(null)
    setSheet(null)
    updateLiveSession({ points: previous.points, games: previous.games, matchCompleted: previous.matchCompleted, timerStartedAt: null })
    setScreen("scoring")
    setToast("Posledný krok bol vrátený.")
  }

  const startMatch = () => {
    updateLiveSession({ matchId: activeMatch.id, table: selectedTable, refereeName: refereeName.trim(), points, games: gameScores, timerStartedAt: Date.now(), timerElapsedMs: 0, matchCompleted: false })
    setScreen("scoring")
    setToast("")
  }

  const toggleMatchTimer = () => {
    if (sharedLive.timerStartedAt) {
      updateLiveSession({ timerStartedAt: null, timerElapsedMs: sharedLive.timerElapsedMs + Math.max(0, clockNow - sharedLive.timerStartedAt) })
      setToast("Čas zápasu pozastavený.")
      return
    }
    updateLiveSession({ timerStartedAt: Date.now() })
    setToast("Čas zápasu spustený.")
  }

  const resetMatchTimer = () => {
    updateLiveSession({ timerStartedAt: null, timerElapsedMs: 0 })
    setToast("Čas zápasu vynulovaný.")
  }

  const openCorrection = () => {
    if (!gameScores.length) {
      setToast("Najprv potvrď aspoň jeden set, ktorý chceš opraviť.")
      return
    }
    const lastIndex = gameScores.length - 1
    setCorrectionGame(String(lastIndex))
    setCorrectionScoreA(String(gameScores[lastIndex][0]))
    setCorrectionScoreB(String(gameScores[lastIndex][1]))
    setCorrectionReason("")
    setSheet("correction")
  }

  const saveCorrection = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const scoreA = Number(correctionScoreA)
    const scoreB = Number(correctionScoreB)
    if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB) || scoreA < 0 || scoreB < 0 || scoreA > 30 || scoreB > 30 || !correctionReason.trim()) return
    rememberScoreState()
    const corrected = gameScores.map((game, index) => index === Number(correctionGame) ? [scoreA, scoreB] as GameScore : game)
    setGameScores(corrected)
    updateLiveSession({ games: corrected })
    setWinner(null)
    setSheet(null)
    setToast(`Opravený set ${Number(correctionGame) + 1} · ${scoreA}–${scoreB}`)
  }

  const openOutcome = (type: "walkover" | "retirement") => {
    setWinner(null)
    setSheet(type)
  }

  const confirmFinish = () => {
    if (!selectedWinner) return
    rememberScoreState()
    setMatchCompleted(true)
    setNoShowStartedAt(null)
    setSheet(null)
    updateLiveSession({ matchCompleted: true, timerStartedAt: null, timerElapsedMs: sharedLive.timerElapsedMs + (sharedLive.timerStartedAt ? Math.max(0, Date.now() - sharedLive.timerStartedAt) : 0) })
    const winnerName = playerFullName(selectedWinner === "a" ? activeMatch.playerA : activeMatch.playerB)
    setToast(`Výsledok potvrdený · vyhráva ${winnerName}`)
    setScreen("table")
  }

  const confirmOutcome = () => {
    if (!winner) return
    rememberScoreState()
    setMatchCompleted(true)
    setNoShowStartedAt(null)
    setSheet(null)
    updateLiveSession({ matchCompleted: true, timerStartedAt: null, timerElapsedMs: sharedLive.timerElapsedMs + (sharedLive.timerStartedAt ? Math.max(0, Date.now() - sharedLive.timerStartedAt) : 0) })
    const winnerName = playerFullName(winner === "a" ? activeMatch.playerA : activeMatch.playerB)
    setToast(`${sheet === "walkover" ? "Kontumácia" : "Odstúpenie"} · postupuje ${winnerName}`)
    setScreen("table")
  }

  const startNoShowTimer = () => {
    if (noShowStartedAt) {
      setNoShowStartedAt(null)
      setToast("Časovač nedostavenia pozastavený")
      return
    }
    const now = Date.now()
    setClockNow(now)
    setNoShowStartedAt(now)
    setToast("Spustený 10-minútový časovač nedostavenia")
  }

  const submitIssue = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSheet(null)
    setIssueDetails("")
    setToast("Hlásenie odoslané · uložené v prototype")
  }

  const header = (
    <header className="ref-header">
      <Link className="brand" href="/" aria-label="Domov turnaja Rally"><span className="brand-mark"><span /><span /><span /></span><span>RALLY<span className="brand-period">.</span></span></Link>
      <div className="ref-header-event"><span className="ref-event-dot" />RIVERSIDE OPEN <span>·</span> ROZHODCA</div>
      <div className="ref-header-actions"><span className="ref-offline-badge" role="status"><WifiOff />Offline · bez synchronizácie</span>{screen !== "pin" && <Link className="ref-public-link" href="/">Verejný prehľad</Link>}</div>
    </header>
  )

  const panelAName = playerFullName(activeMatch.playerA)
  const panelBName = playerFullName(activeMatch.playerB)
  const clockLabel = formatTimer(noShowStartedAt ? Math.max(0, 600 - noShowSeconds) : 600)

  return (
    <main className="referee-app">
      {header}
      {screen === "pin" && <section className="ref-pin-layout">
        <div className="ref-pin-aside"><div className="ref-kicker">ROZHODCOVIA · PRÍSTUP K STOLOM</div><h1>Udržuj<br /><span>hru v tempe.</span></h1><p>Prihlás sa k stolu, zapisuj sety a pomôž turnaju pokračovať podľa rozpisu.</p><div className="ref-pin-aside-line"><span /><span /><span /></div><div className="ref-pin-note"><ShieldCheck /><span>Jeden spoločný PIN pre všetkých rozhodcov</span></div></div>
        <form className="ref-pin-card" onSubmit={signIn}>
          <div className="ref-card-overline">RIVERSIDE OPEN <span>·</span> ROZHODCOVSKÝ PULT</div><h2>Prihlásenie rozhodcu</h2><p>Zadaj svoje meno a spoločný turnajový PIN.</p>
          <label className="ref-label" htmlFor="ref-name">MENO ROZHODCU</label><input id="ref-name" className="ref-name-input" autoComplete="name" placeholder="napr. Martin Horváth" value={refereeName} onChange={(event) => { setRefereeName(event.target.value); setPinError("") }} aria-invalid={Boolean(pinError)} />
          <label className="ref-label" htmlFor="ref-pin">SPOLOČNÝ PIN</label><input id="ref-pin" className="ref-pin-input" type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={4} pattern="[0-9]{4}" placeholder="••••" value={pin} onChange={(event) => { setPin(event.target.value.replace(/\D/g, "").slice(0, 4)); setPinError("") }} aria-invalid={Boolean(pinError)} aria-describedby={pinError ? "pin-error" : "pin-hint"} />
          {pinError ? <p id="pin-error" className="ref-form-error" role="alert">{pinError}</p> : <p id="pin-hint" className="ref-pin-hint">Štyri číslice · spoločné pre celú halu</p>}
          <button className="ref-primary-button ref-pin-submit" type="submit">Pokračovať k stolom <ArrowRight /></button>
          <div className="ref-demo-pin"><span>UKÁŽKOVÝ PIN</span><strong>2468</strong><span>Len na ukážku</span></div>
        </form>
      </section>}

      {screen === "tables" && <section className="ref-screen ref-tables-screen">
        <div className="ref-screen-top"><button className="ref-back-button" onClick={() => setScreen("pin")}><ArrowLeft /> Odhlásiť sa</button><span className="ref-stage-label">01 <i>/</i> VÝBER STOLA</span></div>
        <div className="ref-page-title"><div><span className="ref-kicker">RIVERSIDE OPEN · HALA A</span><h1>Vyber si stôl</h1><p>Vyber voľný stôl a prevezmi ďalší zápas z jeho radu.</p></div><div className="ref-availability"><span className="ref-key-dot free" /> Voľné <b>{tables.length - takenTables.size}</b><span className="ref-key-dot taken" /> Prebieha <b>{takenTables.size}</b></div></div>
        <div className="ref-table-grid">{tables.map((table) => {
          const occupied = takenTables.has(table.id)
          const queued = matches.find((match) => match.table === table.id && match.status === "scheduled")
          return <button key={table.id} className={`ref-table-picker ${occupied ? "is-taken" : "is-free"}`} disabled={occupied} onClick={() => selectTable(table.id)} aria-label={`${table.name}, ${occupied ? "obsadený" : "voľný"}${queued ? `, nasleduje ${publicName(queued.playerA)} proti ${publicName(queued.playerB)}` : ""}`}>
            <span className="ref-table-picker-head"><span className="ref-table-number">{String(table.id).padStart(2, "0")}</span><span className={`ref-table-state ${occupied ? "taken" : "free"}`}><i />{occupied ? "PREBIEHA" : "VOĽNÝ"}</span></span>
            <span className="ref-table-queue-label">{occupied ? "ROZHODCA PRI STOLE" : queued ? "ZÁPAS V RADE" : "BEZ ZÁPASU"}</span>
            <span className="ref-table-pair">{queued ? <>{publicName(queued.playerA)} <i>proti</i> {publicName(queued.playerB)}</> : occupied ? "Zápas prebieha" : "Pripravený na priradenie"}</span>
            <span className="ref-table-picker-bottom">{queued ? `${divisionLabel(queued.division)} · ${groupLabel(queued.group)}` : "HALA RIVERSIDE"}<ChevronRight /></span>
          </button>
        })}</div>
        <div className="ref-table-footnote"><span className="ref-key-dot taken" />Stoly s prebiehajúcim zápasom sú uzamknuté pre prideleného rozhodcu. <span className="ref-assignment-label">Priradenie zostáva iba v prototype.</span></div>
      </section>}

      {screen === "table" && <section className="ref-screen ref-my-table-screen">
        <div className="ref-screen-top"><button className="ref-back-button" onClick={() => setScreen("tables")}><ArrowLeft /> Zmeniť stôl</button><span className="ref-stage-label">02 <i>/</i> MÔJ STÔL</span></div>
        <div className="ref-my-table-heading"><div><span className="ref-kicker">KONZOLA ROZHODCU · HALA A</span><h1>Stôl <span>{String(selectedTable).padStart(2, "0")}</span></h1></div><span className={`ref-table-state ${matchCompleted ? "free" : activeMatch.status === "in-play" ? "taken" : "free"}`}><i />{matchCompleted ? "VÝSLEDOK POTVRDENÝ" : activeMatch.status === "in-play" ? "ZÁPAS PREBIEHA" : "PRIPRAVENÝ NA ŠTART"}</span></div>
        <div className="ref-my-table-grid"><div className="ref-match-column">
          <article className={`ref-current-match ${matchCompleted ? "match-is-final" : ""}`}><div className="ref-match-card-head"><span>{matchCompleted ? "KONEČNÝ VÝSLEDOK" : "AKTUÁLNY ZÁPAS"}</span><span>{divisionLabel(activeMatch.division)} <i>·</i> {groupLabel(activeMatch.group)}</span></div><div className="ref-current-round">{roundLabel(activeMatch.round)} · Rozhodca: {refereeName || "—"} · Formát: najlepší z {sharedTournament.matchFormat}</div><div className="ref-player-line"><span className="ref-player-seed">{players.find((player) => player.id === activeMatch.playerA)?.seed ?? "—"}</span><strong>{panelAName}</strong><b>{gameWins[0]}</b></div><div className="ref-player-line"><span className="ref-player-seed">{players.find((player) => player.id === activeMatch.playerB)?.seed ?? "—"}</span><strong>{panelBName}</strong><b>{gameWins[1]}</b></div><div className="ref-current-match-foot"><span><MapPin />STÔL {String(selectedTable).padStart(2, "0")}</span><span>{matchCompleted ? "ZÁPAS UKONČENÝ" : activeMatch.startsAt === "PRÁVE" ? "VÝZVA K STOLU" : `NAPLÁNOVANÉ · ${activeMatch.startsAt}`}</span></div></article>
          <button className="ref-start-button" onClick={startMatch} disabled={matchCompleted}><Play fill="currentColor" />{matchCompleted ? "Zápas ukončený" : "Začať zápas"}<ArrowRight /></button>
          <article className="ref-next-match"><div className="ref-next-match-head"><span>NASLEDUJE NA TOMTO STOLE</span><Clock3 /></div>{nextMatch ? <><strong>{publicName(nextMatch.playerA)} <i>proti</i> {publicName(nextMatch.playerB)}</strong><div><span>{divisionLabel(nextMatch.division)} · {groupLabel(nextMatch.group)}</span><span>{nextMatch.startsAt}</span></div></> : <p>Rad je prázdny · Ďalšie priradenie sa zobrazí tu.</p>}</article>
        </div><aside className="ref-quick-actions"><span className="ref-kicker">SPRÁVA ZÁPASU</span><h2>Pred začiatkom</h2><p>Potrebuješ vyriešiť zápas bez zapisovania skóre?</p><button onClick={() => openOutcome("walkover")}><span className="ref-action-icon"><ArrowRight /></span><span><strong>Kontumácia</strong><small>Hráč nemôže nastúpiť</small></span><ChevronRight /></button><button onClick={() => openOutcome("retirement")}><span className="ref-action-icon"><RotateCcw /></span><span><strong>Odstúpenie</strong><small>Hráč odstúpi počas zápasu</small></span><ChevronRight /></button>
          <div className={`ref-no-show ${noShowStartedAt ? "timer-running" : ""}`}><div className="ref-no-show-head"><span><TimerReset />ČASOVAČ NEDOSTAVENIA</span><strong>{clockLabel}</strong></div><p>{noShowStartedAt ? noShowSeconds >= 600 ? "Uplynulo 10 minút · môžeš zaznamenať kontumáciu." : "Čaká sa, kým sa hráč dostaví k stolu." : "Spusti 10-minútové čakanie na chýbajúceho hráča."}</p><div className="ref-no-show-buttons"><button onClick={startNoShowTimer}>{noShowStartedAt ? "Pozastaviť" : "Spustiť časovač"}</button>{noShowStartedAt && noShowSeconds >= 600 && <button onClick={() => openOutcome("walkover")}>Zaznamenať kontumáciu</button>}</div></div>
        </aside></div>
      </section>}

      {screen === "scoring" && <section className="ref-screen ref-scoring-screen">
        <div className="ref-screen-top"><button className="ref-back-button" onClick={() => setScreen("table")}><ArrowLeft /> Stôl {String(selectedTable).padStart(2, "0")}</button><span className="ref-stage-label">03 <i>/</i> ŽIVÉ SKÓRE</span></div>
        <div className="ref-score-matchline"><span>{divisionLabel(activeMatch.division)} · {groupLabel(activeMatch.group)}</span><span>{roundLabel(activeMatch.round)}</span><span className="ref-score-live"><i />ZÁPAS PREBIEHA</span></div>
        <div className="ref-score-layout"><div className="ref-score-main">
          <div className="ref-game-summary"><span>SETY · NAJLEPŠÍ Z {sharedTournament.matchFormat}</span>{Array.from({ length: sharedTournament.matchFormat }, (_, index) => <span key={index} className={`ref-game-chip ${index < gameScores.length ? "game-done" : index === gameScores.length ? "game-current" : ""}`}>{gameScores[index] ? `${gameScores[index][0]}–${gameScores[index][1]}` : String(index + 1).padStart(2, "0")}</span>)}<b>{gameWins[0]} <i>—</i> {gameWins[1]}</b></div>
          <div className="ref-game-timer"><div><TimerReset /><span>ČAS AKTUÁLNEHO SETU</span><strong>{formatTimer(liveElapsedSeconds)}</strong></div><div><button onClick={toggleMatchTimer}>{sharedLive.timerStartedAt ? "Pozastaviť" : "Spustiť"}</button><button onClick={resetMatchTimer}>Vynulovať</button></div></div>
          <div className="ref-player-panels"><button className={`ref-score-player ${focusedSide === "a" ? "score-selected" : ""}`} onClick={() => { setFocusedSide("a"); adjustPoint("a", 1) }} aria-pressed={focusedSide === "a"}><span className="ref-score-side">HRÁČ A · NASADENIE {String(players.find((player) => player.id === activeMatch.playerA)?.seed ?? 1).padStart(2, "0")}</span><strong>{playerFullName(activeMatch.playerA)}</strong><span className="ref-game-points"><b>{gameWins[0]}</b><i>SETY</i><span className="ref-point-separator">/</span><b className="ref-current-points">{points[0]}</b><i>BODY</i></span><span className="ref-select-score">ŤUKNI NA KARTU A PRIDAJ BOD</span></button><button className={`ref-score-player ${focusedSide === "b" ? "score-selected" : ""}`} onClick={() => { setFocusedSide("b"); adjustPoint("b", 1) }} aria-pressed={focusedSide === "b"}><span className="ref-score-side">HRÁČ B · NASADENIE {String(players.find((player) => player.id === activeMatch.playerB)?.seed ?? 2).padStart(2, "0")}</span><strong>{playerFullName(activeMatch.playerB)}</strong><span className="ref-game-points"><b>{gameWins[1]}</b><i>SETY</i><span className="ref-point-separator">/</span><b className="ref-current-points">{points[1]}</b><i>BODY</i></span><span className="ref-select-score">{focusedSide === "b" ? "VYBRANÝ NA ZÁPIS BODOV" : "ŤUKNUTÍM VYBER HRÁČA"}</span></button></div>
          <div className="ref-keypad-section"><div className="ref-keypad-head"><span>ZADAJ BODY PRE <strong>{focusedSide === "a" ? panelAName : panelBName}</strong></span><span>ALEBO ŤUKNI NA ČÍSLO</span></div><div className="ref-keypad">{Array.from({ length: 12 }, (_, number) => <button key={number} onClick={() => changePoints(focusedSide, number)} aria-label={`Nastaviť skóre hráča ${focusedSide === "a" ? panelAName : panelBName} na ${number}`} className={points[focusedSide === "a" ? 0 : 1] === number ? "key-selected" : ""}>{number}</button>)}<button className="key-adjust" onClick={() => adjustPoint(focusedSide, -1)} aria-label="Odobrať jeden bod"><Minus /></button><button className="key-adjust" onClick={() => adjustPoint(focusedSide, 1)} aria-label="Pridať jeden bod"><Plus /></button></div>{scoreError && <p className="ref-score-error" role="alert">{scoreError}</p>}<div className="ref-score-footer"><button className="ref-undo-button" onClick={undoLast} disabled={!undoHistory.length}><RotateCcw />Späť</button><button className="ref-save-game" onClick={saveGame}><Check />Potvrdiť set</button><button className="ref-finish-button" onClick={() => { setWinner(winnerSide); setSheet("finish") }}>Ukončiť zápas <ArrowRight /></button></div></div>
        </div><aside className="ref-score-tools"><span className="ref-kicker">NÁSTROJE ROZHODCU</span><h2>Ovládanie zápasu</h2><button onClick={openCorrection} disabled={!gameScores.length}><span className="ref-tool-icon"><RotateCcw /></span><span><strong>Opraviť skóre</strong><small>{gameScores.length ? "Upraviť potvrdený set" : "Dostupné po prvom sete"}</small></span><ChevronRight /></button><button onClick={() => openOutcome("walkover")}><span className="ref-tool-icon"><ArrowRight /></span><span><strong>Kontumácia</strong><small>Hráč sa nedostavil</small></span><ChevronRight /></button><button onClick={() => openOutcome("retirement")}><span className="ref-tool-icon"><RotateCcw /></span><span><strong>Odstúpenie</strong><small>Ukončiť zápas pri odstúpení</small></span><ChevronRight /></button><button onClick={startNoShowTimer}><span className="ref-tool-icon"><TimerReset /></span><span><strong>{noShowStartedAt ? `Nedostavenie · ${formatTimer(noShowSeconds)}` : "Spustiť časovač nedostavenia"}</strong><small>{noShowStartedAt ? "Ťuknutím pozastavíš 10-minútový čas" : "10 minút pred možnou kontumáciou"}</small></span><ChevronRight /></button><button onClick={() => setSheet("issue")}><span className="ref-tool-icon"><Flag /></span><span><strong>Nahlásiť problém</strong><small>Poslať správu organizátorom</small></span><ChevronRight /></button><div className="ref-score-sync-note"><WifiOff />Offline · bez synchronizácie</div></aside></div>
      </section>}

      {screen !== "pin" && <nav className="ref-mobile-actions" aria-label="Rýchle ovládanie rozhodcu">{screen === "table" ? <><button onClick={() => setScreen("tables")}><ArrowLeft />Stoly</button><button className="mobile-start" disabled={matchCompleted} onClick={startMatch}><Play fill="currentColor" />{matchCompleted ? "Ukončený" : "Začať zápas"}</button></> : screen === "scoring" ? <><button onClick={() => setSheet("tools")}><MoreHorizontal />Viac</button><button onClick={() => setSheet("issue")}><Flag />Hlásiť</button><button onClick={undoLast} disabled={!undoHistory.length}><RotateCcw />Späť</button><button className="mobile-start" onClick={saveGame}><Check />Set</button><button onClick={() => { setWinner(winnerSide); setSheet("finish") }}><Trophy />Koniec</button></> : <button onClick={() => setScreen("pin")}><ArrowLeft />Odhlásiť sa</button>}</nav>}

      {toast && <div className="ref-toast" role="status"><Check />{toast}<button aria-label="Zavrieť správu" onClick={() => setToast("")}><X /></button></div>}
      {sheet && <div className="ref-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSheet(null) }}><section className="ref-action-sheet" role="dialog" aria-modal="true" aria-labelledby="ref-sheet-title" onKeyDown={(event) => { if (event.key === "Escape") setSheet(null) }} tabIndex={-1}><div className="ref-sheet-handle" /><div className="ref-sheet-heading"><div><span className="ref-kicker">STÔL {String(selectedTable).padStart(2, "0")} · ROZHODCOVSKÝ PULT</span><h2 id="ref-sheet-title">{sheet === "set" ? "Potvrdiť ukončenie setu" : sheet === "finish" ? "Potvrdiť výsledok zápasu" : sheet === "correction" ? "Opraviť skóre setu" : sheet === "walkover" ? "Zaznamenať kontumáciu" : sheet === "retirement" ? "Zaznamenať odstúpenie" : sheet === "tools" ? "Ovládanie zápasu" : "Nahlásiť problém"}</h2></div><button aria-label="Zavrieť okno" className="ref-sheet-close" onClick={() => setSheet(null)}><X /></button></div>
        {sheet === "tools" && <div className="ref-sheet-content ref-sheet-tool-grid"><p>Rýchle ovládanie zápasu. Údaje zostávajú iba v prototype.</p><button onClick={openCorrection} disabled={!gameScores.length}><RotateCcw /><span><strong>Opraviť skóre</strong><small>{gameScores.length ? "Upraviť potvrdený set" : "Najprv potvrď set"}</small></span><ChevronRight /></button><button onClick={() => openOutcome("walkover")}><ArrowRight /><span><strong>Kontumácia</strong><small>Zaznamenať hráča, ktorý nemôže nastúpiť</small></span><ChevronRight /></button><button onClick={() => openOutcome("retirement")}><RotateCcw /><span><strong>Odstúpenie</strong><small>Zaznamenať odstúpenie hráča</small></span><ChevronRight /></button><button onClick={startNoShowTimer}><TimerReset /><span><strong>{noShowStartedAt ? `Pozastaviť nedostavenie · ${formatTimer(noShowSeconds)}` : "Spustiť časovač nedostavenia"}</strong><small>Desaťminútové čakanie na hráča</small></span><ChevronRight /></button><button onClick={() => setSheet("finish")}><Trophy /><span><strong>Ukončiť zápas</strong><small>Skontrolovať a potvrdiť výsledok</small></span><ChevronRight /></button></div>}
        {sheet === "set" && pendingSetScore && <div className="ref-sheet-content"><p>Hráč dosiahol 11 bodov a vedie aspoň o 2. Potvrď ukončenie setu.</p><div className="ref-finish-score"><span>{panelAName}</span><strong>{pendingSetScore[0]} — {pendingSetScore[1]}</strong><span>{panelBName}</span></div><button className="ref-primary-button" onClick={confirmSet}>Potvrdiť ukončenie setu <Check /></button><button className="ref-sheet-text-button" onClick={() => { setPendingSetScore(null); setSheet(null) }}>Pokračovať v hre</button></div>}
        {sheet === "finish" && <div className="ref-sheet-content"><p>Pred odoslaním výsledku skontroluj skóre posledného setu.</p><div className="ref-finish-score"><span>{panelAName}</span><strong>{gameWins[0]} <i>—</i> {gameWins[1]}</strong><span>{panelBName}</span></div><fieldset className="ref-winner-select"><legend>Víťaz</legend><button type="button" className={selectedWinner === "a" ? "winner-selected" : ""} onClick={() => setWinner("a")}>{panelAName}{selectedWinner === "a" && <Check />}</button><button type="button" className={selectedWinner === "b" ? "winner-selected" : ""} onClick={() => setWinner("b")}>{panelBName}{selectedWinner === "b" && <Check />}</button></fieldset>{!selectedWinner && <p className="ref-form-error">Pred potvrdením vyber víťaza zápasu.</p>}<button className="ref-primary-button" disabled={!selectedWinner} onClick={confirmFinish}>Potvrdiť výsledok <Check /></button><button className="ref-sheet-text-button" onClick={() => setSheet(null)}>Pokračovať v zápase</button></div>}
        {sheet === "correction" && <form className="ref-sheet-content" onSubmit={saveCorrection}><p>Uprav skóre potvrdeného setu a doplň dôvod opravy do záznamu zmien.</p><label className="ref-label" htmlFor="correction-game">SET</label><div className="ref-select-wrap"><select id="correction-game" value={correctionGame} onChange={(event) => { const index = Number(event.target.value); setCorrectionGame(event.target.value); setCorrectionScoreA(String(gameScores[index]?.[0] ?? 0)); setCorrectionScoreB(String(gameScores[index]?.[1] ?? 0)) }}>{gameScores.map((_, index) => <option key={index} value={index}>Set {index + 1}</option>)}</select><ChevronDown /></div><div className="ref-correction-pair"><label className="ref-label" htmlFor="correction-score-a">{panelAName}<input id="correction-score-a" type="number" min="0" max="30" required value={correctionScoreA} onChange={(event) => setCorrectionScoreA(event.target.value)} /></label><span>—</span><label className="ref-label" htmlFor="correction-score-b">{panelBName}<input id="correction-score-b" type="number" min="0" max="30" required value={correctionScoreB} onChange={(event) => setCorrectionScoreB(event.target.value)} /></label></div><label className="ref-label" htmlFor="correction-reason">DÔVOD OPRAVY<textarea id="correction-reason" required minLength={4} placeholder="napr. Skóre bolo zapísané na nesprávnu stranu" value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} /></label><button className="ref-primary-button" type="submit"><Check />Uložiť opravu</button><button className="ref-sheet-text-button" type="button" onClick={() => setSheet(null)}>Zrušiť</button></form>}
        {(sheet === "walkover" || sheet === "retirement") && <div className="ref-sheet-content"><div className="ref-outcome-alert"><TriangleAlert /><span>{sheet === "walkover" ? "Potvrď, že hráč neprišiel alebo nemôže nastúpiť." : "Vyber hráča, ktorý zo zápasu odstupuje."}</span></div><fieldset className="ref-winner-select"><legend>{sheet === "walkover" ? "Postupujúci hráč" : "Hráč, ktorý pokračuje"}</legend><button type="button" className={winner === "a" ? "winner-selected" : ""} onClick={() => setWinner("a")}>{panelAName}{winner === "a" && <Check />}</button><button type="button" className={winner === "b" ? "winner-selected" : ""} onClick={() => setWinner("b")}>{panelBName}{winner === "b" && <Check />}</button></fieldset><button className="ref-primary-button" disabled={!winner} onClick={confirmOutcome}>Potvrdiť {sheet === "walkover" ? "kontumáciu" : "odstúpenie"} <Check /></button><button className="ref-sheet-text-button" onClick={() => setSheet(null)}>Zrušiť</button></div>}
        {sheet === "issue" && <form className="ref-sheet-content" onSubmit={submitIssue}><p>Odošli správu organizátorom. Hlásenie zostane v tomto prototype.</p><label className="ref-label" htmlFor="issue-type">TYP HLÁSENIA</label><div className="ref-select-wrap"><select id="issue-type" value={issueType} onChange={(event) => setIssueType(event.target.value)}><option>Rozdiel v skóre</option><option>Hráč sa nedostavil</option><option>Problém s vybavením</option><option>Správanie hráča</option><option>Iné</option></select><ChevronDown /></div><label className="ref-label" htmlFor="issue-details">ČO SA STALO?<textarea id="issue-details" required minLength={4} placeholder="Stručne opíš problém pre organizátorov" value={issueDetails} onChange={(event) => setIssueDetails(event.target.value)} /></label><div className="ref-issue-context"><Flag />{activeMatch.division} · {activeMatch.group} · Stôl {String(selectedTable).padStart(2, "0")}</div><button className="ref-primary-button" type="submit">Odoslať hlásenie organizátorom <ArrowRight /></button><button className="ref-sheet-text-button" type="button" onClick={() => setSheet(null)}>Zrušiť</button></form>}
      </section></div>}
    </main>
  )
}
