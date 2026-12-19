#!/bin/sh
# Back up one stack's database and copy the dump to the backup host (PLT-007 item 1).
#
#   sh compose/backup.sh <staging|production> [--env-file PATH] [--file PATH]
#
# One run makes one dump. On event day cron runs it every 15 minutes (compose/backup.crontab).
#
# In this order:
#   1. checks Docker and the .env (mode 600, owned by you, the right stack, BACKUP_REMOTE set);
#      takes its own lock, so two runs never overlap. While compose/deploy.sh holds its lock, the
#      run is skipped: the deploy takes its own backup.
#   2. dumps the running database (pg_dump, custom format) to backups/periodic/<stack>-<UTC time>.dump
#      next to the .env, mode 600, and checks it with pg_restore --list. It never starts the database.
#   3. keeps the newest BACKUP_KEEP dumps of this stack (default 96: 24 hours) and deletes older ones.
#   4. copies the folder to BACKUP_REMOTE with rsync over SSH. Once this VM holds BACKUP_KEEP dumps,
#      the backup host holds exactly the same dumps of this stack: a dump rotated out here is deleted
#      there too. With fewer here (a new or rebuilt VM, a lost folder) nothing is deleted there, so an
#      empty folder here can never empty the backup host. Other files there always stay.
#
# Settings in the .env (only names here; the values live on the VM):
#   BACKUP_REMOTE       user@host:/absolute/folder on another host of the cluster (required)
#   BACKUP_KEEP         how many dumps of this stack to keep, 1 to 2000 (default 96)
#   BACKUP_SSH_KEY      private key file for the copy (default backup_ed25519 next to the .env)
#   BACKUP_KNOWN_HOSTS  the backup host's pinned key (default backup_known_hosts next to the .env)
#
# Every dump holds personal data (PRV-003, PRV-004): both folders must stay private.
# Exit codes: 0 dumped and copied (or skipped during a deploy), 1 nothing new was made,
# 2 the dump was made here but not copied. Nothing here prints a secret, a host name or a row value.

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

stamp_now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
die() {
  printf '%s backup: FAILED: %s\n' "$(stamp_now)" "$*" >&2
  exit 1
}
say() { printf '%s backup: %s\n' "$(stamp_now)" "$*" >&2; }

STACK=${1:-}
[ -n "$STACK" ] || die 'usage: backup.sh <staging|production> [--env-file PATH] [--file PATH]'
shift

ENV_FILE="$SCRIPT_DIR/../../.env"
COMPOSE_FILE=''
while [ $# -gt 0 ]; do
  case $1 in
    --env-file) [ $# -ge 2 ] || die '--env-file needs a path'; ENV_FILE=$2; shift 2 ;;
    --file) [ $# -ge 2 ] || die '--file needs a path'; COMPOSE_FILE=$2; shift 2 ;;
    *) die "unknown option: $1" ;;
  esac
done

case $STACK in
  staging | production) ;;
  *) die 'the stack must be staging or production' ;;
esac
[ -n "$COMPOSE_FILE" ] || COMPOSE_FILE="$SCRIPT_DIR/$STACK.yml"
[ -f "$COMPOSE_FILE" ] || die "Compose file not found: $COMPOSE_FILE"
[ -f "$ENV_FILE" ] || die "the .env was not found: $ENV_FILE"
ENV_DIR=$(CDPATH= cd -- "$(dirname -- "$ENV_FILE")" && pwd)
ENV_FILE="$ENV_DIR/$(basename -- "$ENV_FILE")"
LOCK_FILE="$ENV_DIR/.backup-$STACK.lock"
DEPLOY_LOCK="$ENV_DIR/.deploy-$STACK.lock"
DUMP_DIR="$ENV_DIR/backups/periodic"
PROJECT="tournaments-$STACK"

# ------------------------------------------------------------ 1. checks and lock

command -v docker >/dev/null 2>&1 || die 'docker is not installed'
command -v rsync >/dev/null 2>&1 || die 'rsync is not installed'
command -v ssh >/dev/null 2>&1 || die 'ssh is not installed'
docker info >/dev/null 2>&1 || die 'Docker does not answer'

