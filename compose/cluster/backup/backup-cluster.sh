#!/bin/sh
# Back up the database, encrypt it on this VM and upload it to the private EU bucket (PLT-007, PRV-006 item 2).
#
#   sh compose/cluster/backup/backup-cluster.sh cluster [--env-file PATH] [--file PATH] [--project NAME]
#   sh compose/cluster/backup/backup-cluster.sh <staging|production> [--env-file PATH] [--file PATH]
#
# "cluster" is the three-node production cluster (PLT-015, compose/cluster/cluster.yml, run every 5 minutes on
# every node by tournaments-backup.timer). "staging" and "production" are the single-node stacks
# (compose/staging.yml, compose/production.yml, the fallback), run by compose/backup.sh and compose/backup.crontab.
# One run makes at most one dump.
#
# In this order:
#   1. checks Docker, age, rclone and the .env (mode 600, owned by you, the right stack); takes the backup lock, so
#      two runs never overlap. While compose/deploy.sh holds its lock the run is skipped: the deploy takes its own
#      backup.
#      A missing age or rclone, or missing bucket settings, do not stop the local dump (step 5 ends with exit 2).
#   2. cluster only: reads `patronictl -c /etc/patroni/patroni.yml list -f json` inside this node's `patroni`
#      container and goes on only if this node is the one that backs up: the first streaming standby in
#      BACKUP_NODE_ORDER, or the leader if no standby streams (PLT-007 Default). Roles and states are Patroni 3's
#      ("streaming" standbys, a "running" Leader).
#      Each node decides from its own view at nearly the same moment: during a failover a run may upload twice or
#      not at all; the next run, 5 minutes later, is decided afresh. Every node needs the same BACKUP_NODE_ORDER. Any other node stops here, silently, with exit code 3.
#   3. dumps the database (pg_dump, custom format) to backups/periodic/<stack>-<UTC time>.dump next to the .env,
#      mode 600, and checks it with pg_restore --list. It never starts the database.
#   4. keeps the newest BACKUP_KEEP dumps of this stack here (default 288: 24 hours) and deletes older ones.
#   5. encrypts the dump with age to BACKUP_AGE_RECIPIENT (the owner's public key; the private key is never on a
#      VM) into a temporary file, and uploads only that file with rclone to
#      <BACKUP_BUCKET>/<stack>/<UTC date>/<UTC time>.dump.age. Only the encrypted file ever leaves the VM.
#      The upload needs only the right to write: nothing in the bucket is listed, read or deleted here; the bucket's
#      lifecycle rule deletes old dumps (PLT-007 Default).
#   6. calls BACKUP_HEARTBEAT_URL, if it is set, after a successful upload only: the monitoring service there alerts
#      the owner's phone when no call came for 15 minutes (PLT-007 item 3). The call sends no data, takes at most
#      10 seconds, and never changes the exit code.
#
# Settings in the .env (only names here; the values live on the VM):
#   BACKUP_AGE_RECIPIENT  the owner's age public key, age1... (required for the upload)
#   BACKUP_BUCKET         <rclone remote>:<bucket> (required for the upload)
#   BACKUP_RCLONE_CONFIG  rclone config file holding the token scoped to that bucket (default backup_rclone.conf next to
#                         the .env; mode 600, yours)
#   BACKUP_HEARTBEAT_URL  the monitor's https address for this stack (optional). Whoever knows it can hide a missing
#                         backup, so it is treated as a secret: never printed, never on a command line
#   BACKUP_KEEP           how many dumps of this stack to keep here, 1 to 2000 (default 288)
#   NODE_NAME             cluster only: this node's Patroni member name (required)
#   BACKUP_NODE_ORDER     cluster only: the member names in the inventory's order, space separated
#                         (default: the members sorted by name)
#   POSTGRES_DB           the database (default tournaments)
#
# Every dump holds personal data (PRV-003, PRV-004): the local folder stays private (700, files 600).
# Exit codes: 0 dumped and uploaded (or skipped during a deploy), 1 nothing new was made, 2 the dump was made here
# but not uploaded (alert), 3 not the node that backs up this run (silent).
# Nothing here prints a secret, a key, the bucket, a host name or a row value.

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO_COMPOSE="$SCRIPT_DIR/../.."

