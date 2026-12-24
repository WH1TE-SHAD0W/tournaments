#!/bin/sh
# Back up one single-node stack's database: encrypted, to the private EU bucket (PLT-007, PRV-006 item 2).
#
#   sh compose/backup.sh <staging|production> [--env-file PATH] [--file PATH]
#
# The single-node path (compose/staging.yml, compose/production.yml, the fallback of the PLT-015 cluster). On event
# day cron runs it every 5 minutes (compose/backup.crontab). The work is done by
# compose/cluster/backup/backup-cluster.sh, the same script the cluster's tournaments-backup.timer runs; its header
# lists the steps, the .env settings and the exit codes:
#   0 dumped and uploaded (or skipped during a deploy), 1 nothing new was made, 2 the dump was made here but not
#   uploaded (alert).
# The dumps here stay in backups/periodic/<stack>-<UTC time>.dump next to the .env, so compose/restore.sh reads them.
# Cron appends what a run prints to backup.log next to the .env. Before each run this script keeps that log small
# (PLT-005 item 4): at most 2 files of 1 MB, backup.log and the older lines in backup.log.1. The log is emptied in
# place, not renamed, because cron already holds it open for this run; so a crontab line that is already installed
# needs no change. A log that cannot be made smaller never stops a backup.
# Until 21 Dec 2026 this script copied the dumps to another host with rsync; the bucket replaces that copy.

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
case ${1:-} in
  staging | production) ;;
  *) printf '%s backup: FAILED: the stack must be staging or production\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2; exit 1 ;;
esac

# 100 kB below 1 MB, so what this run adds still fits.
LOG_LIMIT=900000
LOG_KEEP=1000000

limit_log() {
  [ -f "$1" ] || return 0
  [ "$(wc -c <"$1")" -gt "$LOG_LIMIT" ] || return 0
  if tail -c "$LOG_KEEP" "$1" >"$1.1"; then
    : >"$1"
  fi
}

# The .env defaults to the same place as before: two folders above the clone's compose/. The last --env-file counts,
# as in backup-cluster.sh.
ENV_FILE="$SCRIPT_DIR/../../.env"
previous=''
for argument in "$@"; do
  if [ "$previous" = --env-file ]; then ENV_FILE=$argument; fi
  previous=$argument
done
# In a subshell: a log that cannot be emptied would otherwise end this script before the backup.
(limit_log "$(dirname -- "$ENV_FILE")/backup.log") 2>/dev/null || :

exec /bin/sh "$SCRIPT_DIR/cluster/backup/backup-cluster.sh" "$@"
