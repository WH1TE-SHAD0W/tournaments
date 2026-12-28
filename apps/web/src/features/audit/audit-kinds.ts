/**
 * The kinds of audit entry the server writes (`audit_entries.what`, ADM-005 AC1). The kind filter (ADM-005 AC2) is
 * an exact match on this list, so every value is written out here. Each kind has a Slovak label in
 * `locales/sk/audit.json` under `kind`, with `.` replaced by `_` (i18next reads dots as nesting).
 */
export const AUDIT_KINDS = [
  'database.export',
  'database.import',
  'division.create',
  'division.update',
  'division.merge',
  'division.split',
  'division.delete',
  'division.accept_split',
  'division.reassign_by_age',
  'division.update_stage',
  'division.start',
  'division.draw',
  'division.move_player',
  'division.bulk_move_players',
  'division.move_player_after_lock',
  'division.place_player',
  'division.swap_players',
  'division.pin_player',
  'division.unpin_player',
  'division.pin_group',
  'division.unpin_group',
  'division.lock_groups',
  'flag.raise',
  'flag.resolve',
  'match.start',
  'match.call',
  'match.uncall',
  'match.finish',
  'match.takeover',
  'match.walkover',
  'set.finish',
  'undo',
  'player.register',
  'player.add_admin',
  'player.edit',
  'player.club_player',
  'player.member_state',
  'player.arrived',
  'player.personal_link',
  'player.personal_link_show',
  'player.import',
  'player.accept',
  'player.merge',
  'player.withdraw',
  'queue.move',
  'queue.reorder',
  'queue.swap',
  'queue.swap_blocked_head',
  'sponsor.create',
  'sponsor.update',
  'sponsor.delete',
  'sponsor.reorder',
  'sponsor.logo_upload',
  'sponsor.logo_remove',
  'table.create',
  'table.update',
  'table.delete',
  'table.free_after_match',
  'table.release_match',
  'table.deal_queues',
  'tournament.update',
  'tournament.referee_pin_change',
  'tournament.referee_pin_show',
  'tournament.buffet_pin_change',
  'tournament.buffet_pin_show',
  'tournament.start',
  'tournament.complete',
] as const;

export type AuditKind = (typeof AUDIT_KINDS)[number];

/** The locale key of a kind: its dots become underscores. */
export const kindLocaleKey = (kind: string): string => kind.replace(/\./g, '_');

/** True for a kind this list names; an unknown kind (written by a later server) is shown with a fallback label. */
export const isAuditKind = (kind: string): kind is AuditKind =>
  (AUDIT_KINDS as readonly string[]).includes(kind);
