#!/bin/sh
# Create the .env for one stack on its VM (PLT-008 item 4).
#
#   sh compose/init-env.sh [ENV_FILE]
#
# Update the clone first (git -C <repo> pull), so this script matches the Compose files.
#
# - Generates every secret itself (openssl). Asks only for what the owner alone knows.
# - Never prints a value. Reads secrets without echo. Never takes a value as an argument.
# - Never overwrites: if ENV_FILE exists it stops and changes nothing.
# - Writes ENV_FILE with mode 600. Default: ../../.env next to the repository clone,
#   so the file stays outside the repository. It refuses a path inside a git work tree.
# - Asks first which stack the file is for and writes it as STACK=...; deploy.sh refuses
#   a file made for the other stack.
# - IMAGE_TAG is not stored: compose/deploy.sh sets it on every deploy.
# - Optional: R2 uploads (diploma templates, sponsor logos), Gemini, and backups (PLT-007). Given backups,
#   it also writes backup_rclone.conf next to the file (mode 600), which compose/backup.sh reads.
#
# Settings that Compose does not pass to the app yet (ADMIN_*, until #697) are still
# written, so the file is complete when they are.

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
TARGET=${1:-"$SCRIPT_DIR/../../.env"}

die() {
  printf 'init-env: %s\n' "$*" >&2
  exit 1
}
warn() { printf '  %s\n' "$*" >&2; }

command -v openssl >/dev/null 2>&1 || die 'openssl is not installed'

TARGET_DIR=$(dirname -- "$TARGET")
[ -d "$TARGET_DIR" ] || die "the folder for the file does not exist: $TARGET_DIR"
TARGET_DIR=$(CDPATH= cd -- "$TARGET_DIR" && pwd)
TARGET="$TARGET_DIR/$(basename -- "$TARGET")"
[ -w "$TARGET_DIR" ] || die "you may not write in the folder $TARGET_DIR. Use a folder you own, or run as the deploy user."

if [ -e "$TARGET" ] || [ -L "$TARGET" ]; then
  die "$TARGET already exists. Nothing was changed. Move it away yourself if you really want a new one. Note: a new file does not work with an existing database, because the database password is fixed when the data is first created."
fi

# The backup bucket's token goes in its own file next to the .env (PLT-007, compose/backup.sh).
RCLONE_FILE="$TARGET_DIR/backup_rclone.conf"
if [ -e "$RCLONE_FILE" ] || [ -L "$RCLONE_FILE" ]; then
  die "$RCLONE_FILE already exists. Nothing was changed. Move it away yourself if you really want a new one."
fi

if command -v git >/dev/null 2>&1 && git -C "$TARGET_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  die "$TARGET_DIR is inside a git work tree. The .env must stay outside the repository."
fi

# ---------------------------------------------------------------- input

TTY_ECHO_OFF=0
restore_echo() {
  if [ "$TTY_ECHO_OFF" = 1 ]; then
    stty echo 2>/dev/null || true
    TTY_ECHO_OFF=0
  fi
}
# A signal must leave the terminal as it was, then stop.
trap restore_echo EXIT
trap 'restore_echo; exit 130' INT
trap 'restore_echo; exit 143' TERM
trap 'restore_echo; exit 129' HUP

REPLY=''
# read_value PROMPT SECRET(0|1): prompt on stderr, answer in REPLY, never echoed when secret.
# Returns 1 at the end of the input.
read_value() {
  printf '%s ' "$1" >&2
  if [ "$2" = 1 ] && [ -t 0 ]; then
    stty -echo
    TTY_ECHO_OFF=1
    if ! IFS= read -r REPLY; then
      restore_echo
      printf '\n' >&2
      return 1
    fi
    restore_echo
    printf '\n' >&2
  else
    if ! IFS= read -r REPLY; then
      printf '\n' >&2
      return 1
    fi
    [ -t 0 ] || printf '\n' >&2
  fi
  return 0
}

