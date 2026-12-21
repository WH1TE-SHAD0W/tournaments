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
# Until 21 Dec 2026 this script copied the dumps to another host with rsync; the bucket replaces that copy.

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
case ${1:-} in
  staging | production) ;;
  *) printf '%s backup: FAILED: the stack must be staging or production\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2; exit 1 ;;
esac
# The .env defaults to the same place as before: two folders above the clone's compose/.
exec /bin/sh "$SCRIPT_DIR/cluster/backup/backup-cluster.sh" "$@"
