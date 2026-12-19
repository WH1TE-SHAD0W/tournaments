#!/bin/sh
# Bring back one backup of one stack's database (PLT-007 item 2, #748).
#
#   sh compose/restore.sh <staging|production> <backup file> [options]
#   sh compose/restore.sh <staging|production> --go-back <kept database> [options]
#
# Options:
#   --env-file PATH      the stack's .env (default ../../.env next to the clone)
#   --file PATH          another Compose file (tests)
#   --confirm STACK      replace a database that holds data without asking (type the stack's name)
#   --health-wait SECS   how long to wait for the app's health check (default 120)
#
# The backup file is one this project made for this stack: <stack>-<UTC time>.dump, mode 600, yours
# (compose/deploy.sh writes them to backups/, compose/backup.sh to backups/periodic/, next to the .env).
#
# In this order:
#   1. checks Docker, the .env (mode 600, yours, the right stack, DATABASE_URL naming POSTGRES_DB), the
#      Compose file (valid, no published port), the file and a recorded healthy tag; takes the same lock
#      as deploy.sh, so no deploy runs meanwhile; checks that Postgres runs.
#   2. if the database holds tables, asks you to type the stack's name (or takes --confirm STACK).
#   3. creates a new, empty database and restores the file into it in one transaction, stopping at the
#      first error. The site stays up. A failure removes only that new database: nothing else changed.
#   4. only then: stops the app, swaps the two databases by renaming them (one transaction), starts the
#      stack (the migrate container runs first), and waits for the app's health check.
#   5. keeps the old database as <name>_before_<time> and prints how to go back and how to remove it.
# --go-back swaps a kept database back in the same way (the current one is kept as <name>_undone_<time>).
#
# Errors show exit codes and object names only, never row values. Nothing here prints a secret.

set -eu

SCRIPT_PATH=$0
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

die() {
  printf 'restore: %s\n' "$*" >&2
  exit 1
}
say() { printf '%s\n' "$*" >&2; }

USAGE='usage: restore.sh <staging|production> <backup file> | --go-back <database> [--env-file PATH] [--confirm STACK]'
STACK=${1:-}
[ -n "$STACK" ] && [ $# -ge 2 ] || die "$USAGE"
shift
FILE=''
GO_BACK=''
if [ "$1" = --go-back ]; then
  [ $# -ge 2 ] || die '--go-back needs the name of a kept database'
  GO_BACK=$2
  shift 2
else
  FILE=$1
  shift
fi

ENV_FILE="$SCRIPT_DIR/../../.env"
COMPOSE_FILE=''
CONFIRM=''
HEALTH_WAIT=120
while [ $# -gt 0 ]; do
  case $1 in
    --env-file) [ $# -ge 2 ] || die '--env-file needs a path'; ENV_FILE=$2; shift 2 ;;
    --file) [ $# -ge 2 ] || die '--file needs a path'; COMPOSE_FILE=$2; shift 2 ;;
    --confirm) [ $# -ge 2 ] || die '--confirm needs the stack name'; CONFIRM=$2; shift 2 ;;
    --health-wait) [ $# -ge 2 ] || die '--health-wait needs a number'; HEALTH_WAIT=$2; shift 2 ;;
    *) die "unknown option: $1" ;;
  esac
done
case $HEALTH_WAIT in '' | *[!0-9]*) die '--health-wait must be a number of seconds' ;; esac

case $STACK in
  staging | production) ;;
  *) die 'the stack must be staging or production' ;;
esac
[ -n "$COMPOSE_FILE" ] || COMPOSE_FILE="$SCRIPT_DIR/$STACK.yml"
[ -f "$COMPOSE_FILE" ] || die "Compose file not found: $COMPOSE_FILE"
[ -f "$ENV_FILE" ] || die "the .env was not found: $ENV_FILE"
ENV_DIR=$(CDPATH= cd -- "$(dirname -- "$ENV_FILE")" && pwd)
ENV_FILE="$ENV_DIR/$(basename -- "$ENV_FILE")"
STATE_FILE="$ENV_DIR/.deploy-$STACK.tags"
LOCK_FILE="$ENV_DIR/.deploy-$STACK.lock"
PROJECT="tournaments-$STACK"

# ------------------------------------------------------------ 1. checks and lock

