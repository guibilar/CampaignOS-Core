# syntax=docker/dockerfile:1
#
# Build context must be the monorepo root, e.g.:
#   docker build -f apps/web/Dockerfile -t campaignos-web .

FROM node:22-alpine AS base
RUN corepack enable

# ---- Prune the monorepo down to what the web app needs ----
FROM base AS pruner
WORKDIR /app
# Pinned to the lockfile's turbo so the prune matches the one CI runs.
RUN pnpm add turbo@2.11.10
COPY . .
RUN pnpm exec turbo prune web --docker

# ---- Install deps and build the static bundle ----
FROM base AS builder
WORKDIR /app

COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY --from=pruner /app/out/full/ .
COPY tsconfig.base.json ./tsconfig.base.json

# Where the built bundle sends GraphQL. Vite inlines this at build time, so it
# has to be present *here* — there is no runtime knob once the JS is written.
#
# Relative on purpose. Without it, src/lib/urqlClient.ts fell back to its dev
# default and the shipped bundle called http://localhost:4000/graphql, which
# in a deployment is neither reachable nor allowed (nginx.conf's CSP is
# `connect-src 'self'`). The obvious repair — point it at the API's public
# absolute URL and widen the CSP — is worse than it looks: it routes every
# request around the nginx hop that this stack's transport controls all live
# on (the 16MB body cap, the X-Forwarded-For the API's rate limiter is pinned
# to via TRUSTED_PROXY_IPS), and it makes every call cross-site, at which
# point the SameSite auth cookie stops being sent at all.
#
# So the default is the same-origin path nginx already proxies. Override at
# build time only if the web bundle is genuinely served from a different
# origin than the API, and read the paragraph above first:
#   docker build --build-arg VITE_API_URL=https://api.example.com/graphql ...
#
# Declared in turbo.json's `build` task env so turbo's (strict) environment
# filtering passes it through to vite rather than hashing a build without it.
ARG VITE_API_URL=/graphql
ENV VITE_API_URL=$VITE_API_URL

RUN pnpm turbo run build --filter=web

# ---- Serve the static bundle with nginx ----
# nginx-unprivileged runs the worker (and master) as a non-root user instead
# of root — a hardening step over the stock nginx image. It listens on 8080
# (a non-root process can't bind :80); nginx.conf and docker-compose's port
# mapping both use 8080 to match.
FROM nginxinc/nginx-unprivileged:stable-alpine AS runner
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html

EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