stamp_now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
die() {
  printf '%s backup: FAILED: %s\n' "$(stamp_now)" "$*" >&2
  exit 1
}
say() { printf '%s backup: %s\n' "$(stamp_now)" "$*" >&2; }

MODE=${1:-}
[ -n "$MODE" ] || die 'usage: backup-cluster.sh <cluster|staging|production> [--env-file PATH] [--file PATH] [--project NAME]'
shift

ENV_FILE="$REPO_COMPOSE/../../.env"
COMPOSE_FILE=''
PROJECT=''
while [ $# -gt 0 ]; do
  case $1 in
    --env-file) [ $# -ge 2 ] || die '--env-file needs a path'; ENV_FILE=$2; shift 2 ;;
    --file) [ $# -ge 2 ] || die '--file needs a path'; COMPOSE_FILE=$2; shift 2 ;;
    --project) [ $# -ge 2 ] || die '--project needs a name'; PROJECT=$2; shift 2 ;;
    *) die "unknown option: $1" ;;
  esac
done

case $MODE in
  cluster) STACK=production; SERVICE=patroni; DEFAULT_FILE="$REPO_COMPOSE/cluster/cluster.yml" ;;
  staging | production) STACK=$MODE; SERVICE=postgres; DEFAULT_FILE="$REPO_COMPOSE/$MODE.yml" ;;
  *) die 'the mode must be cluster, staging or production' ;;
esac
[ -n "$COMPOSE_FILE" ] || COMPOSE_FILE=$DEFAULT_FILE
[ -n "$PROJECT" ] || PROJECT="tournaments-$STACK"
printf '%s\n' "$PROJECT" | grep -Eq '^[a-z0-9][a-z0-9_-]{0,62}$' || die 'the project name must be lower-case letters, digits, dash or underscore'
[ -f "$COMPOSE_FILE" ] || die "Compose file not found: $COMPOSE_FILE"
[ -f "$ENV_FILE" ] || die "the .env was not found: $ENV_FILE"
ENV_DIR=$(CDPATH= cd -- "$(dirname -- "$ENV_FILE")" && pwd)
ENV_FILE="$ENV_DIR/$(basename -- "$ENV_FILE")"
LOCK_FILE="$ENV_DIR/.backup-$STACK.lock"
DEPLOY_LOCK="$ENV_DIR/.deploy-$STACK.lock"
DUMP_DIR="$ENV_DIR/backups/periodic"

# ------------------------------------------------------------ 1. checks and lock

command -v docker >/dev/null 2>&1 || die 'docker is not installed'
if [ "$MODE" = cluster ]; then
  command -v python3 >/dev/null 2>&1 || die 'python3 is not installed'
fi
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

env_stack=$(env_value STACK)
if [ "$MODE" = cluster ]; then
  # the cluster's .env may leave STACK out; when it names one, it is production
  [ -z "$env_stack" ] || [ "$env_stack" = production ] || die "this .env was made for another stack, not 'production'"
  NODE_NAME=$(env_value NODE_NAME)
  printf '%s\n' "$NODE_NAME" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$' ||
    die 'NODE_NAME must be set in the .env (letters, digits, dot, dash, underscore)'
  NODE_ORDER=$(env_value BACKUP_NODE_ORDER)
  printf '%s\n' "$NODE_ORDER" | grep -Eq '^[A-Za-z0-9_. -]*$' ||
    die 'BACKUP_NODE_ORDER must be member names separated by spaces'
else
  [ "$env_stack" = "$STACK" ] || die "this .env was made for another stack, not '$STACK'"
fi

KEEP=$(env_value BACKUP_KEEP)
[ -n "$KEEP" ] || KEEP=288
case $KEEP in
  '' | *[!0-9]* | 0*) die 'BACKUP_KEEP must be a whole number from 1 to 2000' ;;