command -v docker >/dev/null 2>&1 || die 'docker is not installed'
docker info >/dev/null 2>&1 || die 'Docker does not answer'
docker compose version >/dev/null 2>&1 || die 'the Docker Compose plugin (v2) is not installed'

file_mode() { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1" 2>/dev/null; }
file_uid() { stat -c '%u' "$1" 2>/dev/null || stat -f '%u' "$1" 2>/dev/null; }

mode=$(file_mode "$ENV_FILE") || die 'cannot read the mode of the .env'
[ "$mode" = 600 ] || die ".env must have mode 600 (it has $mode)"
[ "$(file_uid "$ENV_FILE")" = "$(id -u)" ] || die '.env must belong to the user who runs this script'

env_value() {
  sed -n "s/^$1=//p" "$ENV_FILE" | head -n 1 | sed "s/^'\\(.*\\)'\$/\\1/"
}
[ "$(env_value STACK)" = "$STACK" ] || die "this .env was made for another stack, not '$STACK'"

LIVE=$(env_value POSTGRES_DB)
[ -n "$LIVE" ] || LIVE=tournaments
PG_USER=$(env_value POSTGRES_USER)
[ -n "$PG_USER" ] || PG_USER=tournaments
# Plain names only: they go into SQL as quoted identifiers, and a suffix must still fit in 63 bytes.
printf '%s\n' "$LIVE" | grep -Eq '^[a-z_][a-z0-9_]{0,35}$' || die 'POSTGRES_DB must be lower-case letters, digits and underscores (at most 36)'
printf '%s\n' "$PG_USER" | grep -Eq '^[a-z_][a-z0-9_]{0,62}$' || die 'POSTGRES_USER must be lower-case letters, digits and underscores'
# The app reads DATABASE_URL: it must name the database this script swaps.
url_db=$(env_value DATABASE_URL | sed -n 's|^postgres[a-z]*://[^/]*/\([^?]*\).*$|\1|p')
[ "$url_db" = "$LIVE" ] || die 'the database in DATABASE_URL is not POSTGRES_DB. Fix the .env first. Nothing was changed.'

if [ -n "$FILE" ]; then
  [ -f "$FILE" ] && [ ! -L "$FILE" ] || die "the backup file was not found (or is a link): $FILE"
  printf '%s\n' "$(basename -- "$FILE")" | grep -Eq "^$STACK-[0-9]{8}T[0-9]{6}Z\\.dump\$" ||
    die "the file is not a backup of $STACK (expected $STACK-<UTC time>.dump)"
  [ "$(file_mode "$FILE")" = 600 ] || die 'the backup file must have mode 600, as the backup scripts write it'
  [ "$(file_uid "$FILE")" = "$(id -u)" ] || die 'the backup file must belong to the user who runs this script'
  [ -s "$FILE" ] || die 'the backup file is empty'
else
  printf '%s\n' "$GO_BACK" | grep -Eq "^${LIVE}_(before|undone)_[0-9]{8}t[0-9]{6}z\$" ||
    die "--go-back takes a database this script kept: ${LIVE}_before_<time> or ${LIVE}_undone_<time>"
fi

LOCK_OWNED=0
LOCK_TMP="$LOCK_FILE.$$.tmp"
NEW_MADE=''
release_lock() {
  if [ -n "$NEW_MADE" ]; then
    say "Stopped before the swap: the new database $NEW_MADE is left over (empty or half restored; the site runs on the old one)."
    remove_hint "$NEW_MADE"
    NEW_MADE=''
  fi
  if [ "$LOCK_OWNED" = 1 ]; then
    rm -f "$LOCK_FILE"
    LOCK_OWNED=0
  fi
  rm -f "$LOCK_TMP" 2>/dev/null || true
}
trap release_lock EXIT
trap 'release_lock; exit 130' INT
trap 'release_lock; exit 143' TERM
trap 'release_lock; exit 129' HUP

# The same lock as deploy.sh (compose/backup.sh skips its run while it is held).
printf '%s\n' "$$" >"$LOCK_TMP"
if ! ln "$LOCK_TMP" "$LOCK_FILE" 2>/dev/null; then
  other=$(cat "$LOCK_FILE" 2>/dev/null || true)
  if [ -n "$other" ] && kill -0 "$other" 2>/dev/null; then
    die "a deploy or restore of $STACK is running (process $other). Wait until it ends."
  fi
  rm -f "$LOCK_FILE"
  ln "$LOCK_TMP" "$LOCK_FILE" 2>/dev/null || die "a deploy or restore of $STACK just started."
fi
LOCK_OWNED=1
rm -f "$LOCK_TMP"

TAG=$([ -f "$STATE_FILE" ] && sed -n 's/^healthy=//p' "$STATE_FILE" | head -n 1 || true)
[ -n "$TAG" ] || die "no healthy tag is recorded for $STACK: deploy it first with deploy.sh"
case $TAG in -* | *[!A-Za-z0-9_.-]*) die 'the recorded tag is not valid' ;; esac

