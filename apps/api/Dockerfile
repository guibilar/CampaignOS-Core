# syntax=docker/dockerfile:1
#
# Build context must be the monorepo root, e.g.:
#   docker build -f apps/api/Dockerfile -t campaignos-api .
#
# Runs the API through `tsx` against TypeScript source rather than the
# `tsc` build output: this repo's tsconfig uses "moduleResolution": "Bundler"
# with extensionless relative imports, which plain Node's ESM loader cannot
# resolve (ERR_MODULE_NOT_FOUND). `tsx` resolves them the same way `pnpm dev`
# already does, so this mirrors the working dev setup instead of introducing
# a separate, untested execution path.

FROM node:22-alpine AS base
# pnpm is fetched once, here, into a cache every later stage and every user
# can read. Without it corepack resolved pnpm lazily into the running user's
# home: the build stages ran as root, the runtime runs as `campaignos`, so the
# migrate and bootstrap services (both `pnpm ...`) downloaded pnpm from the
# registry on every start — and could not start at all on a host with no
# egress. The version comes from the root package.json's packageManager.
ENV COREPACK_HOME=/usr/local/share/corepack
COPY package.json /tmp/corepack/package.json
RUN corepack enable \
  && cd /tmp/corepack && corepack install \
  && rm -rf /tmp/corepack \
  && chmod -R a+rX "$COREPACK_HOME"

# ---- Prune the monorepo down to what @campaignos/api needs ----
FROM base AS pruner
WORKDIR /app
# Pinned to the lockfile's turbo so the prune matches the one CI runs.
RUN pnpm add turbo@2.11.10
COPY . .
RUN pnpm exec turbo prune @campaignos/api --docker

# ---- Install deps and build workspace dependencies ----
FROM base AS installer
RUN apk add --no-cache libc6-compat
WORKDIR /app

# Install from the pruned lockfile/package.json set first for layer caching.
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile --ignore-scripts

# Bring in the pruned source. turbo prune doesn't capture root config files
# that are only referenced via relative "extends" paths, so copy it in too.
COPY --from=pruner /app/out/full/ .
COPY tsconfig.base.json ./tsconfig.base.json

# The Prisma client is generated into packages/database/src/generated and is
# imported by source, so it must exist before anything runs. A DATABASE_URL
# value is required to load prisma.config.ts but isn't connected to here.
ARG DATABASE_URL=postgresql://user:password@localhost:5432/campaignos
RUN pnpm --filter @campaignos/database run generate

# Every workspace dependency whose package.json "main" points into dist/ has
# to be built here, or the API dies at import time in the runtime stage with
# ERR_MODULE_NOT_FOUND — and because that happens at boot, the container never
# listens and nginx answers 502 with nothing else to go on. That is not
# hypothetical: it is how this list was last found to be wrong.
#
# @campaignos/database is the exception: it is consumed straight from source.
# @campaignos/plugin-sdk is absent on purpose — turbo's `dependsOn: ["^build"]`
# builds it as a dependency of plugin-runtime.
#
# @campaignos/mcp-server is NOT reachable that way. Nothing else here depends
# on it; apps/api is the only consumer, and `turbo run build` filtered to a
# list cannot infer a package the list never names. It was typecheck-only
# until it started emitting dist for apps/api to import, and that is exactly
# the change that made this list wrong. A new dist-backed dependency of
# apps/api must be added here by hand — dockerBuildTargets.test.ts fails if
# one is missed.
RUN pnpm turbo run build \
    --filter=@campaignos/domain \
    --filter=@campaignos/mcp-server \
    --filter=@campaignos/plugin-runtime

# ---- Production runtime image ----
FROM base AS runner
RUN apk add --no-cache dumb-init
WORKDIR /app
RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 campaignos

# Owned by root, not by the user the API runs as: tsx executes this source
# directly, so an app-writable /app meant anything that could write a file as
# `campaignos` could rewrite the code that runs next. Only the uploads volume
# is the process's to write.
COPY --from=installer /app .
RUN mkdir -p /app/apps/api/uploads && chown campaignos:nodejs /app/apps/api/uploads

USER campaignos
# The pnpm prepared in `base` is all this image may use; refusing the network
# makes a version mismatch fail loudly at start instead of reaching out.
ENV COREPACK_ENABLE_NETWORK=0
ENV NODE_ENV=production
ENV UPLOADS_DIR=/app/apps/api/uploads
WORKDIR /app
EXPOSE 4000

ENTRYPOINT ["dumb-init", "--"]
CMD ["node_modules/.bin/tsx", "apps/api/src/index.ts"]