# Each check says why a value is wrong, then fails.
is_stack() {
  case $1 in
    staging | production) return 0 ;;
  esac
  warn 'Type exactly staging or production.'
  return 1
}
is_port() {
  case $1 in
    '' | *[!0-9]*) warn 'A port is a number, for example 587.'; return 1 ;;
  esac
  [ "$1" -ge 1 ] && [ "$1" -le 65535 ] && return 0
  warn 'A port is a number from 1 to 65535.'
  return 1
}
is_origin() {
  case $1 in
    https://*' '*) warn 'The address must not contain spaces.'; return 1 ;;
    https://) warn 'Add the host name after https://'; return 1 ;;
    https://*/*) warn 'Remove the / and everything after the host name. Write only https://<host>, with no / at the end.'; return 1 ;;
    https://?*) return 0 ;;
  esac
  warn 'The address must start with https://'
  return 1
}
is_https_dsn() {
  case $1 in
    https://*' '*) warn 'The address must not contain spaces.'; return 1 ;;
    https://*/?*) return 0 ;;
  esac
  warn 'Write the Sentry address as https://<key>@<host>/<project>.'
  return 1
}
is_email() {
  case $1 in
    *' '* | *@*@* | @* | *@) warn 'This is not an email address (for example name@example.test).'; return 1 ;;
    *@*.*) return 0 ;;
  esac
  warn 'This is not an email address (for example name@example.test).'
  return 1
}
is_https_url() {
  case $1 in
    https://*' '* | https://*/*) warn 'Write only https://<host>, with no / and no spaces.'; return 1 ;;
    https://?*) return 0 ;;
  esac
  warn 'The address must start with https://'
  return 1
}
is_bucket() {
  case $1 in
    *[!a-z0-9-]* | -* | *-) warn 'A bucket name has only lower-case letters, digits and dashes, not at the start or end.'; return 1 ;;
  esac
  [ "${#1}" -ge 3 ] && [ "${#1}" -le 63 ] && return 0
  warn 'A bucket name has 3 to 63 characters.'
  return 1
}
is_age() {
  case $1 in
    *[!a-z0-9]*) warn 'An age public key has only lower-case letters and digits.'; return 1 ;;
    age1?*) return 0 ;;
  esac
  warn 'An age public key starts with age1. Give the public key only, never the private one.'
  return 1
}
is_hex32() {
  case $1 in
    *[!0-9a-f]*) warn 'Use 32 lower-case hex characters (0-9, a-f).'; return 1 ;;
  esac
  [ "${#1}" -eq 32 ] && return 0
  warn 'An R2 account ID has exactly 32 lower-case hex characters.'
  return 1
}
is_r2_jurisdiction() {
  case $1 in
    eu) return 0 ;;
  esac
  warn 'Type exactly eu, or press Enter for the default endpoint.'
  return 1
}
# The server refuses any other model name at start (gemini-analyzer.ts): ^[a-z0-9][a-z0-9.-]{0,63}$.
is_gemini_model() {
  case $1 in
    *[!a-z0-9.-]* | [.-]*) warn 'A model name has only lower-case letters, digits, dots and dashes, like gemini-3.5-flash.'; return 1 ;;
  esac
  [ "${#1}" -le 64 ] && return 0
  warn 'A model name has at most 64 characters.'
  return 1
}
any() { return 0; }

# ask NAME PROMPT SECRET REQUIRED CHECK [DEFAULT]: sets the variable named NAME.
# A wrong answer is explained and the same question is asked again; earlier answers are kept.
ask() {
  _name=$1 _prompt=$2 _secret=$3 _required=$4 _check=$5 _default=${6-}
  while :; do
    if [ -n "$_default" ]; then
      _shown="$_prompt [$_default]:"
    elif [ "$_required" = 1 ]; then
      _shown="$_prompt (required):"
    else
      _shown="$_prompt (Enter to skip):"
    fi
    read_value "$_shown" "$_secret" || die "the input ended before $_name was answered. Nothing was written."
    [ -n "$REPLY" ] || REPLY=$_default
    if [ -z "$REPLY" ]; then
      if [ "$_required" = 1 ]; then
        warn 'A value is required.'
        continue
      fi
      eval "$_name="
      return 0
    fi
    case $REPLY in
      *\'* | *"$(printf '\r')"*)
        warn 'The value must not contain a single quote or a line break.'
        continue
        ;;
      *\\)
        warn 'The value must not end with a backslash: Compose would read it wrongly.'
        continue
        ;;
    esac
    if "$_check" "$REPLY"; then
      eval "$_name=\$REPLY"
      return 0
    fi
  done
}

