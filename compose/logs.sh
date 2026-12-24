#!/bin/sh
# Read one service's log of all nodes together, in order of time (PLT-005 item 5). Run it on your own machine.
#
#   sh compose/logs.sh --nodes FILE [--service NAME] [--grep TEXT] [--since TIME] [--sudo]
#   sh compose/logs.sh [the same options] NAME=ADDRESS [NAME=ADDRESS ...]
#
#   --nodes FILE    one node per line: its name, a space, its address; empty lines and lines with # are skipped.
#                   Keep the file outside the repository, which is public: no address or user name belongs in it.
#   NAME=ADDRESS    the same without a file. ADDRESS is what ssh takes: <ssh-user>@<vm-address>, or a Host of your
#                   ~/.ssh/config (also the place for a key file or a port).
#   --service NAME  app (the default), migrate (not on the cluster), cloudflared, postgres, patroni, etcd or
#                   haproxy. cloudflared also finds the two of a single-node stack; postgres also finds the cluster's
#                   patroni.
#   --grep TEXT     only the lines that hold TEXT exactly as given, such as a request id. TEXT never leaves this
#                   machine: the lines are compared here.
#   --since TIME    30m or 2h (that long ago), or 2026-12-29T10:15:00+01:00. A clock time needs its zone (Z is UTC).
#   --sudo          use sudo for Docker on the nodes, when the SSH user is not in the docker group. The password is
#                   asked once and not shown (leave it empty when sudo asks for none).
#
# Each line is: the node's name, Docker's time (UTC), the log line. The order between two nodes is only as exact as
# their clocks. One VM with a single-node stack works the same way, with one node.
# It only reads: `docker ps` and `docker logs` on the nodes, and no file is written here or there. A node must already be
# in your known_hosts (log in to it once), because this script never adds one.
# Exit codes: 0 every node was read, 1 a node could not be read or lines are missing, 2 wrong use.

set -eu
LC_ALL=C
export LC_ALL

usage() {
  printf 'logs: %s\n' "$*" >&2
  printf 'usage: sh compose/logs.sh (--nodes FILE | NAME=ADDRESS ...) [--service NAME] [--grep TEXT] [--since TIME] [--sudo]\n' >&2
  exit 2
}
say() { printf 'logs: %s\n' "$*" >&2; }

NEWLINE='
'
SERVICE=app
TEXT=''
SINCE=''
SUDO=''
NODES=''

add_node() {
  case $1 in '' | *[!A-Za-z0-9_.-]*) usage 'a node name may hold only letters, digits, dots, - and _' ;; esac
  case $2 in '' | -* | *[!A-Za-z0-9_.:@%-]*) usage "the address of $1 is not one that ssh takes" ;; esac
  case "$NEWLINE$NODES" in *"$NEWLINE$1 "*) usage "the node $1 is there twice" ;; esac
  NODES="$NODES$1 $2$NEWLINE"
}

while [ $# -gt 0 ]; do
  case $1 in
    --nodes | --service | --grep | --since) [ $# -ge 2 ] && [ -n "$2" ] || usage "$1 needs a value" ;;
  esac
  case $1 in
    --nodes)
      [ -f "$2" ] && [ -r "$2" ] || usage 'the file of --nodes cannot be read'
      while read -r name address rest || [ -n "$name" ]; do
        case $name in '' | '#'*) continue ;; esac
        case $rest in '' | '#'*) ;; *) usage "the line of $name in the nodes file has more than a name and an address" ;; esac
        add_node "$name" "$address"
      done <"$2"
      shift 2 ;;
    --service) SERVICE=$2; shift 2 ;;
    --grep) TEXT=$2; shift 2 ;;
    --since) SINCE=$2; shift 2 ;;
    --sudo) SUDO=1; shift ;;
    -*) usage "unknown option $1" ;;
    *=*) add_node "${1%%=*}" "${1#*=}"; shift ;;
    *) usage 'a node is given as NAME=ADDRESS' ;;
  esac
done
[ -n "$NODES" ] || usage 'name the nodes with --nodes FILE or NAME=ADDRESS'
case $TEXT in *"$NEWLINE"*) usage '--grep takes one line' ;; esac

# Only these names and a checked time go into the command for the nodes.
case $SERVICE in
  app | migrate | patroni | etcd | haproxy) SERVICES=$SERVICE ;;
  cloudflared) SERVICES='cloudflared cloudflared-1 cloudflared-2' ;;
  postgres) SERVICES='postgres patroni' ;;
  *) usage 'the service is one of app, migrate, cloudflared, postgres, patroni, etcd, haproxy' ;;
