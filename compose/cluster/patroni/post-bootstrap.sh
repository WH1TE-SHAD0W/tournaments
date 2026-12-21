#!/bin/sh
# compose/cluster/patroni/post-bootstrap.sh — run once by Patroni on the node that creates the cluster
# (bootstrap.post_bootstrap). Creates what compose/production.yml gets from the postgres image and
# compose/init.sql: the app role `tournaments`, its database, and the unaccent extension. The schema
# itself comes from the `migrate` service, as everywhere else (no migration here).
#
# Patroni passes a connection string as $1; the local socket with peer auth is used instead, so no
# password is ever on a command line: psql reads the app password from the environment (\getenv).
set -eu

[ -n "${POSTGRES_APP_PASSWORD:-}" ] || {
  printf 'post-bootstrap: POSTGRES_APP_PASSWORD is not set\n' >&2
  exit 1
}

export PGHOST=/var/run/postgresql PGUSER=postgres

psql -v ON_ERROR_STOP=1 -q -d postgres <<'SQL'
\getenv app_password POSTGRES_APP_PASSWORD
-- A failing statement must not reach the server log with the password in it.
SET log_min_error_statement = panic;
SELECT format('CREATE ROLE tournaments LOGIN PASSWORD %L', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tournaments')
\gexec
SELECT 'CREATE DATABASE tournaments OWNER tournaments'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'tournaments')
\gexec
SQL

psql -v ON_ERROR_STOP=1 -q -d tournaments -c 'CREATE EXTENSION IF NOT EXISTS unaccent'
printf 'post-bootstrap: role, database and unaccent ready\n' >&2
