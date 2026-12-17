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

FROM node:22-alpine AS runner
ENV NODE_ENV=production
WORKDIR /app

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