esac
if [ -n "$SINCE" ]; then
  case $SINCE in *[!0-9TZhms:+-]*) SINCE_OK='' ;; *) SINCE_OK=1 ;; esac
  [ -n "$SINCE_OK" ] && printf '%s\n' "$SINCE" | grep -Eq \
    '^([0-9]+[hms])+$|^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2})?(Z|[+-][0-9]{2}:[0-9]{2})$' ||
    usage '--since takes 30m, 2h or a time with its zone, such as 2026-12-29T10:15:00+01:00'
fi

# What runs on a node. It holds no single quote, so it can stand in single quotes there. $1 is the time or empty, the
# rest are the service names.
# shellcheck disable=SC2016
ON_NODE='since=$1; shift; ids=""
for service in "$@"; do
  more=$(docker ps -a -q --filter name=tournaments_ --filter "label=com.docker.compose.service=$service") || exit 1
  ids="$ids $more"
done
[ -n "$(echo $ids)" ] || { echo "no container of this service on the node" >&2; exit 1; }
status=0
for id in $ids; do docker logs --timestamps ${since:+--since "$since"} "$id" 2>&1 || status=1; done
exit $status'
COMMAND="sh -c '$ON_NODE' sh '$SINCE' $SERVICES"
PASSWORD=''
if [ -n "$SUDO" ]; then
  COMMAND="sudo -S -p '' $COMMAND"
  if [ -t 0 ]; then
    TERMINAL=$(stty -g)
    trap 'stty "$TERMINAL"' EXIT
    trap 'exit 130' INT TERM QUIT HUP
    printf 'sudo password on the nodes: ' >&2
    stty -echo
    IFS= read -r PASSWORD || :
    stty "$TERMINAL"
    trap - EXIT INT TERM QUIT HUP
    printf '\n' >&2
    say 'reading the nodes; if sudo asks again below, type nothing.'
  else
    IFS= read -r PASSWORD || :
  fi
fi

case $SERVICE in
  cloudflared)
    say 'PRIVATE (PRV-005 item 6): these lines can hold the token of a personal link or of an e-mailed admin link.' ;;
  postgres | patroni)
    say 'PRIVATE (PRV-005 item 5): these lines can hold personal data.' ;;
esac
case $SERVICE in
  cloudflared | postgres | patroni) say 'Never paste a line of them into an issue, a chat, a document or a support request.' ;;
esac

# The password goes through standard input, so it is in no process list. printf is part of the shell.
read_node() {
  printf '%s\n' "$PASSWORD" |
    ssh -T -o ConnectTimeout=10 -o ServerAliveInterval=5 -o ServerAliveCountMax=3 \
      -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -- "$1" "$COMMAND"
}

# Reads one node's lines and prints "node time line" for those that hold TEXT. A line without Docker's time is a message
# of Docker itself and goes to standard error. TEXT comes through the environment, where awk changes nothing in it.
keep_lines() {
  LOG_NODE=$1 LOG_TEXT=$TEXT awk '
    $1 !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9:.]+Z$/ {
      print "logs: " ENVIRON["LOG_NODE"] ": " $0 | "cat >&2"; next
    }
    ENVIRON["LOG_TEXT"] == "" || index(substr($0, length($1) + 2), ENVIRON["LOG_TEXT"]) {
      print ENVIRON["LOG_NODE"] " " $0
    }'
}

# Lines go to 3 (the reader), the names of nodes that failed to 4 (MISSING). sort holds everything in memory: with
# /dev/null as its folder it fails instead of writing a temporary file.
exec 3>&1
MISSING=$(
  {
    printf '%s' "$NODES" | while read -r name address; do
      { read_node "$address" </dev/null || printf '%s\n' "$name" >&4; } |
        keep_lines "$name" || printf '%s\n' "$name" >&4
    done | { sort -s -S 1G -T /dev/null -k 2,2 >&3 || printf '%s\n' '(sort)' >&4; }
  } 4>&1
)
[ -n "$MISSING" ] || exit 0
for name in $(printf '%s\n' "$MISSING" | uniq); do
  if [ "$name" = '(sort)' ]; then
    say 'NOT ALL LINES were printed. If there are too many, use --since or --grep.'
  else
    say "NOT READ, or not to the end: $name. What it holds may be missing above."
  fi
done
exit 1
