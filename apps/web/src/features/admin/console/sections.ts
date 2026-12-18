import { Activity, Braces, ClipboardList, FileSpreadsheet, Flag, LayoutDashboard, Settings2, Trophy, UserCheck, Users, type LucideIcon } from 'lucide-react';

export type AdminSectionId =
  | 'setup'
  | 'divisions'
  | 'players'
  | 'groups'
  | 'bracket'
  | 'control'
  | 'issues'
  | 'audit'
  | 'export'
  | 'accounts';

export interface AdminSection {
  id: AdminSectionId;
  /** Route of the section; the route file is `routes/admin.<id>.tsx`. */
  path: `/admin/${AdminSectionId}`;
  icon: LucideIcon;
  /** Shown in the navigation only to a platform admin (ADM-010 item 3); the server refuses anyone else (`403`). */
  platformAdminOnly?: boolean;
}

/**
 * The console's sections, in the prototype's order (admin-console.tsx, `navItems`).
 *
 * TO ADD A SCREEN to a section: replace `<SectionPlaceholder id="..." />` in that section's route file
 * `routes/admin.<id>.tsx` with your component (it renders inside the guarded frame).
 * TO ADD A NEW SECTION: add one entry here, its texts under `console.sections.<id>` in `locales/sk/admin.json`
 * (label, eyebrow, title, description), and a route file `routes/admin.<id>.tsx`; the sidebar and the phone
 * navigation pick the entry up from this list.
 */
export const ADMIN_SECTIONS: readonly AdminSection[] = [
  { id: 'setup', path: '/admin/setup', icon: Settings2 },
  { id: 'divisions', path: '/admin/divisions', icon: Braces },
  { id: 'players', path: '/admin/players', icon: Users },
  { id: 'groups', path: '/admin/groups', icon: LayoutDashboard },
  { id: 'bracket', path: '/admin/bracket', icon: Trophy },
  { id: 'control', path: '/admin/control', icon: Activity },
  { id: 'issues', path: '/admin/issues', icon: Flag },
  { id: 'audit', path: '/admin/audit', icon: ClipboardList },
  { id: 'export', path: '/admin/export', icon: FileSpreadsheet },
  { id: 'accounts', path: '/admin/accounts', icon: UserCheck, platformAdminOnly: true },
];
