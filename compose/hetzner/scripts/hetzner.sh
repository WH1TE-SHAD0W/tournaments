#!/bin/sh
# The Hetzner production VM, one command per step (PLT-018). Run from your WSL clone (not under /mnt/c).
#
#   sh compose/hetzner/scripts/hetzner.sh setup                 prepare the VM (Docker, firewall, keys-only SSH, clone)
#   sh compose/hetzner/scripts/hetzner.sh env                   write the VM's .env with compose/init-env.sh (asks you)
#   sh compose/hetzner/scripts/hetzner.sh deploy <sha|latest>   deploy a full commit SHA; latest = newest green main run
#   sh compose/hetzner/scripts/hetzner.sh rollback <sha>        roll back to a known good full SHA
#   sh compose/hetzner/scripts/hetzner.sh backups               one backup, then the 5-minute cron line
#   sh compose/hetzner/scripts/hetzner.sh status                show the commit, containers, firewall, backups
#   sh compose/hetzner/scripts/hetzner.sh latest                print the newest SHA whose main run succeeded
#
# Settings (environment): INVENTORY (default ~/.config/tournaments/inventory.hetzner.yml), ANSIBLE_VENV (default
# ~/.venvs/tournaments-ansible, the pinned Ansible of compose/ansible/requirements.txt). Extra arguments after the
# command go to ansible-playbook (for example -v). Never prints a secret: the .env is written on the VM only.

set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
INVENTORY=${INVENTORY:-$HOME/.config/tournaments/inventory.hetzner.yml}
ANSIBLE_VENV=${ANSIBLE_VENV:-$HOME/.venvs/tournaments-ansible}

die() {
  printf 'hetzner: %s\n' "$*" >&2
  exit 1
}

usage() {
  sed -n '4,10p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 1
}

need_inventory() {
  [ -f "$INVENTORY" ] ||
    die "no inventory at $INVENTORY. Copy compose/hetzner/inventory.example.yml there and fill it in (or set INVENTORY)."
  [ -x "$ANSIBLE_VENV/bin/ansible-playbook" ] ||
    die "no Ansible in $ANSIBLE_VENV. Install it: python3 -m venv $ANSIBLE_VENV && $ANSIBLE_VENV/bin/pip install -r compose/ansible/requirements.txt"
}

play() {
  need_inventory
  cd "$HERE"
  exec "$ANSIBLE_VENV/bin/ansible-playbook" -i "$INVENTORY" "$@"
}

# One value of the inventory's one host: ansible_host, ansible_user, ansible_ssh_private_key_file or repo_url.
host_var() {
  need_inventory
  cd "$HERE"
  "$ANSIBLE_VENV/bin/ansible-inventory" -i "$INVENTORY" --list 2>/dev/null |
    "$ANSIBLE_VENV/bin/python" -c '
import json, sys
inv = json.load(sys.stdin)
hosts = inv.get("tournaments_hetzner", {}).get("hosts", [])
if len(hosts) != 1:
    sys.exit("the inventory must have exactly one host in tournaments_hetzner")
print(inv["_meta"]["hostvars"][hosts[0]].get(sys.argv[1], ""))
' "$1"
}

# The newest commit on main whose main run succeeded, so its images are in GHCR.
latest_sha() {
  repo=$(host_var repo_url | sed -n 's#^https://github.com/\([^/]*/[^/.]*\)\(\.git\)\{0,1\}/\{0,1\}$#\1#p')
  [ -n "$repo" ] || die "repo_url in the inventory must look like https://github.com/<owner>/tournaments.git"
  curl -fsS "https://api.github.com/repos/$repo/actions/workflows/main.yml/runs?branch=main&status=success&per_page=1" |
    "$ANSIBLE_VENV/bin/python" -c 'import json,sys; r=json.load(sys.stdin)["workflow_runs"]; print(r[0]["head_sha"] if r else "")'
}

full_sha() {
  printf '%s' "$1" | grep -Eq '^[0-9a-f]{40}$' || die "a full 40-character commit SHA is needed, not '$1'."
}

cmd=${1:-}
[ $# -gt 0 ] && shift
case $cmd in
  setup) play setup.yml "$@" ;;
  deploy | rollback)
    sha=${1:-}
    [ -n "$sha" ] || die "$cmd needs a full commit SHA (deploy also takes latest)."
    shift
    if [ "$cmd" = deploy ] && [ "$sha" = latest ]; then
      sha=$(latest_sha)
      [ -n "$sha" ] || die "no successful main run was found."
      printf 'hetzner: the newest green main run is %s\n' "$sha" >&2
    fi
    full_sha "$sha"
    play "$cmd.yml" -e "release_sha=$sha" "$@"
    ;;
  backups) play backups.yml "$@" ;;
  status) play status.yml "$@" ;;
  latest) latest_sha ;;
  env)
    if [ "$(host_var ansible_connection)" = local ]; then
      exec sudo -u deploy sh /srv/tournaments/repo/compose/init-env.sh
    fi
    address=$(host_var ansible_host)
    user=$(host_var ansible_user)
    key=$(host_var ansible_ssh_private_key_file)
    [ -n "$address" ] && [ -n "$user" ] && [ -n "$key" ] || die "the inventory host needs ansible_host, ansible_user and ansible_ssh_private_key_file."
    exec ssh -t -i "$key" "$user@$address" sudo -u deploy sh /srv/tournaments/repo/compose/init-env.sh
    ;;
  *) usage ;;
esac
