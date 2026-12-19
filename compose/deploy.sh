#!/bin/sh
# Check and deploy one image tag of one stack (PLT-008 items 2 to 5).
#
#   sh compose/deploy.sh <staging|production> <image-tag|previous> [options]
#
# Options:
#   --env-file PATH      the .env made by init-env.sh (default ../../.env next to the clone)
#   --file PATH          another Compose file (tests)
#   --skip-backup        only when going back to a tag this script recorded
#   --health-wait SECS   how long to wait for the app's health check (default 120)
#
# Update the clone first (git -C <repo> pull), so the Compose files match the tag you deploy.
#
# In this order:
#   1. checks Docker, the .env (mode 600, the right stack, no placeholder) and the Compose file
#      (valid, no published port); takes a lock so two deploys cannot run at once
#   2. shows which image will run
#   3. backs up the database (custom format, checked with pg_restore --list); a failed backup
#      stops the deploy. Skipped only on a first deploy, when no data volume and no tag file exist.
#   4. pulls migrate and app, runs the one-off migrate container, starts the stack
#   5. waits for the app's health check
#   6. records the tag as healthy and prints the exact command that goes back
# After step 3 starts changing things, any failure prints the status, the last log lines and the
# exact way back to the last healthy tag.
#
# `previous` means the last healthy tag: after a failed deploy, the tag that ran before it; after a
# good deploy, the tag before that one. Nothing here prints a secret. Nothing opens a port.

set -eu

SCRIPT_PATH=$0
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

die() {
  printf 'deploy: %s\n' "$*" >&2
  exit 1
}
say() { printf '%s\n' "$*" >&2; }

STACK=${1:-}
WANTED=${2:-}
[ -n "$STACK" ] && [ -n "$WANTED" ] || die 'usage: deploy.sh <staging|production> <image-tag|previous> [--env-file PATH] [--skip-backup]'
shift 2

ENV_FILE="$SCRIPT_DIR/../../.env"
COMPOSE_FILE=''
SKIP_BACKUP=0
HEALTH_WAIT=120
while [ $# -gt 0 ]; do
  case $1 in
    --env-file) [ $# -ge 2 ] || die '--env-file needs a path'; ENV_FILE=$2; shift 2 ;;
    --file) [ $# -ge 2 ] || die '--file needs a path'; COMPOSE_FILE=$2; shift 2 ;;
    --health-wait) [ $# -ge 2 ] || die '--health-wait needs a number'; HEALTH_WAIT=$2; shift 2 ;;
    --skip-backup) SKIP_BACKUP=1; shift ;;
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
[ -f "$ENV_FILE" ] || die "the .env was not found: $ENV_FILE (create it with init-env.sh)"
ENV_DIR=$(CDPATH= cd -- "$(dirname -- "$ENV_FILE")" && pwd)
ENV_FILE="$ENV_DIR/$(basename -- "$ENV_FILE")"
STATE_FILE="$ENV_DIR/.deploy-$STACK.tags"
LOCK_FILE="$ENV_DIR/.deploy-$STACK.lock"
PROJECT="tournaments-$STACK"

# ------------------------------------------------------------ 1. Docker, lock, .env

command -v docker >/dev/null 2>&1 || die 'docker is not installed'
docker info >/dev/null 2>&1 || die 'Docker does not answer. Is the Docker service running, and may you use it (are you in the docker group)?'
docker compose version >/dev/null 2>&1 || die 'the Docker Compose plugin (v2) is not installed'

