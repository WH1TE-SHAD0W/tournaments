import { Activity, Braces, ClipboardList, DatabaseBackup, FileSpreadsheet, Flag, LayoutDashboard, ListChecks, ScanSearch, Settings2, Trophy, UserCheck, Users, type LucideIcon } from 'lucide-react';

/** The sections of one chosen tournament (ADM-011 item 3): each lives under `/admin/t/<id>/<section>` (item 8). */
export type TournamentSectionId = 'setup' | 'divisions' | 'players' | 'detections' | 'groups' | 'bracket' | 'control' | 'issues' | 'audit' | 'export';

/** The sections that are not about one tournament: the tournament list (ADM-011 item 1), the approvals (ADM-010) and the database (ADM-023). */
export type PlatformSectionId = 'tournaments' | 'accounts' | 'system';

export type AdminSectionId = TournamentSectionId | PlatformSectionId;

export interface TournamentSection {
  id: TournamentSectionId;
  icon: LucideIcon;
}

export interface PlatformSection {
  id: PlatformSectionId;
  path: '/admin' | '/admin/accounts' | '/admin/system';
  icon: LucideIcon;
  /** Shown in the navigation only to a platform admin (ADM-010 item 3); the server refuses anyone else (`403`). */
  platformAdminOnly?: boolean;
}

/**
 * A chosen tournament's sections, in the prototype's order (admin-console.tsx, `navItems`).
 *
 * TO ADD A SCREEN to a section: replace `<SectionPlaceholder id="..." />` in that section's route file
 * `routes/admin.t.$tournamentId.<id>.tsx` with your component (it renders inside the guarded frame).
 * TO ADD A NEW SECTION: add one entry here, its texts under `console.sections.<id>` in `locales/sk/admin.json`
 * (label, eyebrow, title, description), and a route file `routes/admin.t.$tournamentId.<id>.tsx`; the sidebar and
 * the phone navigation pick the entry up from this list.
 */
export const TOURNAMENT_SECTIONS: readonly TournamentSection[] = [
  { id: 'setup', icon: Settings2 },
  { id: 'divisions', icon: Braces },
  { id: 'players', icon: Users },
  { id: 'detections', icon: ScanSearch },
  { id: 'groups', icon: LayoutDashboard },
  { id: 'bracket', icon: Trophy },
  { id: 'control', icon: Activity },
  { id: 'issues', icon: Flag },
  { id: 'audit', icon: ClipboardList },
  { id: 'export', icon: FileSpreadsheet },
];

/** The console's own sections, shown when no tournament is chosen. */
export const PLATFORM_SECTIONS: readonly PlatformSection[] = [
  { id: 'tournaments', path: '/admin', icon: ListChecks },
  { id: 'accounts', path: '/admin/accounts', icon: UserCheck, platformAdminOnly: true },
  { id: 'system', path: '/admin/system', icon: DatabaseBackup, platformAdminOnly: true },
];

/** The address of a chosen tournament's section (ADM-011 item 8: the choice is kept in the URL only). */
export function tournamentSectionPath(tournamentId: string, section: TournamentSectionId): string {
  return `/admin/t/${encodeURIComponent(tournamentId)}/${section}`;
}
