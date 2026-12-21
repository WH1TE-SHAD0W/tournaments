# Postgres under Patroni for the production cluster (PLT-015, #1351). Built by CI on pull requests
# (no push) and pushed to GHCR from main as ghcr.io/<owner>/tournaments-patroni:<full commit SHA>.
# Patroni reads /etc/patroni/patroni.yml; the stack (#1354) renders it there at container start.
FROM postgres:16.16-bookworm

ARG PATRONI_VERSION=4.1.6
ARG PSYCOPG_VERSION=3.3.10

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv \
 && apt-get clean && rm -r /var/lib/apt/lists/* \
 && python3 -m venv /opt/patroni \
 && /opt/patroni/bin/pip install --no-cache-dir \
      "patroni[etcd3]==${PATRONI_VERSION}" "psycopg[binary]==${PSYCOPG_VERSION}" \
 && install -d -o postgres -g postgres -m 0750 /etc/patroni

ENV PATH=/opt/patroni/bin:$PATH
USER postgres
EXPOSE 5432 8008
# Patroni runs as PID 1 and starts Postgres itself; the base image's entrypoint is not used.
ENTRYPOINT []
CMD ["patroni", "/etc/patroni/patroni.yml"]
