"use client"

import { defaultAgeBands, type AgeBand } from "@/lib/mock-data"

export type MatchFormat = 3 | 5 | 7
export type AdultSplitMode = "groups" | "players"
export type LivePointScore = [number, number]

export type LiveTournamentSession = {
  matchId: string | null
  table: number | null
  refereeName: string
  points: LivePointScore
  games: LivePointScore[]
  timerStartedAt: number | null
  timerElapsedMs: number
  matchCompleted: boolean
}

export type TournamentSnapshot = {
  matchFormat: MatchFormat
  ageBands: AgeBand[]
  adultSplitMode: AdultSplitMode
  adultGroupCount: number
  playersPerAdultGroup: number
  live: LiveTournamentSession
}

const initialSnapshot: TournamentSnapshot = {
  matchFormat: 5,
  ageBands: defaultAgeBands,
  adultSplitMode: "groups",
  adultGroupCount: 4,
  playersPerAdultGroup: 4,
  live: {
    matchId: null,
    table: null,
    refereeName: "",
    points: [0, 0],
    games: [],
    timerStartedAt: null,
    timerElapsedMs: 0,
    matchCompleted: false,
  },
}

let snapshot = initialSnapshot
const subscribers = new Set<() => void>()

export function getTournamentSnapshot() {
  return snapshot
}

export function subscribeToTournamentSnapshot(subscriber: () => void) {
  subscribers.add(subscriber)
  return () => subscribers.delete(subscriber)
}

export function updateTournamentSnapshot(updates: Partial<TournamentSnapshot>) {
  snapshot = { ...snapshot, ...updates }
  subscribers.forEach((subscriber) => subscriber())
}

export function updateLiveSession(updates: Partial<LiveTournamentSession>) {
  snapshot = { ...snapshot, live: { ...snapshot.live, ...updates } }
  subscribers.forEach((subscriber) => subscriber())
}

export function targetGamesToWin(format: MatchFormat) {
  return Math.floor(format / 2) + 1
}
