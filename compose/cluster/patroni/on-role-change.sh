#!/bin/sh
# compose/cluster/patroni/on-role-change.sh — Patroni's on_role_change callback (PLT-015 item 7).
#
#   on-role-change.sh <action> <role> <scope>      (arguments added by Patroni)
#
# When this node becomes the leader, every table's event sequence number is raised by 1000, so open
# screens see a gap and reload (LIV-005 item 2) instead of ignoring new events as already seen
# (LIV-005 item 1). The sequence only ever grows, so it stays monotonic across a failover (LIV-003).
# This is a data change, not a migration.
#
# - Any other role (replica, demoted, ...) is ignored.
# - Idempotent per promotion: a promotion starts a new Postgres timeline; the timeline already bumped
#   is kept in a marker file on the data volume, and a second call on the same timeline does nothing.
# - Logs exactly one line, with no personal data, and always exits 0, so Patroni is never blocked.
#
# Patroni runs callbacks asynchronously, so a write can reach the new leader a moment before the
# bump. Raising by a fixed step keeps the sequence monotonic either way; a screen that missed the gap
# then sees it on the next event.

ROLE=${2:-}
MARKER=${EVENT_SEQ_MARKER:-/var/lib/postgresql/data/event-seq-bumped-timeline}
STEP=1000

log() {
  printf 'on-role-change: %s\n' "$*" >&2
  exit 0
}

case $ROLE in
  primary | master) ;;
  *) log "role ${ROLE:-none}: nothing to do" ;;
esac

export PGHOST=/var/run/postgresql PGUSER=postgres PGDATABASE=tournaments PGCONNECT_TIMEOUT=3
export PGOPTIONS='-c statement_timeout=5000 -c lock_timeout=3000'

q() { timeout 10 psql -X -q -A -t -v ON_ERROR_STOP=1 -c "$1" 2>/dev/null; }

# The callback can arrive while the promotion is still finishing; wait up to 30 s for it.
timeline=''
i=0
while [ "$i" -lt 60 ]; do
  timeline=$(q "SELECT substr(pg_walfile_name(pg_current_wal_lsn()), 1, 8) WHERE NOT pg_is_in_recovery()") || timeline=''
  [ -n "$timeline" ] && break
  i=$((i + 1))
  sleep 0.5
done
[ -n "$timeline" ] || log 'primary: the database is not writable yet or not reachable; event_seq not raised'

if [ -r "$MARKER" ] && [ "$(cat "$MARKER" 2>/dev/null)" = "$timeline" ]; then
  log "primary: timeline $timeline already raised; nothing to do"
fi

if [ "$(q "SELECT to_regclass('public.tables') IS NOT NULL")" != t ]; then
  log 'primary: no tables table yet (before the first migration); nothing to raise'
fi

if count=$(q "WITH u AS (UPDATE tables SET event_seq = event_seq + $STEP RETURNING 1) SELECT count(*) FROM u"); then
  # The group's 2>/dev/null also hides the shell's own error when the redirection fails (one line only).
  { printf '%s\n' "$timeline" >"$MARKER.tmp" && mv -f "$MARKER.tmp" "$MARKER"; } 2>/dev/null
  log "primary: timeline $timeline, event_seq raised by $STEP on $count tables"
fi
log "primary: timeline $timeline, raising event_seq failed; screens resync on their next gap"
