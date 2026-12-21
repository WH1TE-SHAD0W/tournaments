#!/bin/sh
# compose/cluster/watchdog/watchdog.sh — a node takes itself out of the tunnel while its app is
# unhealthy (PLT-016).
#
# Runs on the VM under systemd (tournaments-watchdog.service, Restart=always), never in a container,
# so no container needs the Docker socket (PLT-016 item 2). Every second it reads the Docker health of
# this node's app and whether this node's cloudflared runs:
#   - app not healthy (unhealthy, starting, stopped, no health check, or no app container) and the tunnel
#     runs: stop cloudflared, so Cloudflare sends requests only to the other nodes;
#   - app healthy and the tunnel is stopped: start cloudflared again.
# The app's health check runs every 2 s with 2 retries (compose/cluster/cluster.yml), so the tunnel
# is off within about 3 s of the app turning unhealthy: at most one 1 s poll plus a 2 s stop.
#
# It touches only the two containers named below: never Postgres, Patroni, etcd, HAProxy or
# Tailscale, and it never runs `docker compose` (PLT-016 item 3). It prints one line per change of
# state to stdout, which systemd writes to the journal; a failing stop or start is printed once until
# it changes or succeeds. The lines hold only Docker's health word, no names or other data.
#
# A deploy stops this service before it stops cloudflared and starts it again afterwards (#1355).
# To keep a node out of the tunnel by hand, stop this service first, or it starts cloudflared again.
#
# Test-only settings: WATCHDOG_INTERVAL (seconds between polls, default 1) and WATCHDOG_LOOPS (stop
# after that many polls; default 0, run for ever).
set -u

APP=tournaments_cluster_app
TUNNEL=tournaments_cluster_cloudflared
INTERVAL=${WATCHDOG_INTERVAL:-1}
LOOPS=${WATCHDOG_LOOPS:-0}
# cloudflared would otherwise wait up to its 30 s grace period for open requests; the spec gives 6 s.
STOP_TIMEOUT=2

case "$INTERVAL" in '' | *[!0-9.]* | *.*.* | .* | *.) echo "watchdog: WATCHDOG_INTERVAL must be a number of seconds" >&2; exit 2 ;; esac
case "$LOOPS" in '' | *[!0-9]*) echo "watchdog: WATCHDOG_LOOPS must be a whole number" >&2; exit 2 ;; esac

# A hung Docker daemon must not hang the loop: give every call a deadline (`timeout`, coreutils on the
# VMs; without it the calls run with no deadline).
d() {
  limit=$1
  shift
  if command -v timeout >/dev/null 2>&1; then
    timeout "$limit" docker "$@"
  else
    docker "$@"
  fi
}

health() {
  # A stopped app may keep its last health word, so a container that is not running is `stopped`.
  h=$(d 3 inspect --type container -f '{{if not .State.Running}}stopped{{else if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$APP" 2>/dev/null) || h=missing
  case "$h" in healthy | unhealthy | starting | none | stopped) ;; *) h=missing ;; esac
  echo "$h"
}

tunnel_running() {
  [ "$(d 3 inspect --type container -f '{{.State.Running}}' "$TUNNEL" 2>/dev/null)" = true ]
}

failed=''
fail() {
  [ "$1" = "$failed" ] || echo "$1"
  failed=$1
}

trap 'exit 0' TERM INT

n=0
while :; do
  h=$(health)
  if [ "$h" = healthy ]; then
    if tunnel_running; then
      failed=''
    else
      if d 10 start "$TUNNEL" >/dev/null 2>&1; then
        echo "app healthy: tunnel on"
        failed=''
      else
        fail "app healthy: tunnel start failed"
      fi
    fi
  elif ! tunnel_running; then
    failed=''
  else
    if d $((STOP_TIMEOUT + 8)) stop -t "$STOP_TIMEOUT" "$TUNNEL" >/dev/null 2>&1; then
      echo "app $h: tunnel off"
      failed=''
    else
      fail "app $h: tunnel stop failed"
    fi
  fi
  n=$((n + 1))
  [ "$LOOPS" -gt 0 ] && [ "$n" -ge "$LOOPS" ] && exit 0
  sleep "$INTERVAL"
done