UNSET_ARGS='-u APP_IMAGE -u COMPOSE_PROJECT_NAME -u COMPOSE_FILE -u COMPOSE_PROFILES -u COMPOSE_ENV_FILES'
for name in $(sed -n 's/^\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$ENV_FILE"); do
  [ "$name" = IMAGE_TAG ] || UNSET_ARGS="$UNSET_ARGS -u $name"
done
IMAGE_TAG=$TAG
export IMAGE_TAG
# shellcheck disable=SC2086
dc() { env $UNSET_ARGS docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }

dc config --quiet >/dev/null 2>&1 || die 'the Compose file is not valid with this .env. Nothing was changed.'
if dc config 2>/dev/null | grep -q 'published:'; then
  die 'the Compose file publishes a port. No stack may open an inbound port (PLT-008 item 5). Nothing was changed.'
fi

running=$(dc ps --status running --services 2>/dev/null || true)
printf '%s\n' "$running" | grep -qx postgres || die "the database of $STACK is not running. Start it first (deploy.sh). Nothing was changed."

# One SQL command in database $1; prints only the result, never the server's message (it may quote rows).
sql() { dc exec -T postgres psql -X -q -t -A -v ON_ERROR_STOP=1 -U "$PG_USER" -d "$1" -c "$2" 2>/dev/null; }
db_exists() { [ "$(sql postgres "SELECT 1 FROM pg_database WHERE datname = '$1'")" = 1 ]; }

wait_healthy() { # service seconds
  _id=$(dc ps -q "$1" 2>/dev/null | head -n 1)
  [ -n "$_id" ] || return 1
  _waited=0
  while :; do
    _status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$_id" 2>/dev/null || echo gone)
    [ "$_status" = healthy ] && return 0
    [ "$_waited" -lt "$2" ] || return 1
    sleep 1
    _waited=$((_waited + 1))
  done
}

db_exists "$LIVE" || die "the database $LIVE does not exist. Nothing was changed."
STAMP=$(date -u +%Y%m%dt%H%M%Sz)

# ------------------------------------------------------------ 2. confirmation

tables=$(sql "$LIVE" "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')") ||
  die "cannot read the database $LIVE (psql exit code $?). Nothing was changed."
if [ "$tables" != 0 ]; then
  if [ "$CONFIRM" != "$STACK" ]; then
    [ -z "$CONFIRM" ] || die "--confirm must be the stack's name ($STACK). Nothing was changed."
    [ -t 0 ] || die "the database $LIVE holds $tables tables. Add --confirm $STACK to replace it. Nothing was changed."
    say "The database $LIVE of $STACK holds $tables tables. It will be replaced and kept under another name."
    printf 'Type %s to go on: ' "$STACK" >&2
    read -r answer || answer=''
    [ "$answer" = "$STACK" ] || die 'not confirmed. Nothing was changed.'
  fi
fi

# ------------------------------------------------------------ 3. restore into a new database

swap() { # incoming kept-name
  say "Stopping the app..."
  dc stop app >/dev/null 2>&1 || die "the app did not stop (exit code $?). Nothing was swapped; start it with: sh $SCRIPT_DIR/deploy.sh $STACK $TAG --skip-backup --env-file $ENV_FILE"
  # Close every other connection to the two databases (a backup's pg_dump, a psql), then rename both in one transaction.
  sql postgres "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname IN ('$LIVE', '$1') AND pid <> pg_backend_pid()" >/dev/null || true
  rc=0
  sql postgres "BEGIN; ALTER DATABASE \"$LIVE\" RENAME TO \"$2\"; ALTER DATABASE \"$1\" RENAME TO \"$LIVE\"; COMMIT;" >/dev/null || rc=$?
  if [ "$rc" != 0 ]; then
    say "The swap failed (psql exit code $rc). Both databases keep their names; starting the app again on $LIVE..."
    up=0
    dc up -d >/dev/null 2>&1 || up=$?
    if [ "$up" = 0 ] && wait_healthy app "$HEALTH_WAIT"; then
      say 'The app runs again on the database before.'
    else
      say "The app did not come back (docker compose up exit code $up). Start it with: sh $SCRIPT_DIR/deploy.sh $STACK $TAG --skip-backup --env-file $ENV_FILE"
    fi
    NEW_MADE=''
    # A restored copy is left over; a database kept for going back stays as it is.
    [ -n "$GO_BACK" ] || remove_hint "$1"
    die 'nothing was swapped.'
  fi
  NEW_MADE=''
  say "Swapped: $LIVE is now the restored data; the one before is kept as $2."
  say 'Starting the stack (the migrate container runs first)...'
  up=0
  dc up -d >/dev/null 2>&1 || up=$?
  why=''
  if [ "$up" != 0 ]; then
    why="docker compose up failed (exit code $up)"
  elif ! wait_healthy app "$HEALTH_WAIT"; then
    why="the app was not healthy within $HEALTH_WAIT seconds"
  fi
  if [ -n "$why" ]; then
    say ''
    say "RESTORE FAILED: $why on the restored database."
    say 'Go back to the database before with:'
    say "  sh $SCRIPT_PATH $STACK --go-back $2 --env-file $ENV_FILE --confirm $STACK"
    exit 1
  fi
}

remove_hint() {
  say "Remove $1 once you are sure you do not need it (it holds personal data):"
  say "  docker compose -p $PROJECT --env-file $ENV_FILE -f $COMPOSE_FILE exec postgres dropdb -U $PG_USER $1"
}

if [ -n "$GO_BACK" ]; then
  db_exists "$GO_BACK" || die "there is no database $GO_BACK. Nothing was changed."
  KEPT="${LIVE}_undone_$STAMP"
  db_exists "$KEPT" && die "$KEPT already exists. Wait a second and try again."
  swap "$GO_BACK" "$KEPT"
  say "Went back: $LIVE is the database that was kept as $GO_BACK. The one before is kept as $KEPT."
  remove_hint "$KEPT"
  exit 0
fi

NEW="${LIVE}_restore_$STAMP"
KEPT="${LIVE}_before_$STAMP"
for name in "$NEW" "$KEPT"; do
  db_exists "$name" && die "$name already exists. Wait a second and try again. Nothing was changed."
done

dc exec -T postgres pg_restore --list <"$FILE" >/dev/null 2>&1 || die "the file cannot be read as a backup (pg_restore --list exit code $?). Nothing was changed."

sql postgres "CREATE DATABASE \"$NEW\" OWNER \"$PG_USER\"" >/dev/null || die "could not create the database $NEW (psql exit code $?). Nothing was changed."
NEW_MADE=$NEW
say "Restoring into the new database $NEW (the site stays up)..."
rc=0
dc exec -T postgres pg_restore --exit-on-error --single-transaction --no-owner -U "$PG_USER" -d "$NEW" <"$FILE" >/dev/null 2>&1 || rc=$?
restored=0
[ "$rc" != 0 ] || restored=$(sql "$NEW" "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')" || echo 0)
if [ "$rc" != 0 ] || [ "$restored" = 0 ]; then
  NEW_MADE=''
  sql postgres "DROP DATABASE IF EXISTS \"$NEW\"" >/dev/null || say "The new database $NEW could not be removed; it is empty and unused."
  [ "$rc" = 0 ] && die "the backup restored no tables. The site still runs on $LIVE, unchanged."
  die "the restore failed (pg_restore exit code $rc). The site still runs on $LIVE, unchanged."
fi
say "Restored $restored tables into $NEW."

# ------------------------------------------------------------ 4. swap and start

swap "$NEW" "$KEPT"

# ------------------------------------------------------------ 5. done

say ''
say "Restored $STACK from $(basename -- "$FILE"). The app is healthy."
say "The database before is kept as $KEPT. Go back to it with:"
say "  sh $SCRIPT_PATH $STACK --go-back $KEPT --env-file $ENV_FILE --confirm $STACK"
remove_hint "$KEPT"
say ''
say 'IMPORTANT: this restore brought back every player and every detail deleted since the backup was taken'
say '(a "delete this player" or the removal of age, sex, phone and email). Repeat those deletions now.'