file_mode() { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1" 2>/dev/null; }
file_uid() { stat -c '%u' "$1" 2>/dev/null || stat -f '%u' "$1" 2>/dev/null; }

mode=$(file_mode "$ENV_FILE") || die 'cannot read the mode of the .env'
[ "$mode" = 600 ] || die ".env must have mode 600 (it has $mode)"
[ "$(file_uid "$ENV_FILE")" = "$(id -u)" ] || die '.env must belong to the user who runs this script'

# value of NAME in the .env (strips one pair of single quotes); prints nothing else
env_value() {
  sed -n "s/^$1=//p" "$ENV_FILE" | head -n 1 | sed "s/^'\\(.*\\)'\$/\\1/"
}

[ "$(env_value STACK)" = "$STACK" ] || die "this .env was made for another stack, not '$STACK'"

REMOTE=$(env_value BACKUP_REMOTE)
[ -n "$REMOTE" ] || die 'BACKUP_REMOTE is not set in the .env (user@host:/folder on the backup host)'
# user@host:/absolute/folder, nothing that ssh or rsync could read as an option or a second path
printf '%s\n' "$REMOTE" | grep -Eq '^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:/[A-Za-z0-9._-][A-Za-z0-9._/-]*$' ||
  die 'BACKUP_REMOTE must look like user@host:/absolute/folder (letters, digits, dot, dash, underscore, slash)'
case $REMOTE in -* | *@-* | *..*) die 'BACKUP_REMOTE must look like user@host:/absolute/folder' ;; esac
REMOTE=${REMOTE%/}

KEEP=$(env_value BACKUP_KEEP)
[ -n "$KEEP" ] || KEEP=96
case $KEEP in '' | *[!0-9]*) die 'BACKUP_KEEP must be a whole number' ;; esac
[ "$KEEP" -ge 1 ] && [ "$KEEP" -le 2000 ] || die 'BACKUP_KEEP must be between 1 and 2000'