LOCK_OWNED=0
release_lock() {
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

# The lock is a file that holds the process number. It is written under a temporary name and then
# linked to the lock name in one step, so the lock never exists without its process number.
LOCK_TMP="$LOCK_FILE.$$.tmp"
printf '%s\n' "$$" >"$LOCK_TMP"
if ! ln "$LOCK_TMP" "$LOCK_FILE" 2>/dev/null; then
  other=$(cat "$LOCK_FILE" 2>/dev/null || true)
  if [ -n "$other" ] && kill -0 "$other" 2>/dev/null; then
    die "another deploy of $STACK is running (process $other). Wait until it ends."
  fi
  # The process that made the lock is gone: the lock is old.
  rm -f "$LOCK_FILE"
  ln "$LOCK_TMP" "$LOCK_FILE" 2>/dev/null || die "another deploy of $STACK just started."
fi
LOCK_OWNED=1
rm -f "$LOCK_TMP"

# mode and owner of a file, without printing anything but the answer
file_mode() { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1" 2>/dev/null; }
file_uid() { stat -c '%u' "$1" 2>/dev/null || stat -f '%u' "$1" 2>/dev/null; }

mode=$(file_mode "$ENV_FILE") || die 'cannot read the mode of the .env'
[ "$mode" = 600 ] || die ".env must have mode 600 (it has $mode). Run: chmod 600 $ENV_FILE"
[ "$(file_uid "$ENV_FILE")" = "$(id -u)" ] || die '.env must belong to the user who runs this script'

# value of NAME in the .env (strips one pair of single quotes); prints nothing else
env_value() {
  sed -n "s/^$1=//p" "$ENV_FILE" | head -n 1 | sed "s/^'\\(.*\\)'\$/\\1/"
}
need_long() {
  v=$(env_value "$1")
  [ "${#v}" -ge 32 ] || die "$1 in the .env is missing or shorter than 32 characters"
}

[ "$(env_value STACK)" = "$STACK" ] || die "this .env was made for the stack '$(env_value STACK)', not '$STACK'. Use the .env of the right VM."
placeholders=$( (grep -E 'replace-with|changeme' "$ENV_FILE" || true) | sed 's/=.*//' | tr '\n' ' ')
[ -z "$placeholders" ] || die "the .env still holds placeholder values in: $placeholders"
need_long BETTER_AUTH_SECRET
need_long REFEREE_COOKIE_SECRET
# PLT-013: the key the app reads; init-env.sh makes it as 64 hex characters (the app refuses to start without it).
pin_key=$(env_value PIN_ENCRYPTION_KEY)
case $pin_key in
  *[!0-9a-fA-F]*) pin_key= ;;
esac
[ "${#pin_key}" -eq 64 ] || die 'PIN_ENCRYPTION_KEY in the .env must be 64 hex characters (openssl rand -hex 32)'
for name in POSTGRES_PASSWORD DATABASE_URL APP_ORIGIN CLOUDFLARE_TUNNEL_TOKEN; do
  [ -n "$(env_value "$name")" ] || die "$name in the .env is missing or empty"
done
case $(env_value APP_ORIGIN) in
  https://?*) ;;
  *) die 'APP_ORIGIN in the .env must start with https://' ;;
esac
case $(env_value DATABASE_URL) in
  postgres://* | postgresql://*) ;;
  *) die 'DATABASE_URL in the .env must start with postgresql://' ;;
esac

# Values in the shell beat --env-file in Compose: Compose runs with every name the .env sets, and
# Compose's own settings, removed from its environment (the project name is passed with -p).
UNSET_ARGS='-u APP_IMAGE -u COMPOSE_PROJECT_NAME -u COMPOSE_FILE -u COMPOSE_PROFILES -u COMPOSE_ENV_FILES'
for name in $(sed -n 's/^\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$ENV_FILE"); do
  [ "$name" = IMAGE_TAG ] || UNSET_ARGS="$UNSET_ARGS -u $name"
done

# ------------------------------------------------------------ the tag

state_get() { [ -f "$STATE_FILE" ] && sed -n "s/^$1=//p" "$STATE_FILE" | head -n 1 || true; }
state_put() { # healthy previous_healthy started
  tmp="$STATE_FILE.tmp"
  (umask 077 && printf 'healthy=%s\nprevious_healthy=%s\nstarted=%s\n' "$1" "$2" "$3" >"$tmp" && mv -f "$tmp" "$STATE_FILE")
}
healthy=$(state_get healthy)
previous_healthy=$(state_get previous_healthy)
started=$(state_get started)

if [ "$WANTED" = previous ]; then
  # After a deploy that did not finish, "previous" is the last healthy tag; after a good one, the one before it.
  if [ -n "$started" ]; then TAG=$healthy; else TAG=$previous_healthy; fi
  [ -n "$TAG" ] || die 'there is no healthy previous tag recorded for this stack'
else
  TAG=$WANTED
fi
case $TAG in
  '' | -* | *[!A-Za-z0-9_.-]*) die 'the image tag may only hold letters, digits, dot, dash and underscore' ;;
esac
[ "${#TAG}" -le 128 ] || die 'the image tag is too long'
[ "$TAG" != latest ] || say 'Warning: "latest" is not a tag this project publishes. Use a full commit SHA.'
if [ "$SKIP_BACKUP" = 1 ] && [ "$TAG" != "$healthy" ] && [ "$TAG" != "$previous_healthy" ]; then
  die '--skip-backup is only for going back to a tag this script recorded as healthy'
fi
[ -z "$started" ] || say "Warning: an earlier deploy of tag $started did not finish. The last healthy tag is ${healthy:-none}."

# IMAGE_TAG from this script wins over the .env (the shell value beats --env-file).
IMAGE_TAG=$TAG
export IMAGE_TAG
# shellcheck disable=SC2086
dc() { env $UNSET_ARGS docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }

dc config --quiet || die 'the Compose file is not valid with this .env'
if dc config 2>/dev/null | grep -q 'published:'; then
  die 'the Compose file publishes a port. No stack may open an inbound port (PLT-008 item 5).'
fi
say "Compose files must match this tag: update the clone (git pull) before you deploy."
say "Image that will run (tag $TAG):"
dc config --images | sort -u | sed 's/^/  /' >&2

