# syntax=docker/dockerfile:1.7
# The API server (apps/server, Hono on Node) for its own Railway service
# (runbook Phase 2d, T-0568). Build context is the repo root:
#
#   docker build -f apps/server/Dockerfile .
#
# On Railway set RAILWAY_DOCKERFILE_PATH=apps/server/Dockerfile on the
# server service; the web service keeps the root Dockerfile. The image
# carries the server bundle and the predeploy bundle (migrate, seed-if-empty,
# backfill-handles, invalidate-stale-combine-runs, compute-daily-difficulty),
# so the server can migrate before it deploys. Deploy checklist:
# docs/runbooks/11_12_2026-SERVER-DEPLOY.md.

ARG NODE_VERSION=22-alpine

# -- deps ---------------------------------------------------------------------
FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json* .npmrc* ./
COPY packages ./packages
COPY apps/server/package.json ./apps/server/package.json
# No BuildKit cache mount: Railway only accepts one whose id carries the
# service's own id (see the root Dockerfile), which this service doesn't have
# until it's created. Add `--mount=type=cache,id=s/<server service id>-/root/.npm,target=/root/.npm`
# once it exists if builds are slow.
RUN npm ci --no-audit --no-fund

# -- build --------------------------------------------------------------------
FROM node:${NODE_VERSION} AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# One CommonJS file each: the server (apps/server/build.mjs fails if Next is
# imported) and the predeploy scripts (scripts/build-scripts.mjs).
RUN node apps/server/build.mjs \
    && node scripts/build-scripts.mjs

# -- runtime ------------------------------------------------------------------
FROM node:${NODE_VERSION} AS runtime
WORKDIR /app
# LISTEN_HOST `::` takes IPv6 and IPv4, so Railway's private network reaches
# it on any environment (older ones are IPv6 only). PORT 4000 as in compose;
# set PORT on the service too so SERVER_ORIGIN on the web can name it.
# NODE_OPTIONS: same Happy Eyeballs fix as the web image (T-0390), for
# outbound calls to Resend and PostHog.
ENV NODE_ENV=production \
    PORT=4000 \
    LISTEN_HOST=:: \
    NODE_OPTIONS=--network-family-autoselection-attempt-timeout=1000
RUN addgroup -g 1001 -S nodejs && adduser -S -u 1001 -G nodejs server

COPY --from=build --chown=server:nodejs /app/apps/server/dist ./dist
# Predeploy: the bundles, the migration SQL and the chain script. The
# bundles keep `postgres` external, so ship that package too (the server
# bundle inlines its own copy).
COPY --from=build --chown=server:nodejs /app/dist-scripts ./dist-scripts
COPY --from=build --chown=server:nodejs /app/drizzle ./drizzle
COPY --from=build --chown=server:nodejs /app/apps/server/predeploy.sh ./scripts/predeploy.sh
COPY --from=build --chown=server:nodejs /app/node_modules/postgres ./node_modules/postgres

USER server
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--enable-source-maps", "dist/index.js"]
