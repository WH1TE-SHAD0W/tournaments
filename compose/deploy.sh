#!/bin/sh
# Check and deploy one image tag of one stack (PLT-008 items 2 to 5).
#
#   sh compose/deploy.sh <staging|production> <image-tag|previous> [--env-file PATH] [--file COMPOSE_FILE]
#
# In this order:
#   1. checks the .env (mode 600, secrets long enough) and the Compose file (valid, no published port)
#   2. shows which image will run
#   3. backs up the database, if one is running (a failed backup stops the deploy)
#   4. pulls the images, runs the one-off migrate container, starts the stack
#   5. waits for the app's health check
#   6. prints the one command that goes back to the previous tag
#
# `previous` redeploys the tag that ran before the last successful deploy.
# Nothing here prints a secret. Nothing opens a port.
#
# Default .env: ../../.env next to the repository clone (the file made by init-env.sh).

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

die() {
  printf 'deploy: %s\n' "$*" >&2
  exit 1
}
say() { printf '%s\n' "$*" >&2; }

STACK=${1:-}
WANTED=${2:-}
[ -n "$STACK" ] && [ -n "$WANTED" ] || die 'usage: deploy.sh <staging|production> <image-tag|previous> [--env-file PATH] [--file COMPOSE_FILE]'
shift 2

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
[ -f "$ENV_FILE" ] || die "the .env was not found: $ENV_FILE (create it with init-env.sh)"
ENV_DIR=$(CDPATH= cd -- "$(dirname -- "$ENV_FILE")" && pwd)
ENV_FILE="$ENV_DIR/$(basename -- "$ENV_FILE")"
STATE_FILE="$ENV_DIR/.deploy-$STACK.tags"

command -v docker >/dev/null 2>&1 || die 'docker is not installed'
docker compose version >/dev/null 2>&1 || die 'the Docker Compose plugin (v2) is not installed'

# ------------------------------------------------------------ 1. the tag

previous_tag=''
current_tag=''
if [ -f "$STATE_FILE" ]; then
  current_tag=$(sed -n 's/^current=//p' "$STATE_FILE" | head -n 1)
  previous_tag=$(sed -n 's/^previous=//p' "$STATE_FILE" | head -n 1)
fi

if [ "$WANTED" = previous ]; then
  [ -n "$previous_tag" ] || die 'there is no previous tag recorded for this stack'
  TAG=$previous_tag
else
  TAG=$WANTED
fi
case $TAG in
  '' | -* | *[!A-Za-z0-9_.-]* ) die 'the image tag may only hold letters, digits, dot, dash and underscore' ;;
esac
[ "${#TAG}" -le 128 ] || die 'the image tag is too long'
[ "$TAG" != latest ] || say 'Warning: "latest" is not a tag this project publishes. Use a full commit SHA.'

# ------------------------------------------------------------ 2. the .env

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
need_long BETTER_AUTH_SECRET
need_long REFEREE_COOKIE_SECRET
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

# IMAGE_TAG from this script wins over the .env (the shell value beats --env-file).
IMAGE_TAG=$TAG
export IMAGE_TAG
dc() { docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }

dc config --quiet || die 'the Compose file is not valid with this .env'
if dc config 2>/dev/null | grep -q 'published:'; then
  die 'the Compose file publishes a port. No stack may open an inbound port (PLT-008 item 5).'
fi
say "Image that will run (tag $TAG):"
dc config --images | sort -u | sed 's/^/  /' >&2

# ------------------------------------------------------------ 3. backup

running=$(dc ps --status running --services 2>/dev/null || true)
if printf '%s\n' "$running" | grep -qx postgres; then
  BACKUP_DIR="$ENV_DIR/backups"
  (umask 077 && mkdir -p "$BACKUP_DIR")
  BACKUP="$BACKUP_DIR/$STACK-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
  say "Backing up the database to $BACKUP (it holds personal data: keep it private)"
  if ! (umask 077 && dc exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' | gzip >"$BACKUP"); then
    rm -f "$BACKUP"
    die 'the backup failed. Nothing was changed.'
  fi
  gzip -t "$BACKUP" 2>/dev/null && [ -s "$BACKUP" ] || { rm -f "$BACKUP"; die 'the backup is empty or damaged. Nothing was changed.'; }
else
  say 'No database is running yet: no backup (first deploy).'
fi

# ------------------------------------------------------------ 4. pull, migrate, start

say 'Pulling the images...'
dc pull || die 'pull failed. Nothing was changed. Check the tag and that this VM may pull the image.'

say 'Starting the database and running the migrations...'
dc up -d postgres || die 'the database did not start'
dc run --rm migrate || die 'the migrations failed. The app was not started. The previous version, if any, still runs.'

say 'Starting the stack...'
dc up -d || die 'the stack did not start'

# ------------------------------------------------------------ 5. health

app_id=$(dc ps -q app 2>/dev/null | head -n 1)
[ -n "$app_id" ] || die 'the app container was not created'
say 'Waiting for the app health check (up to 2 minutes)...'
waited=0
status=''
while [ "$waited" -lt 120 ]; do
  status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$app_id" 2>/dev/null || echo gone)
  [ "$status" = healthy ] && break
  sleep 3
  waited=$((waited + 3))
done
if [ "$status" != healthy ]; then
  say "The app is not healthy (status: $status). Last log lines:"
  dc logs --tail 30 app >&2 || true
  if [ -n "$current_tag" ]; then
    die "Go back with: sh $SCRIPT_DIR/deploy.sh $STACK previous   (or: ... $current_tag)"
  fi
  die 'This was the first deploy: there is no previous tag to go back to.'
fi

# ------------------------------------------------------------ 6. record and finish

if [ "$TAG" != "$current_tag" ]; then
  (umask 077 && printf 'current=%s\nprevious=%s\n' "$TAG" "$current_tag" >"$STATE_FILE")
fi
say "Deployed $STACK with tag $TAG. The app is healthy."
if [ -n "$current_tag" ] && [ "$TAG" != "$current_tag" ]; then
  say "Go back to the previous tag with: sh $SCRIPT_DIR/deploy.sh $STACK previous"
  say 'Migrations that already ran are not undone. After 27 December no deploy may add one.'
fi
