import { RegistrationConfirmation } from "@/components/player-pages"
import type { Division } from "@/lib/mock-data"

type SearchValue = string | string[] | undefined

function first(value: SearchValue) {
  return Array.isArray(value) ? value[0] : value
}

function validDivision(value: string | undefined): Division {
  const cleanValue = value?.trim()
  return cleanValue && cleanValue.length <= 40 ? cleanValue as Division : "U11"
}

export default async function RegistrationConfirmationPage({
  params,
  searchParams,
}: {
  params: Promise<{ playerId: string }>
  searchParams: Promise<{ name?: SearchValue; division?: SearchValue; group?: SearchValue }>
}) {
  const [{ playerId }, query] = await Promise.all([params, searchParams])
  const division = validDivision(first(query.division))
  return <RegistrationConfirmation player={{
    id: playerId,
    name: first(query.name)?.slice(0, 80) || "Hráč",
    division,
    group: first(query.group)?.slice(0, 20) || "Group A",
  }} />
}