esac
[ "$KEEP" -le 2000 ] || die 'BACKUP_KEEP must be a whole number from 1 to 2000'

DB_NAME=$(env_value POSTGRES_DB)
[ -n "$DB_NAME" ] || DB_NAME=tournaments
printf '%s\n' "$DB_NAME" | grep -Eq '^[A-Za-z_][A-Za-z0-9_]{0,62}$' || die 'POSTGRES_DB must be a plain name'

# The upload settings are checked here but a missing or wrong one does not stop the local dump: the run still
# keeps a dump on this VM and ends with exit code 2, so a VM whose bucket is not set up yet keeps its backups.
UPLOAD_PROBLEM=''
command -v rclone >/dev/null 2>&1 || UPLOAD_PROBLEM='rclone is not installed'
command -v age >/dev/null 2>&1 || UPLOAD_PROBLEM='age is not installed'
RECIPIENT=$(env_value BACKUP_AGE_RECIPIENT)
BUCKET=$(env_value BACKUP_BUCKET)
RCLONE_CONFIG_FILE=$(env_value BACKUP_RCLONE_CONFIG)
[ -n "$RCLONE_CONFIG_FILE" ] || RCLONE_CONFIG_FILE="$ENV_DIR/backup_rclone.conf"
if [ -n "$UPLOAD_PROBLEM" ]; then
  :
elif [ -z "$RECIPIENT" ]; then
  UPLOAD_PROBLEM='BACKUP_AGE_RECIPIENT is not set in the .env'
elif ! printf '%s\n' "$RECIPIENT" | grep -Eq '^age1[02-9ac-hj-np-z]{58}$'; then
  UPLOAD_PROBLEM='BACKUP_AGE_RECIPIENT must be one age public key (age1...)'
elif [ -z "$BUCKET" ]; then
  UPLOAD_PROBLEM='BACKUP_BUCKET is not set in the .env'
elif ! printf '%s\n' "$BUCKET" | grep -Eq '^[A-Za-z0-9_][A-Za-z0-9_-]{0,31}:[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'; then
  UPLOAD_PROBLEM='BACKUP_BUCKET must look like remote:bucket (letters, digits, dash, underscore)'
