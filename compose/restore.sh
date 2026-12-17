#!/bin/sh
# Put a backup made by deploy.sh back into the database of one stack. This REPLACES all data.
#
#   sh compose/restore.sh <staging|production> <backup-file> --yes-replace-all-data [--env-file PATH]
#
# It checks that the file is a readable backup, stops the app, loads the dump into the running
# database, and starts the stack again with the tag recorded as healthy. Run deploy.sh afterwards
# if you want another tag. Nothing here prints a secret.

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
die() {
  printf 'restore: %s\n' "$*" >&2
  exit 1
}
say() { printf '%s\n' "$*" >&2; }

STACK=${1:-}
DUMP=${2:-}
[ -n "$STACK" ] && [ -n "$DUMP" ] || die 'usage: restore.sh <staging|production> <backup-file> --yes-replace-all-data [--env-file PATH]'
shift 2
ENV_FILE="$SCRIPT_DIR/../../.env"
CONFIRMED=0
while [ $# -gt 0 ]; do
  case $1 in
    --yes-replace-all-data) CONFIRMED=1; shift ;;
    --env-file) [ $# -ge 2 ] || die '--env-file needs a path'; ENV_FILE=$2; shift 2 ;;
    *) die "unknown option: $1" ;;
  esac
done
case $STACK in staging | production) ;; *) die 'the stack must be staging or production' ;; esac
[ "$CONFIRMED" = 1 ] || die 'this replaces ALL data in the database. Add --yes-replace-all-data if you are sure.'
[ -f "$DUMP" ] || die "backup file not found: $DUMP"
[ -f "$ENV_FILE" ] || die "the .env was not found: $ENV_FILE"
ENV_DIR=$(CDPATH= cd -- "$(dirname -- "$ENV_FILE")" && pwd)
ENV_FILE="$ENV_DIR/$(basename -- "$ENV_FILE")"
STATE_FILE="$ENV_DIR/.deploy-$STACK.tags"
COMPOSE_FILE="$SCRIPT_DIR/$STACK.yml"
[ -f "$COMPOSE_FILE" ] || die "Compose file not found: $COMPOSE_FILE"
command -v docker >/dev/null 2>&1 || die 'docker is not installed'
docker info >/dev/null 2>&1 || die 'Docker does not answer'
env_stack=$(sed -n 's/^STACK=//p' "$ENV_FILE" | head -n 1 | sed "s/^'\\(.*\\)'\$/\\1/")
[ "$env_stack" = "$STACK" ] || die "this .env was not made for the stack '$STACK'"

TAG=$(sed -n 's/^healthy=//p' "$STATE_FILE" 2>/dev/null | head -n 1 || true)
[ -n "$TAG" ] || die 'no healthy tag is recorded for this stack: deploy once with deploy.sh first'
IMAGE_TAG=$TAG
export IMAGE_TAG
UNSET_ARGS='-u COMPOSE_PROJECT_NAME -u COMPOSE_FILE -u COMPOSE_PROFILES -u COMPOSE_ENV_FILES'
for name in $(sed -n 's/^\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$ENV_FILE"); do
  [ "$name" = IMAGE_TAG ] || UNSET_ARGS="$UNSET_ARGS -u $name"
done
# shellcheck disable=SC2086
dc() { env $UNSET_ARGS docker compose -p "tournaments-$STACK" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }

dc exec -T postgres pg_restore --list <"$DUMP" >/dev/null 2>&1 || die 'this file is not a readable backup (pg_restore --list failed). Nothing was changed.'
say 'Stopping the app (the site is down until this ends)...'
dc stop app >/dev/null || die 'could not stop the app'
say 'Restoring...'
if ! dc exec -T postgres sh -c 'pg_restore --clean --if-exists --no-owner --no-password -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <"$DUMP"; then
  say 'The restore reported errors. The app stays stopped so that you can look at the data.'
  say "Start it again with: sh $SCRIPT_DIR/deploy.sh $STACK $TAG --env-file $ENV_FILE --skip-backup"
  exit 1
fi
dc up -d >/dev/null || die 'the stack did not start after the restore'
say "Restored from $DUMP. The stack runs tag $TAG again."