# ask_password NAME PROMPT: twice, 12 to 128 characters, never shown.
ask_password() {
  _name=$1 _prompt=$2
  while :; do
    read_value "$_prompt (12 to 128 characters, required):" 1 || die "the input ended before $_name was answered. Nothing was written."
    _first=$REPLY
    read_value "$_prompt again:" 1 || die "the input ended before $_name was answered. Nothing was written."
    if [ "$_first" != "$REPLY" ]; then
      warn 'The two entries are different. Try again.'
      continue
    fi
    if [ "${#_first}" -lt 12 ] || [ "${#_first}" -gt 128 ]; then
      warn 'The password must have 12 to 128 characters.'
      continue
    fi
    case $_first in
      *\'* | *"$(printf '\r')"*) warn 'The password must not contain a single quote or a line break.'; continue ;;
      *\\) warn 'The password must not end with a backslash.'; continue ;;
    esac
    eval "$_name=\$_first"
    return 0
  done
}

printf 'Update the clone first (git pull in the repository folder). Secrets you type are not shown and are never printed.\n' >&2

ask STACK 'Which stack is this VM for? staging or production:' 0 1 is_stack
ask APP_ORIGIN 'Public address of this stack, like https://<host> (no / at the end):' 0 1 is_origin
ask CLOUDFLARE_TUNNEL_TOKEN 'Cloudflare Tunnel token for this stack:' 1 1 any
ask TURNSTILE_SITE_KEY 'Turnstile site key (public):' 0 0 any
ask TURNSTILE_SECRET_KEY 'Turnstile secret key:' 1 0 any
ask SENTRY_DSN 'Sentry address (DSN) of the one project for the server and the browser, https:' 0 0 is_https_dsn
ask SMTP_HOST 'SMTP host for admin emails:' 0 0 any
SMTP_PORT=''
# Registration attempts per address per 10 minutes; empty means the default (600). Not asked.
REGISTRATION_RATE_LIMIT=''
# Organiser sign-ups per address per hour (PLT-004 item 4); empty means the default (10). Not asked.
SIGNUP_RATE_LIMIT=''
SMTP_USER=''
SMTP_PASS=''
SMTP_FROM=''
if [ -n "$SMTP_HOST" ]; then
  ask SMTP_PORT 'SMTP port (587 or 465):' 0 1 is_port 587
  ask SMTP_USER 'SMTP user:' 0 0 any
  ask SMTP_PASS 'SMTP password:' 1 0 any
  ask SMTP_FROM 'Sender address, like noreply@<domain>:' 0 1 is_email
fi
ask ADMIN_1_EMAIL 'Admin 1 email:' 0 1 is_email
ask_password ADMIN_1_PASSWORD 'Admin 1 password'
ask ADMIN_1_NAME 'Admin 1 name:' 0 0 any 'Admin One'
ask ADMIN_2_EMAIL 'Admin 2 email:' 0 1 is_email
ask_password ADMIN_2_PASSWORD 'Admin 2 password'
ask ADMIN_2_NAME 'Admin 2 name:' 0 0 any 'Admin Two'
# R2 (ADM-015, ADM-017, SPN-003): diploma templates and sponsor logos. All four or none: a partial set stops the app.
ask R2_ACCOUNT_ID 'Cloudflare R2 account ID for uploads: diploma templates and sponsor logos (32 hex chars):' 0 0 is_hex32
R2_ACCESS_KEY_ID=''
R2_SECRET_ACCESS_KEY=''
R2_BUCKET=''
R2_JURISDICTION=''
if [ -n "$R2_ACCOUNT_ID" ]; then
  ask R2_ACCESS_KEY_ID 'R2 uploads access key ID:' 1 1 any
  ask R2_SECRET_ACCESS_KEY 'R2 uploads secret access key:' 1 1 any
  ask R2_BUCKET 'R2 uploads bucket name:' 0 1 is_bucket
  ask R2_JURISDICTION 'R2 uploads jurisdiction (eu, or Enter for default):' 0 0 is_r2_jurisdiction
