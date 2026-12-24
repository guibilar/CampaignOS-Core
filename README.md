# CampaignOS Core

[![CI](https://github.com/guibilar/CampaignOS-Core/actions/workflows/ci.yml/badge.svg)](https://github.com/guibilar/CampaignOS-Core/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](tsconfig.base.json)
[![pnpm](https://img.shields.io/badge/pnpm-workspaces-F69220?logo=pnpm&logoColor=white)](pnpm-workspace.yaml)
[![License: ISC](https://img.shields.io/badge/License-ISC-blue.svg)](LICENSE)

**CampaignOS Core** is a modular campaign management platform for tabletop RPGs — think of it as a
GM's desktop: characters, locations, notes, sessions, a relationship graph, and a live map, all
tied together and playable in the browser with your table around it.

A generic core handles the stuff every RPG has in common — entities, tags, relationships,
notes with wiki-style links, sessions and timeline events, and a Leaflet-powered map with
markers and territories. Game-specific rules (dice, character sheets, combat, spells) live in
**plugins**. [Lanternfall](packages/lantern-plugin), a small original
game, is the example: it uses every part of the plugin contract in a package that you can read
in one sitting.

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Project layout](#project-layout)
- [Getting started](#getting-started)
- [Running with Docker](#running-with-docker)
- [Adding a game system](#adding-a-game-system)
- [Demo data](#demo-data)
- [Testing](#testing)
- [API testing](#api-testing)
- [Documentation](#documentation)
- [Project status](#project-status)

## Features

- **Campaign desktop** — a board of draggable, resizable windows (Members, Sessions, Timeline,
  Notes, Relationship Graph, Maps, Theme), a global `⌘K`/`Ctrl+K` command palette, and named
  layout presets. On mobile the same state drives an Android-style launcher instead, with a
  hold-and-swipe-down dice drawer.
- **Entities & relationships** — characters, locations, items, or anything else, with tagging,
  image uploads, and an interactive relationship graph. Relationships support
  public/Storyteller-only/targeted visibility, so a secret can point at a still-hidden entity.
- **Notes** — nested notes with wiki-style links rendered as clickable references, and
  shared/private/targeted-handout visibility.
- **Maps** — Leaflet-based maps with markers and territories linked back to entities, JSON
  export/import, and real-time viewport sync from Storyteller to players.
- **Sessions & timeline** — session logs and timeline events with multi-participant support.
- **Role-based permissions** — five roles (Owner, Storyteller, Co-Storyteller, Player, Observer)
  enforced on every campaign-scoped resolver, not just the UI.
- **Real-time play** — GraphQL subscriptions over SSE back live features: synced map viewports,
  force-opening a window on a player's screen, a DM-controlled synced YouTube player, and
  per-campaign party chat.
- **Party chat** — a live message feed per campaign, paginated on a `(createdAt, id)` cursor so
  messages sharing a millisecond can't be dropped at a page boundary, with a catch-up query that
  refills the gap after a dropped SSE stream. Observers read without posting.
- **Invite-only accounts** — no open self-signup; a SysAdmin invites users, an Owner/Storyteller
  invites players into a specific campaign, both by email via [Resend](https://resend.com).
- **Plugin system** — RPG-system rules live outside the core, behind an enforced boundary (an
  ESLint rule + tests block core code from importing a plugin directly). Lanternfall
  ships with character sheets, a dice check that the server verifies, combat with hidden and
  masked combatants, three themes, and a demo campaign.
- **MCP server** — lets an AI model read and write a campaign over the [Model Context
  Protocol](https://modelcontextprotocol.io), scoped to one user's real permissions. See
  [`packages/mcp-server`](packages/mcp-server/README.md).

## Tech stack

| Layer        | Choices                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------ |
| Language     | TypeScript throughout, strict mode                                                         |
| Monorepo     | pnpm workspaces + Turborepo                                                                |
| API          | `graphql-yoga` on `node:http`, GraphQL subscriptions over SSE                              |
| Database     | PostgreSQL via Prisma                                                                      |
| Email        | [Resend](https://resend.com) for invites and password resets                               |
| Web          | React + Vite, `react-router-dom`, `urql`, `react-leaflet`, `@xyflow/react`, `lucide-react` |
| Architecture | Domain-Driven Design, Clean Architecture, event-driven domain model                        |

## Project layout

```
apps/
  api/       GraphQL server — auth, campaigns, entities, relationships, notes,
             sessions, events, maps, and more, each split into
             application/graphql/infrastructure layers
  web/       React app — auth flow, admin panel, and the campaign desktop shell
  mcp/       MCP server process (stdio); also served over HTTP at POST /mcp
             from the API process

packages/
  database/     Prisma schema, generated client, first-SysAdmin bootstrap script
  domain/       Core aggregates (Campaign, Entity, User, Note, ...) and the
                role-based permission matrix
  ui/            Shared React component library used by apps/web
  mcp-server/    Transport-agnostic MCP tool definitions, built on the GraphQL API
  plugin-sdk/    The contract a game-system plugin implements against
  plugin-runtime/  Registers the known plugins and resolves what each one declares
  lantern-plugin/  Lanternfall — the reference plugin

docs/
  CREATING_A_PLUGIN.md   How to build a new RPG-system plugin
  FEATURES.md            Detailed, up-to-date feature checklist
```

See [`AGENTS.md`](AGENTS.md) for the full architecture reference and conventions used across
the codebase.

## Getting started

**Requires:** [pnpm](https://pnpm.io) and a running PostgreSQL instance.

```bash
pnpm install
pnpm dev     # start everything (turbo dev)
```

Other useful scripts:

```bash
pnpm build   # build all apps/packages
pnpm lint    # lint everything
pnpm test    # full test suite (see Testing below)
```

You'll need two `.env` files before `pnpm dev` will actually boot:

- **`packages/database/.env`** — `DATABASE_URL` pointing at your Postgres instance, plus
  `EMAIL_ENCRYPTION_KEY` and `EMAIL_HASH_KEY` (see below) — every repository that touches
  `User`/`AdminInvite` email fields needs them, including `pnpm seed` and the bootstrap script.
- **`apps/api/.env`** — `JWT_SECRET`, `RESEND_API_KEY`, `EMAIL_ENCRYPTION_KEY`, and
  `EMAIL_HASH_KEY`. Registration is invite-only (see [Project status](#project-status)), so
  account creation, campaign invites, and password resets all send real email through Resend —
  there's no log-only stub. `RESEND_FROM_EMAIL` is optional and defaults to
  `no-reply@example.com`; set it to an
  address on a domain that you verified in Resend.

Email addresses are encrypted at rest (`packages/database/src/crypto/emailCrypto.ts`):
`EMAIL_ENCRYPTION_KEY` and `EMAIL_HASH_KEY` are two separate secrets, each generated with
`openssl rand -base64 32`. Losing `EMAIL_ENCRYPTION_KEY` makes every stored email address
unrecoverable — back it up like a database credential.

## Running with Docker

The full stack (Postgres, API, web) runs via Docker Compose:

```bash
cp .env.example .env   # fill in JWT_SECRET, EMAIL_ENCRYPTION_KEY, EMAIL_HASH_KEY,
                        # RESEND_API_KEY, ADMIN_EMAIL/PASSWORD, Postgres creds
docker compose up --build
```

Every value in `.env.example` starts empty — there are no working defaults, and the API refuses
to boot on a short or placeholder `JWT_SECRET`. Generate one with `openssl rand -base64 48`.
`EMAIL_ENCRYPTION_KEY`/`EMAIL_HASH_KEY` are each generated with `openssl rand -base64 32`. `POSTGRES_PASSWORD`
must be URL-safe, because it is spliced unescaped into `DATABASE_URL` — use `openssl rand -hex 32`
(a base64 one containing `/`, `+` or `=` breaks the URL and the stack stalls at `migrate`), or set
`DATABASE_URL` yourself to an already-encoded URL.

This runs Prisma migrations (including a one-time email-encryption backfill for any existing
rows), bootstraps the first SysAdmin from `ADMIN_EMAIL`/`ADMIN_PASSWORD` (safe to leave set on
redeploys — it's a no-op once a SysAdmin exists), then serves the web app through nginx on
`WEB_PORT` (default `8080`) and the API on `API_PORT` (default `4000`). Uploads and Postgres data
persist in named volumes.

> [!WARNING]
> **This compose stack does not terminate TLS.** Both ports bind to `127.0.0.1` only. The auth
> cookie is `Secure` in production, which browsers silently drop over plain HTTP — so put a TLS
> terminator (nginx, Caddy, Traefik, a cloud load balancer) in front of `127.0.0.1:$WEB_PORT`
> before exposing this to real users, forwarding to the **web** container (not the API port
> directly) and setting `X-Forwarded-Proto: https`. The terminator must also append the client
> address to `X-Forwarded-For` (most do by default): the API walks that header from the right past
> the hops named in `TRUSTED_PROXY_IPS` (nginx, and the compose network's gateway the terminator
> arrives through) and rate-limits on the first address it doesn't trust. Don't "fix" a broken login by dropping
> `Secure` from the cookie or pointing the web bundle at an absolute API URL — both trade a
> deployment inconvenience for a permanent weakening of the auth model.

## Adding a game system

`packages/lantern-plugin` is the example: a small, original game system. To write
your own, follow [Creating a plugin](docs/CREATING_A_PLUGIN.md).

A plugin can also live in a repository of its own, for example a private one. Clone
it into `packages/`, then register it in `packages/plugin-runtime/src/knownPlugins.ts`
and `apps/web/src/lib/knownPluginModules.ts`.

## Demo data

```bash
pnpm --filter @campaignos/database seed
```

This creates two original campaigns: The Saltmere Ledger, which uses only the core, and The Unlit
Mile, which uses Lanternfall. It is for a development database only.

## Testing

```bash
pnpm test           # full suite (unit + Prisma integration tests), what CI runs
pnpm test:unit       # everything except integration tests — no Postgres required
pnpm test:integration # just the Prisma repository integration tests
```

Integration tests hit a real database (no mocking) — run migrations first:

```bash
pnpm --filter @campaignos/database migrate:deploy
```

This works on a fresh clone before any `pnpm turbo run build`: the tag-name backfill it chains
resolves `@campaignos/domain` from source (`packages/database/tsconfig.source-deps.json`).

`pnpm test:unit` is what the Husky pre-commit hook runs.

## API testing

A [Postman](https://www.postman.com) collection lives in [`postman/`](postman/) —
`CampaignOS.postman_collection.json` — covering Auth, Campaigns, Entities, Tags, Relationships,
Members, Notes, Note Links, Attachments, Sessions, and Events, plus a Cleanup folder. (Maps,
real-time subscriptions, and workspace state aren't in the collection yet.) Import it together
with `CampaignOS.postman_environment.json` (which holds `baseUrl`, `token`, and test IDs), then
run **Auth › Login** or **Register** first — it stores the JWT in `{{token}}` automatically for
the rest of the collection.

## Documentation

- [`AGENTS.md`](AGENTS.md) — architecture rules and module-by-module implementation detail
- [`docs/FEATURES.md`](docs/FEATURES.md) — the detailed, living feature checklist
- [`docs/CREATING_A_PLUGIN.md`](docs/CREATING_A_PLUGIN.md) — how to build a new RPG-system plugin
- [`packages/mcp-server/README.md`](packages/mcp-server/README.md) — the MCP server's tools and resources

## Project status

API-first and well past early stage on the core. The plugin system has one full
implementation (Lanternfall); the compile-time plugin **compiler** hasn't started yet, so
plugins register through a static list instead. The core/plugin boundary is already enforced
(not just documented) via an ESLint rule and tests.

Built full-stack — domain → service → Prisma repository → GraphQL: users (with a SysAdmin role
and ban/unban), campaigns, campaign members, entities, tags, relationships, notes, attachments,
sessions, events, and maps (markers, territories, multiple maps per campaign). Auth runs on JWT
via Bearer header or HttpOnly cookie. Account creation and campaign membership are both
invite-only, backed by Resend for delivery.

The web app has a complete auth flow and a fully-populated campaign desktop shell — no
placeholder windows remain. The plugin compiler hasn't been started.

For the full, granular checklist of what's built vs. planned, see
[`docs/FEATURES.md`](docs/FEATURES.md).

## License

[ISC](LICENSE)