SSH_KEY=$(env_value BACKUP_SSH_KEY)
[ -n "$SSH_KEY" ] || SSH_KEY="$ENV_DIR/backup_ed25519"
KNOWN_HOSTS=$(env_value BACKUP_KNOWN_HOSTS)
[ -n "$KNOWN_HOSTS" ] || KNOWN_HOSTS="$ENV_DIR/backup_known_hosts"
for path in "$SSH_KEY" "$KNOWN_HOSTS"; do
  case $path in
    /*) ;;
    *) die 'BACKUP_SSH_KEY and BACKUP_KNOWN_HOSTS must be absolute paths' ;;
  esac
  case $path in *[!A-Za-z0-9._/-]*) die 'BACKUP_SSH_KEY and BACKUP_KNOWN_HOSTS may hold only letters, digits, dot, dash, underscore and slash' ;; esac
done
[ -f "$SSH_KEY" ] || die "the SSH key for the backup host was not found: $SSH_KEY"
[ "$(file_mode "$SSH_KEY")" = 600 ] || die "the SSH key must have mode 600: $SSH_KEY"
[ -s "$KNOWN_HOSTS" ] || die "the backup host's pinned key was not found or is empty: $KNOWN_HOSTS"
case $(file_mode "$KNOWN_HOSTS") in
  400 | 600 | 444 | 644) ;;
  *) die "the backup host's pinned key may be writable only by you (mode 600 or 644): $KNOWN_HOSTS" ;;
esac
[ "$(file_uid "$KNOWN_HOSTS")" = "$(id -u)" ] || die "the backup host's pinned key must belong to you: $KNOWN_HOSTS"

LOCK_OWNED=0
LOCK_TMP="$LOCK_FILE.$$.tmp"
release_lock() {
  if [ "$LOCK_OWNED" = 1 ]; then
    rm -f "$LOCK_FILE"
    LOCK_OWNED=0
  fi
  rm -f "$LOCK_TMP" 2>/dev/null || true
  [ -z "${DUMP_TMP:-}" ] || rm -f "$DUMP_TMP" 2>/dev/null || true
}
trap release_lock EXIT
trap 'release_lock; exit 130' INT
trap 'release_lock; exit 143' TERM
trap 'release_lock; exit 129' HUP

# Same lock scheme as deploy.sh: the process number under a temporary name, linked in one step.
printf '%s\n' "$$" >"$LOCK_TMP"
if ! ln "$LOCK_TMP" "$LOCK_FILE" 2>/dev/null; then
  other=$(cat "$LOCK_FILE" 2>/dev/null || true)
  if [ -n "$other" ] && kill -0 "$other" 2>/dev/null; then
    die "another backup of $STACK is running (process $other)"
  fi
  rm -f "$LOCK_FILE"
  ln "$LOCK_TMP" "$LOCK_FILE" 2>/dev/null || die "another backup of $STACK just started"
fi
LOCK_OWNED=1
rm -f "$LOCK_TMP"

deployer=$(cat "$DEPLOY_LOCK" 2>/dev/null || true)
if [ -n "$deployer" ] && kill -0 "$deployer" 2>/dev/null; then
  say "skipped: a deploy of $STACK is running and takes its own backup"
  exit 0
fi

# Compose runs with every name the .env sets removed from its environment (as in deploy.sh).
UNSET_ARGS='-u APP_IMAGE -u COMPOSE_PROJECT_NAME -u COMPOSE_FILE -u COMPOSE_PROFILES -u COMPOSE_ENV_FILES'
for name in $(sed -n 's/^\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$ENV_FILE"); do
  UNSET_ARGS="$UNSET_ARGS -u $name"
done
# The tag does not matter for a backup, but Compose insists on it.
IMAGE_TAG=${IMAGE_TAG:-backup}
export IMAGE_TAG
# shellcheck disable=SC2086
dc() { env $UNSET_ARGS docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }

running=$(dc ps --status running --services 2>/dev/null || true)
printf '%s\n' "$running" | grep -qx postgres || die "the database of $STACK is not running. Nothing was dumped."

# ------------------------------------------------------------ 2. dump

(umask 077 && mkdir -p "$DUMP_DIR")
chmod 700 "$DUMP_DIR"
rm -f "$DUMP_DIR"/.partial-"$STACK"-*.tmp
stamp=$(date -u +%Y%m%dT%H%M%SZ)
NAME="$STACK-$stamp.dump"
FINAL="$DUMP_DIR/$NAME"
[ ! -e "$FINAL" ] || die "a dump with this time already exists: $NAME"
DUMP_TMP="$DUMP_DIR/.partial-$STACK-$stamp.tmp"

# No pipe: the exit code is pg_dump's own.
if ! (umask 077 && dc exec -T postgres sh -c 'pg_dump --format=custom --no-password -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >"$DUMP_TMP"); then
  die 'pg_dump gave an error. Nothing was dumped; the older dumps are unchanged.'
fi
[ -s "$DUMP_TMP" ] || die 'pg_dump wrote nothing. Nothing was dumped; the older dumps are unchanged.'
if ! dc exec -T postgres pg_restore --list <"$DUMP_TMP" >/dev/null 2>&1; then
  die 'the dump cannot be read back (pg_restore --list failed). Nothing was kept; the older dumps are unchanged.'
fi
chmod 600 "$DUMP_TMP"
mv -f "$DUMP_TMP" "$FINAL"
DUMP_TMP=''
size=$(wc -c <"$FINAL" | tr -d ' ')

# ------------------------------------------------------------ 3. rotate

ls -1 "$DUMP_DIR" | grep -E "^$STACK-[0-9]{8}T[0-9]{6}Z\\.dump\$" | sort -r | tail -n +"$((KEEP + 1))" | while read -r old; do
  rm -f -- "$DUMP_DIR/$old"
done
kept=$(ls -1 "$DUMP_DIR" | grep -Ec "^$STACK-[0-9]{8}T[0-9]{6}Z\\.dump\$" || true)

# ------------------------------------------------------------ 4. copy

# Only files named <stack>-<time>.dump are sent or deleted there; anything else is left alone.
# Deletions are mirrored only once the rotation here is full (see the header, step 4).
DELETE=''
[ "$kept" -lt "$KEEP" ] || DELETE='--delete'
code=0
# shellcheck disable=SC2086
rsync -rt $DELETE --chmod=D700,F600 \
  --include="$STACK-*.dump" --exclude='*' \
  -e "ssh -i $SSH_KEY -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$KNOWN_HOSTS -o ConnectTimeout=20" \
  "$DUMP_DIR/" "$REMOTE/" >/dev/null 2>&1 || code=$?
if [ "$code" = 0 ]; then
  say "ok: $NAME ($size bytes), $kept kept, copied to the backup host"
  exit 0
fi
printf '%s backup: NOT COPIED: %s (%s bytes) was made here, but rsync to the backup host failed (exit code %s). The next run tries again.\n' \
  "$(stamp_now)" "$NAME" "$size" "$code" >&2
exit 2