fi
ask GEMINI_API_KEY 'Gemini API key for diploma template analysis:' 1 0 any
GEMINI_MODEL=''
if [ -n "$GEMINI_API_KEY" ]; then
  ask GEMINI_MODEL 'Gemini model (Enter for gemini-3.5-flash):' 0 0 is_gemini_model
fi
# Backups (PLT-007, compose/backup.sh): optional on a single VM; without them the dumps stay on the VM only.
ask BACKUP_ENDPOINT 'Backup bucket endpoint, https://<account>.eu.r2.cloudflarestorage.com:' 0 0 is_https_url
BACKUP_BUCKET_NAME=''
BACKUP_KEY_ID=''
BACKUP_KEY_SECRET=''
BACKUP_AGE_RECIPIENT=''
BACKUP_BUCKET=''
if [ -n "$BACKUP_ENDPOINT" ]; then
  ask BACKUP_BUCKET_NAME 'Backup bucket name (private, EU, not the uploads bucket):' 0 1 is_bucket
  ask BACKUP_KEY_ID 'Backup token key id (Object Read & Write, scoped to that one bucket):' 1 1 any
  ask BACKUP_KEY_SECRET 'Backup token secret:' 1 1 any
  ask BACKUP_AGE_RECIPIENT 'age public key the backups are encrypted to (age1...):' 0 1 is_age
  # <rclone remote>:<bucket>; the remote is in backup_rclone.conf next to the .env.
  BACKUP_BUCKET="r2:$BACKUP_BUCKET_NAME"
fi

# ---------------------------------------------------------------- secrets

POSTGRES_USER=tournaments
POSTGRES_DB=tournaments
# Hex has no characters that need escaping inside DATABASE_URL.
POSTGRES_PASSWORD=$(openssl rand -hex 24)
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
REFEREE_COOKIE_SECRET=$(openssl rand -hex 32)
# PLT-013: the key of the stored referee PIN copy and the stored personal-link copies, 32 bytes as 64 hex characters.
PIN_ENCRYPTION_KEY=$(openssl rand -hex 32)
[ "${#POSTGRES_PASSWORD}" -eq 48 ] && [ "${#BETTER_AUTH_SECRET}" -eq 64 ] && [ "${#REFEREE_COOKIE_SECRET}" -eq 64 ] &&
  [ "${#PIN_ENCRYPTION_KEY}" -eq 64 ] ||
  die 'openssl did not give random values'
DATABASE_URL="postgresql://$POSTGRES_USER:$POSTGRES_PASSWORD@postgres:5432/$POSTGRES_DB"

# ---------------------------------------------------------------- write

# Single quotes keep $, # and quotes literal in a Compose env file.
line() { printf "%s='%s'\n" "$1" "$2"; }

