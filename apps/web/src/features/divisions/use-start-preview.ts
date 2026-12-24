import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { clubShareWarnings, type ClubShareWarnings } from '@tournaments/rules';
import { adminKey, adminRequest } from '../admin/admin-api';
import { fetchGroups } from '../groups/api';
import { sortSlovak } from '@/lib/sort';
import type { AdminDivision } from './divisions-model';
import { divisionsKey, fetchDivisions } from './divisions-api';
import { placeByRange } from './timeline-model';
import { fetchStartPlayers, startPlayersKey, type LeftOutPlayer, type StartPlayer } from './start-preview-api';
import { fixedPlaces, groupPlan, keepsEveryPlace, redrawsGroups, seedGroups, type GroupPlan, type PreviewGroup } from './start-preview-model';

export interface StartPreviewState {
  loading: boolean;
  failed: boolean;
  retry: () => void;
  /**
   * The players the start takes, in Slovak name order: by DIV-001 item 7 (`placeByRange`, the server's start set), so a
   * fitting player stored in no division or in another pool division of the phase is listed too (DIV-004 item 3).
   */
  players: StartPlayer[];
  /** DIV-004 item 6: who is not present and would count here if they were, by the same rule; the server's list wins. */
  absent: LeftOutPlayer[];
  /** Players who keep their place (pinned, pre-assigned, pinned group): not seedable (DIV-011 item 4). */
  fixedIds: ReadonlySet<string>;
  /** The group each fixed player is in now, by index. */
  fixedGroupOf: ReadonlyMap<string, number>;
  plan: GroupPlan;
  /** The picked seeds that are still valid (active, not fixed), best first: what the start sends. */
  seeds: string[];
  /** The group of each valid seed, by index; null where no place is free. */
  seedGroupOf: (number | null)[];
  /** Some seed has no free place: the start would be refused, so Confirm stays off. */
  noRoom: boolean;
  /** Seeds picked over drawn groups: the start redraws them (owner's decision, 18 Dec 2026). */
  redraw: boolean;
  /** No seeds and the division is drawn or fully placed: the start keeps every place (DIV-011 item 8). */
  keep: boolean;
  /** Players who keep their place in this start (all placed ones when `keep`), with their group index. */
  keptGroupOf: ReadonlyMap<string, number>;
  /**
   * ADM-019 item 3 (DIV-004 item 5): the club-player share warnings of the planned groups: the group indexes whose
   * already placed club players alone are over a quarter, and the division's count against the largest that fits.
   * A warning only; it never blocks the start.
   */
  club: ClubShareWarnings;
}

/** Reads what the start preview shows (#1113): the division's players and its groups as they are now. */
export function useStartPreview(division: AdminDivision | undefined, picked: readonly string[], enabled: boolean): StartPreviewState {
  const queryClient = useQueryClient();
  const on = enabled && division !== undefined;
  const divisionId = division?.id ?? '';
  const players = useQuery({ queryKey: startPlayersKey, queryFn: () => adminRequest(queryClient, fetchStartPlayers), enabled: on, refetchOnMount: 'always', retry: false });
  const groups = useQuery({ queryKey: adminKey('groups', divisionId), queryFn: () => fetchGroups(queryClient, divisionId), enabled: on, refetchOnMount: 'always', retry: false });
  // The divisions of the tournament, for the start set's rule: the screen's cached list (opening the dialog does not read
  // it again, so the dialog never closes on its own reload); until they are known the stored players are listed.
  const divisions = useQuery({ queryKey: divisionsKey, queryFn: () => adminRequest(queryClient, fetchDivisions), enabled: on, retry: false, staleTime: Infinity, refetchOnMount: false });
  return useMemo(() => {
    const everyone = players.data ?? [];
    const placed = divisions.data ? placeByRange(divisions.data, everyone) : null;
    const active = sortSlovak(
      everyone.filter((player) => player.status === 'active' && (placed ? placed.get(player.id) === divisionId : player.arrived && player.divisionId === divisionId)),
      (player) => player.name,
    );
    const ifPresent = divisions.data ? placeByRange(divisions.data, everyone.map((player) => ({ ...player, arrived: true }))) : null;
    const absent = sortSlovak(
      everyone.filter((player) => player.status === 'active' && !player.arrived && (ifPresent ? ifPresent.get(player.id) : player.divisionId) === divisionId),
      (player) => player.name,
    );
    const activeIds = new Set(active.map((player) => player.id));
    // DIV-004 item 6: the start takes a player who is not present out of the groups first, so they hold no place here.
    const absentIds = new Set(everyone.filter((player) => player.status === 'active' && !player.arrived).map((player) => player.id));
    const groupList = ((groups.data ?? []) as unknown as PreviewGroup[]).map((group) => ({
      ...group,
      members: group.members.filter((member) => !absentIds.has(member.playerId)),
    }));
    // Pins always hold (they are never seedable); with no seed over a drawn division every place holds (keep-and-fill).
    const fixed = fixedPlaces(groupList, activeIds);
    const seeds = picked.filter((id) => activeIds.has(id) && !fixed.ids.has(id));
    const keep = keepsEveryPlace(seeds.length, groupList, activeIds);
    const kept = keep ? fixedPlaces(groupList, activeIds, true) : fixed;
    const fixedGroupOf = new Map<string, number>();
    const keptGroupOf = new Map<string, number>();
    groupList.forEach((group, index) =>
      group.members.forEach((member) => {
        if (fixed.ids.has(member.playerId)) fixedGroupOf.set(member.playerId, index);
        if (kept.ids.has(member.playerId)) keptGroupOf.set(member.playerId, index);
      }),
    );
    const clubIds = new Set(active.filter((player) => player.clubPlayer).map((player) => player.id));
    const plan = groupPlan(division ?? {}, active.length, kept.perGroup, keep ? groupList.length : 0, clubIds.size);
    const seedGroupOf = seedGroups(seeds.length, plan.sizes, fixed.perGroup);
    // ADM-019 item 3: the share check reads what the confirmation already knows, the planned sizes and the players
    // this start keeps in a group; the rest of the division is drawn only when the start is confirmed.
    const placedClubPerGroup = plan.sizes.map(() => 0);
    for (const [playerId, group] of keptGroupOf) {
      if (clubIds.has(playerId) && group < placedClubPerGroup.length) placedClubPerGroup[group] += 1;
    }
    return {
      loading: on && (players.isPending || groups.isPending),
      failed: players.isError || groups.isError,
      retry: () => {
        void players.refetch();
        void groups.refetch();
      },
      players: active,
      absent,
      fixedIds: fixed.ids,
      fixedGroupOf,
      plan,
      seeds,
      seedGroupOf,
      noRoom: seedGroupOf.some((group) => group === null),
      redraw: redrawsGroups(seeds.length, groupList),
      keep,
      keptGroupOf,
      club: clubShareWarnings({ sizes: plan.sizes, clubCount: clubIds.size, placedClubPerGroup }),
    };
  }, [division, divisionId, on, picked, players, groups, divisions.data]);
}