BACKUP_DIR="$ENV_DIR/backups"
way_back_command() {
  printf 'sh %s %s %s --env-file %s' "$SCRIPT_PATH" "$STACK" "$1" "$ENV_FILE"
}

# From here on, something may have changed: every failure goes through fail().
fail() {
  say ''
  say "DEPLOY FAILED: $1"
  say 'Status:'
  dc ps -a >&2 || true
  for service in migrate app cloudflared-1 cloudflared-2; do
    say "Last log lines of $service:"
    dc logs --tail 20 "$service" >&2 2>&1 || true
  done
  if [ -n "$healthy" ]; then
    say "Way back to the last healthy tag ($healthy):"
    say "  $(way_back_command "$healthy")"
    say 'Old code must cope with the new database schema: migrations that already ran are not undone.'
  else
    say 'This was the first deploy: there is no healthy tag to go back to.'
  fi
  exit 1
}

# ------------------------------------------------------------ 3. backup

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

have_data_volume() {
  for _name in $(dc config --volumes 2>/dev/null); do
    _found=$(docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.volume=$_name" 2>/dev/null || true)
    [ -z "$_found" ] || return 0
  done
  return 1
}

do_backup() {
  (umask 077 && mkdir -p "$BACKUP_DIR")
  # Old partial files of this stack (a crashed run); safe to delete, we hold the lock.
  rm -f "$BACKUP_DIR"/.partial-"$STACK"-*.tmp
  _stamp=$(date -u +%Y%m%dT%H%M%SZ)
  _final="$BACKUP_DIR/$STACK-$_stamp.dump"
  _tmp="$BACKUP_DIR/.partial-$STACK-$_stamp.tmp"
  say "Backing up the database to $_final (it holds personal data: keep it private)"
  # No pipe: the exit code is pg_dump's own.
  if ! (umask 077 && dc exec -T postgres sh -c 'pg_dump --format=custom --no-password -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >"$_tmp"); then
    rm -f "$_tmp"
    die 'the backup failed (pg_dump gave an error). Nothing was changed. If you are going back to a tag that already ran, you may add --skip-backup.'
  fi
  if ! dc exec -T postgres pg_restore --list <"$_tmp" >/dev/null 2>&1; then
    rm -f "$_tmp"
    die 'the backup cannot be read back (pg_restore --list failed). Nothing was changed. If you are going back to a tag that already ran, you may add --skip-backup.'
  fi
  chmod 600 "$_tmp"
  mv -f "$_tmp" "$_final"
  # Keep the newest 10 dumps of this stack, by the script's own name pattern.
  ls -1 "$BACKUP_DIR" 2>/dev/null | grep -E "^$STACK-[0-9]{8}T[0-9]{6}Z\\.dump\$" | sort -r | tail -n +11 | while read -r old; do
    rm -f -- "$BACKUP_DIR/$old"
  done
}

if [ "$SKIP_BACKUP" = 1 ]; then
  say 'Warning: the backup is skipped because you asked for it (going back).'
else
  running=$(dc ps --status running --services 2>/dev/null || true)
  if printf '%s\n' "$running" | grep -qx postgres; then
    do_backup
  elif [ -f "$STATE_FILE" ] || have_data_volume; then
    say 'The database is not running, but data exists. Starting only the database for the backup...'
    dc up -d postgres >/dev/null || die 'the database did not start. Nothing was changed.'
    wait_healthy postgres 60 || die 'the database did not become healthy. Nothing was changed.'
    do_backup
  else
    say 'No data volume and no earlier deploy: this is the first deploy, so there is nothing to back up.'
  fi
fi

# ------------------------------------------------------------ 4. pull, migrate, start

say 'Pulling the images...'
dc pull migrate app || die 'pull failed. Nothing was changed. Check the tag and that this VM may pull the image.'

# From here the deploy counts as started; a crash leaves "started" in the tag file.
state_put "$healthy" "$previous_healthy" "$TAG"

say 'Starting the database and running the migrations...'
dc up -d postgres >/dev/null || fail 'the database did not start'
dc run --rm migrate || fail 'the migrations failed. The app was not started.'

say 'Starting the stack...'
dc up -d || fail 'the stack did not start (cloudflared waits for a healthy app)'

# ------------------------------------------------------------ 5. health

say "Waiting for the app health check (up to $HEALTH_WAIT seconds)..."
wait_healthy app "$HEALTH_WAIT" || fail 'the app is not healthy'

# ------------------------------------------------------------ 6. record and finish

if [ "$TAG" != "$healthy" ]; then previous_healthy=$healthy; fi
state_put "$TAG" "$previous_healthy" ''
say "Deployed $STACK with tag $TAG. The app is healthy."
if [ -n "$previous_healthy" ]; then
  say "Go back to the previous healthy tag with: sh $SCRIPT_PATH $STACK previous --env-file $ENV_FILE"
  say 'Old code must cope with the new database schema: migrations that already ran are not undone. After 27 December no deploy may add one.'
fi
