FROM node:22-alpine AS builder
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/rules/package.json ./packages/rules/
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/

RUN pnpm install --frozen-lockfile

COPY packages/rules ./packages/rules
COPY apps/server ./apps/server
COPY apps/web ./apps/web

RUN pnpm -r run build
RUN pnpm --config.inject-workspace-packages=true deploy --filter @tournaments/server --prod /prod/server

# pg_dump and pg_restore for the database copy in the console (ADM-023), from the image the database itself runs
# (postgres:16-alpine, compose/production.yml), so their version always fits: a newer pg_dump would write files that
# version 16 cannot read. Their libraries and loader come along, so nothing depends on the runner's own (about 10 MB).
FROM postgres:16-alpine AS pgclient
RUN mkdir -p /pgclient/lib \
 && cp /usr/local/bin/pg_dump /usr/local/bin/pg_restore /pgclient/ \
 && ldd /pgclient/pg_dump /pgclient/pg_restore \
  | awk '/=> \//{print $3} /^[[:space:]]*\/lib\/ld-musl/{print $1}' | sort -u | xargs -I{} cp -L {} /pgclient/lib/ \
 && mkdir /pgclient/bin \
 && for tool in pg_dump pg_restore; do \
      printf '#!/bin/sh\nexec /opt/pgclient/lib/ld-musl-%s.so.1 --library-path /opt/pgclient/lib /opt/pgclient/%s "$@"\n' \
        "$(uname -m)" "$tool" > "/pgclient/bin/$tool"; \
    done \
 && chmod 755 /pgclient/bin/*

FROM node:22-alpine AS runner
ENV NODE_ENV=production
ENV PATH=$PATH:/opt/pgclient/bin
WORKDIR /app

COPY --from=pgclient /pgclient /opt/pgclient
# Fails the build, not an export on event day, when the programs do not run in this image.
RUN pg_dump --version && pg_restore --version

COPY --from=builder --chown=node:node /prod/server/package.json ./apps/server/package.json
COPY --from=builder --chown=node:node /prod/server/node_modules ./apps/server/node_modules
# pnpm deploy copies the rules package with its TypeScript entry point, which Node cannot load
# from node_modules; overlay the compiled build (index.js and a manifest pointing at it).
COPY --from=builder --chown=node:node /app/packages/rules/dist ./apps/server/node_modules/@tournaments/rules
COPY --from=builder --chown=node:node /app/apps/server/dist ./apps/server/dist
# SQL migration files, applied by apps/server/dist/db/migrate.js (PLT-008 AC2).
COPY --from=builder --chown=node:node /app/apps/server/migrations ./apps/server/migrations
COPY --from=builder --chown=node:node /app/apps/web/dist ./apps/web/dist

USER node
EXPOSE 3000
CMD ["node", "apps/server/dist/index.js"]