CONTENT=$(
  printf '# Created by compose/init-env.sh. Secrets: keep out of the repository, chats and issues.\n'
  printf '# IMAGE_TAG is not here: compose/deploy.sh sets it.\n'
  line STACK "$STACK"
  line NODE_ENV production
  line PORT 3000
  line APP_ORIGIN "$APP_ORIGIN"
  line POSTGRES_USER "$POSTGRES_USER"
  line POSTGRES_PASSWORD "$POSTGRES_PASSWORD"
  line POSTGRES_DB "$POSTGRES_DB"
  line DATABASE_URL "$DATABASE_URL"
  line BETTER_AUTH_SECRET "$BETTER_AUTH_SECRET"
  line REFEREE_COOKIE_SECRET "$REFEREE_COOKIE_SECRET"
  line PIN_ENCRYPTION_KEY "$PIN_ENCRYPTION_KEY"
  line CLOUDFLARE_TUNNEL_TOKEN "$CLOUDFLARE_TUNNEL_TOKEN"
  line TURNSTILE_SITE_KEY "$TURNSTILE_SITE_KEY"
  line TURNSTILE_SECRET_KEY "$TURNSTILE_SECRET_KEY"
  line SENTRY_DSN "$SENTRY_DSN"
  line REGISTRATION_RATE_LIMIT "$REGISTRATION_RATE_LIMIT"
  line SIGNUP_RATE_LIMIT "$SIGNUP_RATE_LIMIT"
  line SMTP_HOST "$SMTP_HOST"
  line SMTP_PORT "$SMTP_PORT"
  line SMTP_USER "$SMTP_USER"
  line SMTP_PASS "$SMTP_PASS"
  line SMTP_FROM "$SMTP_FROM"
  line ADMIN_1_EMAIL "$ADMIN_1_EMAIL"
  line ADMIN_1_PASSWORD "$ADMIN_1_PASSWORD"
  line ADMIN_1_NAME "$ADMIN_1_NAME"
  line ADMIN_2_EMAIL "$ADMIN_2_EMAIL"
  line ADMIN_2_PASSWORD "$ADMIN_2_PASSWORD"
  line ADMIN_2_NAME "$ADMIN_2_NAME"
  line R2_ACCOUNT_ID "$R2_ACCOUNT_ID"
  line R2_ACCESS_KEY_ID "$R2_ACCESS_KEY_ID"
  line R2_SECRET_ACCESS_KEY "$R2_SECRET_ACCESS_KEY"
  line R2_BUCKET "$R2_BUCKET"
  line R2_JURISDICTION "$R2_JURISDICTION"
  line GEMINI_API_KEY "$GEMINI_API_KEY"
  line GEMINI_MODEL "$GEMINI_MODEL"
  line BACKUP_AGE_RECIPIENT "$BACKUP_AGE_RECIPIENT"
  line BACKUP_BUCKET "$BACKUP_BUCKET"
)

# rclone's config for the backup bucket: only the remote `r2`, with the token scoped to the one bucket.
RCLONE_CONTENT=$(
  printf '# Created by compose/init-env.sh: the backup bucket token. Keep it with the .env, mode 600.\n'
  printf '[r2]\n'
  printf 'type = s3\n'
  printf 'provider = Cloudflare\n'
  printf 'access_key_id = %s\n' "$BACKUP_KEY_ID"
  printf 'secret_access_key = %s\n' "$BACKUP_KEY_SECRET"
  printf 'endpoint = %s\n' "$BACKUP_ENDPOINT"
  printf 'acl = private\n'
  printf 'no_check_bucket = true\n'
)

umask 077
# noclobber makes the creation fail if the file appeared in the meantime.
if ! (set -C && : >"$TARGET") 2>/dev/null; then
  die "$TARGET appeared while the questions were answered. Nothing was changed."
fi
chmod 600 "$TARGET"
printf '%s\n' "$CONTENT" >"$TARGET"
if [ -n "$BACKUP_ENDPOINT" ]; then
  if ! (set -C && : >"$RCLONE_FILE") 2>/dev/null; then
    die "$RCLONE_FILE appeared while the questions were answered. The .env was written; backup_rclone.conf was not."
  fi
  chmod 600 "$RCLONE_FILE"
  printf '%s\n' "$RCLONE_CONTENT" >"$RCLONE_FILE"
  printf '\nWritten: %s and %s (mode 600), for the %s stack\n' "$TARGET" "$RCLONE_FILE" "$STACK" >&2
else
  printf '\nWritten: %s (mode 600), for the %s stack\n' "$TARGET" "$STACK" >&2
fi
printf 'Generated: POSTGRES_PASSWORD, BETTER_AUTH_SECRET, REFEREE_COOKIE_SECRET, PIN_ENCRYPTION_KEY (values are not shown).\n' >&2
printf 'Keep a copy of the written files in a password manager. Nothing else holds the secrets.\n' >&2
if [ -z "$R2_ACCOUNT_ID" ]; then
  printf 'Note: no R2 bucket. Diploma template and sponsor logo uploads are off.\n' >&2
fi
if [ -z "$BACKUP_ENDPOINT" ]; then
  printf 'Note: no backup bucket. Backups stay on this VM only.\n' >&2
fi
if [ -z "$TURNSTILE_SECRET_KEY" ] || [ -z "$TURNSTILE_SITE_KEY" ]; then
  printf 'Warning: Turnstile is not complete. Without both keys every registration is refused.\n' >&2
fi
printf 'Next: sh %s/deploy.sh %s <image-tag>\n' "$SCRIPT_DIR" "$STACK" >&2