else
  case $RCLONE_CONFIG_FILE in
    /*) ;;
    *) UPLOAD_PROBLEM='BACKUP_RCLONE_CONFIG must be an absolute path' ;;
  esac
  if [ -z "$UPLOAD_PROBLEM" ]; then
    if ! printf '%s\n' "$RCLONE_CONFIG_FILE" | grep -Eq '^/[A-Za-z0-9._/-]+$'; then
      UPLOAD_PROBLEM='BACKUP_RCLONE_CONFIG may hold only letters, digits, dot, dash, underscore and slash'
    elif [ ! -s "$RCLONE_CONFIG_FILE" ]; then
      UPLOAD_PROBLEM='the rclone config was not found or is empty'
    elif [ "$(file_mode "$RCLONE_CONFIG_FILE")" != 600 ]; then
      UPLOAD_PROBLEM='the rclone config must have mode 600'
    elif [ "$(file_uid "$RCLONE_CONFIG_FILE")" != "$(id -u)" ]; then
      UPLOAD_PROBLEM='the rclone config must belong to the user who runs this script'
    fi
  fi
fi

LOCK_OWNED=0
LOCK_TMP="$LOCK_FILE.$$.tmp"
DUMP_TMP=''
AGE_TMP=''
release_lock() {
  if [ "$LOCK_OWNED" = 1 ]; then
    rm -f "$LOCK_FILE"
    LOCK_OWNED=0
  fi
  rm -f "$LOCK_TMP" 2>/dev/null || true
  [ -z "$DUMP_TMP" ] || rm -f "$DUMP_TMP" 2>/dev/null || true
  [ -z "$AGE_TMP" ] || rm -f "$AGE_TMP" 2>/dev/null || true
}
trap release_lock EXIT
trap 'release_lock; exit 130' INT
trap 'release_lock; exit 143' TERM
trap 'release_lock; exit 129' HUP

# Same lock scheme and file as compose/backup.sh and deploy.sh: the process number under a temporary name,
# linked in one step.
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
printf '%s\n' "$running" | grep -qx "$SERVICE" || die "the database of $STACK is not running here. Nothing was dumped."

# ------------------------------------------------------------ 2. cluster: is this the node that backs up?

if [ "$MODE" = cluster ]; then
  # patronictl needs Patroni's config to find the cluster (as cluster_patronictl in the Ansible group_vars); its
  # error text is not shown, since it can name the members' addresses.
  members=$(dc exec -T "$SERVICE" patronictl -c /etc/patroni/patroni.yml list -f json 2>/dev/null) ||
    die 'patronictl list gave an error (check: pctl list). Nothing was dumped.'
  # Prints the member name that backs up this run, or nothing. Reads only names, roles and states.
  chosen=$(printf '%s' "$members" | python3 -c '
import json, sys
order = sys.argv[1].split()
try:
    members = json.load(sys.stdin)
except ValueError:
    sys.exit(4)
if not isinstance(members, list):
    sys.exit(4)
def rank(m):
    name = str(m.get("Member", ""))
    return (order.index(name), name) if name in order else (len(order), name)
members = sorted((m for m in members if isinstance(m, dict)), key=rank)
standbys = [m for m in members
            if "Leader" not in str(m.get("Role", "")) and str(m.get("State", "")) == "streaming"]
leaders = [m for m in members
           if str(m.get("Role", "")) == "Leader" and str(m.get("State", "")) == "running"]
pick = (standbys or leaders or [None])[0]
if pick is not None:
    print(pick.get("Member", ""))
' "$NODE_ORDER") || die 'patronictl list gave no member list. Nothing was dumped.'
  [ -n "$chosen" ] || die 'the cluster has no streaming standby and no running leader. Nothing was dumped.'
  # Not this node: stop silently (exit 3); the chosen node backs up.
  [ "$chosen" = "$NODE_NAME" ] || exit 3
fi

# ------------------------------------------------------------ 3. dump

(umask 077 && mkdir -p "$DUMP_DIR")
chmod 700 "$DUMP_DIR"
rm -f "$DUMP_DIR"/.partial-"$STACK"-*.tmp "$DUMP_DIR"/.upload-"$STACK"-*.age
stamp=$(date -u +%Y%m%dT%H%M%SZ)
NAME="$STACK-$stamp.dump"
FINAL="$DUMP_DIR/$NAME"
[ ! -e "$FINAL" ] || die "a dump with this time already exists: $NAME"
DUMP_TMP="$DUMP_DIR/.partial-$STACK-$stamp.tmp"

# No pipe: the exit code is pg_dump's own. The cluster dumps the local Postgres over its socket as the
# postgres user (peer authentication); the single node as POSTGRES_USER, as compose/backup.sh did.
if [ "$MODE" = cluster ]; then
  dump_ok=0
  (umask 077 && dc exec -T -u postgres "$SERVICE" pg_dump --format=custom --no-password -d "$DB_NAME" >"$DUMP_TMP") || dump_ok=1
else
  dump_ok=0
  (umask 077 && dc exec -T "$SERVICE" sh -c 'pg_dump --format=custom --no-password -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >"$DUMP_TMP") || dump_ok=1
fi
[ "$dump_ok" = 0 ] || die 'pg_dump gave an error. Nothing was dumped; the older dumps are unchanged.'
[ -s "$DUMP_TMP" ] || die 'pg_dump wrote nothing. Nothing was dumped; the older dumps are unchanged.'
if ! dc exec -T "$SERVICE" pg_restore --list <"$DUMP_TMP" >/dev/null 2>&1; then
  die 'the dump cannot be read back (pg_restore --list failed). Nothing was kept; the older dumps are unchanged.'
fi
chmod 600 "$DUMP_TMP"
mv -f "$DUMP_TMP" "$FINAL"
DUMP_TMP=''
size=$(wc -c <"$FINAL" | tr -d ' ')

# ------------------------------------------------------------ 4. rotate

ls -1 "$DUMP_DIR" | grep -E "^$STACK-[0-9]{8}T[0-9]{6}Z\\.dump\$" | sort -r | tail -n +"$((KEEP + 1))" | while read -r old; do
  rm -f -- "$DUMP_DIR/$old"
done
kept=$(ls -1 "$DUMP_DIR" | grep -Ec "^$STACK-[0-9]{8}T[0-9]{6}Z\\.dump\$" || true)

# ------------------------------------------------------------ 5. encrypt and upload

not_uploaded() {
  printf '%s backup: NOT UPLOADED: %s (%s bytes) was made here, %s kept, but %s. The next run tries again.\n' \
    "$(stamp_now)" "$NAME" "$size" "$kept" "$1" >&2
  exit 2
}

[ -z "$UPLOAD_PROBLEM" ] || not_uploaded "$UPLOAD_PROBLEM"

AGE_TMP="$DUMP_DIR/.upload-$STACK-$stamp.age"
code=0
(umask 077 && age -r "$RECIPIENT" -o "$AGE_TMP" "$FINAL") >/dev/null 2>&1 || code=$?
[ "$code" = 0 ] || not_uploaded "age could not encrypt it (exit code $code)"
[ -s "$AGE_TMP" ] || not_uploaded 'age wrote nothing'

day=$(printf '%s' "$stamp" | sed 's/^\([0-9]\{4\}\)\([0-9]\{2\}\)\([0-9]\{2\}\)T.*/\1-\2-\3/')
clock=${stamp#*T}
OBJECT="$STACK/$day/$clock.dump.age"

# The token is scoped to that bucket; the upload uses only writes: no bucket check, no HEAD before or after the upload, no listing of the destination.
# Every RCLONE_* setting of the caller's environment is dropped, so only the config file named above is used.
RCLONE_UNSET=''
for name in $(env | sed -n 's/^\(RCLONE_[A-Za-z0-9_]*\)=.*/\1/p'); do
  RCLONE_UNSET="$RCLONE_UNSET -u $name"
done
code=0
# shellcheck disable=SC2086
env $RCLONE_UNSET rclone copyto \
  --config "$RCLONE_CONFIG_FILE" \
  --s3-no-check-bucket --s3-no-head --s3-no-head-object --no-check-dest \
  --retries 3 --low-level-retries 5 --contimeout 20s --timeout 60s \
  --log-level ERROR \
  "$AGE_TMP" "$BUCKET/$OBJECT" >/dev/null 2>&1 || code=$?
rm -f "$AGE_TMP"
AGE_TMP=''
[ "$code" = 0 ] || not_uploaded "the upload to the bucket failed (rclone exit code $code)"

say "ok: $NAME ($size bytes), $kept kept, uploaded encrypted as $OBJECT"

# ------------------------------------------------------------ 6. tell the monitor

# Only a run that uploaded gets here. A problem writes one line without the address; the backup is good either way.
heartbeat() {
  url=$(env_value BACKUP_HEARTBEAT_URL)
  [ -n "$url" ] || return 0
  if ! printf '%s\n' "$url" | grep -Eq '^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9._~/?=&%-]*)?$'; then
    say 'heartbeat not sent: BACKUP_HEARTBEAT_URL must be an https address'
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    say 'heartbeat not sent: curl is not installed'
    return 0
  fi
  code=0
  # The address goes in on standard input, so no process list shows it. -q: no curlrc of the user.
  status=$(printf 'url = "%s"\n' "$url" |
    curl -q --config - --silent --fail --proto '=https' --max-time 10 --output /dev/null --write-out '%{http_code}' 2>/dev/null) ||
    code=$?
  # A redirect is not followed and ends with exit code 0, but the monitor has not counted it.
  case $code:$status in
    0:2??) ;;
    *) say "heartbeat not sent: the monitor did not accept the call (curl exit code $code, HTTP status ${status:-none})" ;;
  esac
}
heartbeat
exit 0
