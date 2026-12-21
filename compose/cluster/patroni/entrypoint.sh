#!/bin/sh
# compose/cluster/patroni/entrypoint.sh — renders /etc/patroni/patroni.yml from the template and the
# environment, then starts Patroni as the postgres user (PLT-015). Never prints a value.
#
# Mounted read-only by cluster.yml; the image itself (patroni/Dockerfile, #1351) is not changed.
set -eu

TEMPLATE=${PATRONI_TEMPLATE:-/etc/patroni-template/patroni.yml.tmpl}
CONFIG=/etc/patroni/patroni.yml
DATA=/var/lib/postgresql/data

die() {
  printf 'patroni-entrypoint: %s\n' "$*" >&2
  exit 1
}

[ -r "$TEMPLATE" ] || die "the template $TEMPLATE is missing"
case ${NOFAILOVER:-} in
  true | false) ;;
  *) die 'NOFAILOVER must be true or false' ;;
esac

# Each placeholder (dollar, braces, NAME) in the template is replaced by the variable's value. A missing, empty or unsafe value
# stops the container; the error names the variable, never its value. The generated secrets are hex,
# so the narrow character set costs nothing and keeps the YAML unambiguous.
render() {
  python3 - "$TEMPLATE" "$1" <<'PY'
import os, re, sys
src, dst = sys.argv[1], sys.argv[2]
text = open(src, encoding="utf-8").read()
safe = re.compile(r"^[A-Za-z0-9._-]+$")
def sub(m):
    name = m.group(1)
    value = os.environ.get(name, "")
    if not value:
        sys.exit("patroni-entrypoint: %s is not set" % name)
    if not safe.match(value):
        sys.exit("patroni-entrypoint: %s has characters other than letters, digits, '.', '_' or '-'" % name)
    return value
out = re.sub(r"\$\{([A-Z_][A-Z0-9_]*)\}", sub, text)
fd = os.open(dst, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as f:
    f.write(out)
PY
}

if [ "$(id -u)" = 0 ]; then
  mkdir -p /etc/patroni "$DATA" /var/run/postgresql
  render "$CONFIG"
  chown postgres:postgres /etc/patroni "$CONFIG" "$DATA" /var/run/postgresql
  chmod 700 /etc/patroni "$DATA"
  exec gosu postgres patroni "$CONFIG"
fi

render "$CONFIG"
exec patroni "$CONFIG"
