import { PlayerProfile } from "@/components/player-pages"
import { players, type Division } from "@/lib/mock-data"

type SearchValue = string | string[] | undefined

function first(value: SearchValue) {
  return Array.isArray(value) ? value[0] : value
}

function validDivision(value: string | undefined): Division | null {
  const cleanValue = value?.trim()
  return cleanValue && cleanValue.length <= 40 ? cleanValue as Division : null
}

export default async function PlayerProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ playerId: string }>
  searchParams: Promise<{ name?: SearchValue; division?: SearchValue; group?: SearchValue }>
}) {
  const [{ playerId }, query] = await Promise.all([params, searchParams])
  const mockPlayer = players.find((player) => player.id === playerId)
  const division = validDivision(first(query.division)) ?? mockPlayer?.division ?? "U11"
  return <PlayerProfile player={{
    id: playerId.slice(0, 8),
    name: first(query.name)?.slice(0, 80) || (mockPlayer ? `${mockPlayer.firstName} ${mockPlayer.lastName}` : "Hráč"),
    division,
    group: first(query.group)?.slice(0, 20) || mockPlayer?.group || "Group A",
  }} />
}
