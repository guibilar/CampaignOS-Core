# AGENTS.md

> Development guide for AI coding agents working on CampaignOS.
>
> This document defines the architectural rules, coding conventions, and development workflow. Unless explicitly instructed otherwise by the user, agents should follow these guidelines.

---

# Project Overview

CampaignOS is a modular tabletop RPG campaign management platform.

It provides a generic core capable of managing worlds, characters, notes, locations, timelines, items, and projects while allowing RPG systems (Lanternfall is the example in this repository) to extend behavior through a compile-time plugin architecture.

The project follows:

- Domain Driven Design (DDD)
- Clean Architecture
- Event-driven domain model
- GraphQL API
- Prisma ORM
- Compile-time plugin composition
- TypeScript everywhere

---

# Repository Structure

Current state (packages/apps that exist on disk today; see notes below for
what's still a stub or not yet started):

```
campaignos/

apps/
    api/                    GraphQL server (graphql-yoga), 31 vertical-slice
                            modules — see apps/api below
    web/                    React app — invite-only auth flow, dashboard,
                            campaign desktop shell, Android-style mobile
                            launcher — see apps/web below

packages/
    lantern-plugin/         Lanternfall, the reference plugin — sheets, a roll
                            kind, combat, themes, timer sounds and a seed;
                            see packages/lantern-plugin below
    core/                   empty — not started
    database/               Prisma schema, client, repository
                            implementations for entities/campaigns/auth
                            (KAN-76 — the rest still live in apps/api, see
                            below), and the bootstrap:admin script that
                            seeds the first SysAdmin (see Accounts below)
    domain/                 aggregates for every module (see packages/domain
                            below) + permission matrix + shared errors
    plugin-runtime/         plugin registry (KAN-54) — see
                            packages/plugin-runtime below
    plugin-sdk/             plugin contract: manifest, entity/relationship/
                            event extension types, UI slot registration
                            (KAN-53) — see packages/plugin-sdk below
    shared/                 empty — not started
    ui/                     shared React components (Badge, Button, Checkbox,
                             ChromeIcon, CommandPalette, EmptyState,
                             ErrorBoundary, FilePickerButton, Form, Icon,
                             IconButton, Input, Link, Modal, OverflowMenu,
                             OverflowMenuItem, RowButton, SearchInput, Select,
                             Tabs, Textarea, Window) + Storybook — see packages/ui

docs/
    FEATURES.md             feature checklist, kept in sync with built code
    CREATING_A_PLUGIN.md    step-by-step how-to for building a new
                            RPG-system plugin against plugin-sdk/
                            plugin-runtime; see packages/plugin-sdk,
                            packages/plugin-runtime and packages/lantern-plugin
                            below for the reference contracts it walks

docker-compose.yml          full local stack (Postgres, migrate, bootstrap
                            SysAdmin, API, web)
apps/api/Dockerfile, apps/web/Dockerfile
postman/                    Postman collection covering the whole API
.github/
```

Target/long-term structure (not fully realized yet — see gaps below):

```
campaignos/

apps/
    api/
    web/

packages/
    compiler/
    database/
    domain/
    graphql/
    plugin-sdk/
    shared/
    ui/

plugins/
    lantern/

docs/
docker/
scripts/
.github/
```

Known gaps between target and current code:

- `packages/graphql` and `packages/compiler` do not exist yet. GraphQL
  schema/resolvers currently live directly inside `apps/api` (see
  `apps/api` section below). There is no compile-time plugin compiler yet.
- There is no top-level `plugins/` directory. The Lanternfall plugin lives at
  `packages/lantern-plugin`.
- There is no `docker/` directory — Docker files live at the repo root (`docker-compose.yml`) and inside each app.
- `packages/core` and `packages/shared` exist as workspace entries but
  contain no source yet.

---

# Core Principles

## 1. Domain First

Everything starts in the domain.

Never expose Prisma models directly.

Never expose database objects directly.

Business logic belongs inside the Domain package.

---

## 2. Infrastructure is replaceable

Database, GraphQL, Web UI and Plugins consume the domain.

The domain should never depend on:

- Prisma
- GraphQL
- Express
- React
- Next.js

---

## 3. Rich Domain Model

Entities contain behavior.

Avoid anemic models.

Prefer

```ts
character.rename(name);
character.moveTo(location);
project.archive();
```

instead of

```ts
character.name = name;
```

---

## 4. Explicit Use Cases

Business actions are implemented as Services / Use Cases.

Example

```
CreateProject
UpdateCharacter
CreateLocation
ArchiveWorld
MoveCharacter
```

---

# Packages

## packages/domain

Currently contains:

- `entity/` — the `Entity` aggregate (a generic, polymorphic domain object;
  see Current Canonical Core Features), `EntityId`, `EntityVisibility`,
  `EntityRepository` interface.
- `campaign/` — the `Campaign` aggregate, `CampaignId`, `CampaignRepository`
  interface. Holds `CampaignMember` value objects (add/remove/enumerate)
  and `Entity` list, plus `combatModeValue` (`CombatMode` — `"AUTOMATED"`/
  `"MANUAL"`, default `"AUTOMATED"`; consumed by the Lanternfall plugin's Combat
  window to decide whether attacks/damage resolve automatically or via a
  Storyteller-applied HP delta — a core `Campaign` field, not plugin state,
  since any future RPG-system plugin with a combat UI can reuse it) and
  `combatTurnSecondsValue` (default length of a combat turn in seconds for
  this table's round clock, 0 = this table doesn't time turns; only
  pre-fills a new `ROUND` `CampaignTimer`, never retargets an existing one —
  same tier as `combatMode`, a standing preference for how THIS table runs
  combat).
- `campaignMember/` — `CampaignMember` value object (userId + role), no
  own repository — persisted as part of the `Campaign` aggregate.
- `user/` — the `User` aggregate (email/password validation, `CreatedAt`/
  `UpdatedAt`/`Id`/`Email`/`Password` getters — password hashing itself is
  an application-layer concern, not domain), `UserId`, `UserRepository`
  interface. `User.validatePlainPassword(raw)` (static) holds the raw
  password rules — the instance-level validation only ever sees the bcrypt
  hash (always 60 chars, passes every length rule), so any caller that
  hashes a user-supplied password must run the static validator against
  the raw input first. `AuthenticationService.register` does exactly that.
  `User` also carries `role` (`UserRole.USER`/`UserRole.SYSADMIN`,
  `promoteToSysAdmin()`/`demoteToUser()`; demotion goes through
  `UserRepository.demoteIfNotLastSysAdmin`, which counts and writes in one
  transaction so concurrent demotes can't leave the platform with zero
  admins) and a nullable
  `bannedAtValue`/`BannedAt` (`ban()`/`unban()`/`isBanned()`) — orthogonal
  to the per-campaign `CampaignRole`/`PermissionAction` system below; a
  SysAdmin is gated by a dedicated `requireSysAdmin` guard, not a
  `PermissionAction`.
- `adminInvite/` — the `AdminInvite` aggregate (`PENDING`/`ACCEPTED`/
  `REVOKED` status, target email, `TokenHash` — only a SHA-256 hash of the
  invite token is ever persisted — 7-day expiry derived at read time via
  `isPending()`, never a stored "expired" status), `AdminInviteId`,
  `AdminInviteRepository` (includes `acceptAndCreateUser`, a transactional
  accept-invite + create-user pair that closes the accept-twice race — see
  apps/api below). Account creation is invite-only: there is no open
  self-registration, `registerUser` always requires a matching, pending
  invite token.
- `campaignInvite/` — `CampaignInvite`, the same token/hash/status/expiry
  shape as `AdminInvite` one level down: scoped to a `campaignId` and
  pre-assigning a `CampaignRole`, so accepting one mints the
  `CampaignMember` row directly (`CampaignInviteId`,
  `CampaignInviteRepository.acceptAndCreateMember`, same transactional
  accept+create pattern). Never assignable as `OWNER` — ownership transfer
  is a separate, unimplemented concern (see campaignMembers below).
- `sheetChangeRequest/` — `SheetChangeRequest`, a player-owner's proposed
  character-sheet change awaiting a writer's review (only created while the
  campaign's `requireSheetApproval` is on). Holds the full proposed
  `extensionValues` blob (sheets post their whole field map, so the
  proposal is "the sheet as the player wants it"), a
  PENDING/APPROVED/REJECTED state machine (`approve`/`reject` stamp
  reviewer + `reviewedAt`; `supersedeProposal` replaces a still-PENDING
  proposal in place, mirroring `CampaignInvite.reissue`), and shape-only
  blob validation — applying against a plugin schema is
  `EntityService`'s job at approve time. One live PENDING per entity is a
  partial unique index (see the sheetChangeRequests module below).
- `passwordReset/` — `PasswordResetToken` (`packages/domain/src/passwordReset/`),
  same token/hash/single-use idiom as the two invite aggregates but a
  1-hour expiry and no status enum (`usedAt: Date | null` is the whole
  state machine), `PasswordResetTokenId`, `PasswordResetTokenRepository`
  (`useAndChangePassword` — transactional mark-used + password-update).
- `diceRoll/` — the `DiceRoll` aggregate (system-agnostic multi-group
  signed roll expressions — `NdM` groups plus one collapsed flat
  `modifier`, max 10 groups/100 dice total — optional `sessionId`/
  `entityId`, `DiceRollVisibility`), `DiceRollId`, `DiceRollRepository`.
  Backs the campaign-wide dice-roll feed every plugin's dice
  mechanics roll through via `onRollDice` — see Sessions & Timeline in
  `docs/FEATURES.md` and the Lanternfall-plugin section below. Also carries an
  optional `kind` (`"<pluginId>:<kind>"`) and `metadataJson` (that kind's
  opaque payload, a JSON string this layer stores but never interprets —
  same convention as `PluginState.state`). This layer validates their SHAPE
  only, never their meaning: `packages/domain` has no dependency on
  plugin-sdk or plugin-runtime, so it cannot know which kinds exist —
  `apps/api` checks that against the plugin registry. `label` is a human
  note and nothing else; a roll with structure to report uses `kind`.
- `theme/` — the `CampaignTheme` aggregate (one row per campaign,
  `presetKey` + optional background image). `presetKey` validation is a
  purely structural kebab-case check here (`ThemePresetKeys.ts`'s
  `THEME_PRESET_KEYS` is now only the _built-in_ default set, used for
  `DEFAULT_THEME_PRESET_KEY` and this package's own unit tests) —
  `packages/domain` has zero runtime dependencies by design, so it can't
  know which keys a plugin has registered; "is this key actually known"
  moved up to `apps/api`'s `CampaignThemeService`, which OR's this list
  against the injected `PluginRegistry`. See "Theme support" and the
  plugin-sdk theme contract below for the full plugin-theming picture.
- `tag/` (KAN-37) — the `Tag` aggregate (`campaignId` + `name`, normalized
  trim+lowercase on both `create()` and `rename()` so casing variants
  collide into one tag), `TagId`, `TagRepository` interface (includes
  `attachToEntity`/`detachFromEntity` — the `Tag`↔`Entity` join is managed
  through this repository rather than its own domain object, since
  `EntityTag` is a plain link with no behavior of its own).
- `relationship/` (KAN-40/41, visibility/concealment KAN-134) — the
  `Relationship` aggregate (directed entity→entity edge, validated
  free-string `type`, soft delete, blocks self-relationships), plus
  `RelationshipVisibility` (`PUBLIC`/`STORYTELLER`/`TARGETED`, mirroring
  `NoteVisibility`) with `RecipientIds` (normalized/deduped, required
  non-empty when `TARGETED`) and an independent `ConcealedEndpoint`
  (`SOURCE`/`TARGET`/`null`) that a Storyteller can set to hide one side's
  entity id from non-Storyteller viewers while keeping the edge itself
  visible — the domain object always carries both real ids; redaction
  happens at the API layer (see apps/api below). `RelationshipId`,
  `RelationshipRepository`.
- `note/` (KAN-43/46) — the `Note` aggregate (`campaignId`/`authorId`,
  title/content, soft delete, `ParentNoteId` + `moveTo` for nesting),
  `NoteId`, `NoteRepository`.
- `noteLink/` (KAN-45) — the `NoteLink` value object (note → entity or
  note target), `NoteLinkId`, `NoteLinkRepository`.
- `attachment/` (KAN-44) — the `Attachment` aggregate (note-scoped file
  metadata, image mime-type allowlist), `AttachmentId`,
  `AttachmentRepository`.
- `session/` (KAN-47) — the `Session` aggregate (per-campaign
  auto-numbered, date + optional summary), `SessionId`,
  `SessionRepository`.
- `counter/` — the `Counter` aggregate (a generic campaign tracker that
  fills up step by step: a doom clock, an investigation's progress, an
  artifact's charges) holding `CounterStep` value objects — 1–24 steps,
  each with an optional consequence text of its own, plus a `filled` count
  the aggregate keeps inside `[0, stepCount]`. `advance()`/`regress()`
  deliberately clamp at the ends rather than throwing (they back the +/−
  buttons, where an error banner on a full clock would be noise);
  `setProgress(n)` carries an explicit value and does validate.
  `resizeSteps(count, descriptions)` preserves each surviving step's text by
  index and clamps `filled` down when the counter shrinks — otherwise a 6/6
  clock cut to 4 steps would claim 6 of 4. `CounterId`, `CounterRepository`.
  Storyteller-side only; see the `counters` module in apps/api below for the
  gating, which is the whole point of the feature.
- `campaignTimer/` — the `CampaignTimer` aggregate: a clock measuring real
  time at the table (`STOPWATCH`/`COUNTDOWN`/`ROUND`, `IDLE`/`RUNNING`/
  `PAUSED`), `CampaignTimerId`, `CampaignTimerRepository`, `TimerMode`.
  **Never ticks** — it stores `elapsedSeconds` (banked from previous runs)
  plus `startedAt` (non-null iff `RUNNING`) and derives everything live via
  `elapsedSecondsAt(now)`/`remainingSecondsAt(now)`/`isExpiredAt(now)`; see
  the aggregate's header comment and the "Real-time" section below for why.
  Every mutator takes `now` from the caller rather than reading the clock
  itself, so one instant is shared across a request and the tests need no
  fake timers. `start()` on a running timer is a deliberate no-op (it backs
  a button), `pause()` rounds to the nearest second, and `advanceRound()`
  preserves the current run state rather than forcing `RUNNING` — a
  Storyteller who never started the shot clock doesn't want a round advance
  to start one. The one invariant a row can't hold on its own —
  `startedAt` non-null exactly when `RUNNING` — is re-checked on rehydrate.
- `event/` (KAN-48) — the `Event` aggregate (timeline event, optional
  session link, `occurredAt`, `visibility`, `sortOrder`, `image`), `EventId`,
  `EventRepository`, `EventVisibility`, `EventOrdering`.
  `EventVisibility` has two levels (`PUBLIC`/`STORYTELLER`), not `Entity`'s
  three: `Event` has no owner column, so a `PRIVATE` tier could only
  duplicate `STORYTELLER`. Filtering lives in `permission/EventAccess.ts`
  (`canViewEventVisibility`/`filterEventsByVisibility`) and is applied by the
  `event`, `events` and `eventsBySession` resolvers.
  **`sortOrder` is the timeline's only sort key** (KAN-49); `occurredAt` is a
  free-text label nothing orders by — it used to be string-compared, which is
  why `"Day 2"` sorted after `"Day 10"`. `EventOrdering.ts` holds the reorder
  rule as pure functions (`moveEventInOrder`/`changedAssignments`,
  regenerating a contiguous `1..n` the way `Counter.buildSteps` does) rather
  than on the aggregate, because a move spans every event in the campaign —
  the same placement `permission/EventAccess.ts` uses for a collection-level
  rule. No unique constraint backs it: Postgres checks uniqueness per row
  mid-`UPDATE`, so any multi-row renumber would trip one, and Prisma cannot
  declare a `DEFERRABLE` constraint. Reads are totally ordered
  (`sortOrder, createdAt, id`) so ties and gaps stay harmless. `image` uses
  the shared `shared/uploadedImageUrl` guard, as `Entity.image` now does.
- `map/` (KAN-50/51/52) — `Marker`/`Territory` aggregates (each an
  optional `entityId` link plus its own geometry — a lat/lng point for
  `Marker`, a GeoJSON polygon string for `Territory` — and free-string
  `type`/`name`/`description`), `MarkerId`/`TerritoryId`,
  `MarkerRepository`/`TerritoryRepository`; `GameMap` aggregate + `GameMapId`
  - `GameMapRepository` for the campaign's maps (`CRS.Simple` rendering,
    replacing the geographic tile layer when an image is set). Note this
    superseded an earlier one-image-per-campaign `MapImage`: a campaign now
    has 0..N named maps, and every `Marker`/`Territory` names the map it
    belongs to. All three carry a `MapVisibility` (`PUBLIC`/`STORYTELLER`,
    `map/MapVisibility.ts`; an unknown stored value rehydrates as
    `STORYTELLER`). A pin or territory is only as visible as its map:
    `permission/MapAccess.ts`'s `canViewMapFeature` requires both to be
    `PUBLIC` below Storyteller tier, and `readableMapVisibilities` is what
    the repositories filter on (`PageQuery.visibilities`, and
    `findByEntity`'s second argument, which checks the map too).
- `chatMessage/` — the `ChatMessage` aggregate, `ChatMessageId`,
  `ChatMessageVisibility`, `ChatMessageCursor`, `ChatMessageRepository`.
- `apiToken/` — the `ApiToken` aggregate, `ApiTokenId`, `ApiTokenScope`,
  `ApiTokenRepository`. Backs both the `sfp_` personal tokens and the `sfo_`
  tokens minted by the OAuth flow.
- `oauth/` — `OAuthClient` and `OAuthAuthorizationCode` aggregates plus their
  repositories (PKCE S256, 60-second single-use codes, hashed at rest).
- `adminAudit/` — the `AdminAuditEntry` aggregate, `AdminAuditAction`,
  `AdminAuditRepository`. Deliberately immutable.
- `emailChange/` — the `EmailChangeRequest` aggregate and its repository.
- `workspaceState/` (KAN-103) — the `WorkspaceState` aggregate (one row per
  `(campaignId, userId)`, storing the frontend's serialized desktop layout
  - recent-entity-ids JSON blobs, plus the personal theme override, the
    named layout presets and a `preferences` blob of per-surface UI
    preferences — all opaque to the domain, it doesn't parse them, it only
    bounds their size), `WorkspaceStateId`, `WorkspaceStateRepository`.
- `permission/` (KAN-62/128) — the role-based permission matrix:
  `hasPermission(role, action)` over a `CampaignRole → PermissionAction`
  map (`VIEW_ENTITY`, `EDIT_ENTITY`, `CREATE_NOTE`, `MANAGE_MEMBERS`,
  `MANAGE_CAMPAIGN_SETTINGS`, `BROADCAST_TO_PLAYERS`, `MANAGE_TIMERS`,
  `SEND_CHAT_MESSAGE` —
  `BROADCAST_TO_PLAYERS` gates
  the Storyteller-only real-time push features and `MANAGE_TIMERS` the
  campaign timers (both Owner/Storyteller/Co-Storyteller; a timer is neither
  world data nor a one-shot push, and keeping it separate is the seam for a
  table that wants to hand players a turn clock without the world);
  `SEND_CHAT_MESSAGE` gates posting to party chat (everyone but `OBSERVER`,
  who reads without posting — split from `CREATE_DICE_ROLL` even though the
  two currently resolve alike, because a roll is a table action and a message
  is speech, and muting one member should not disarm them), see the
  apps/web "Real-time"
  subsection below), plus `canViewVisibility`/`filterByVisibility` for the
  Player/Observer read path. `EntityAccess.ts` layers ownership on top:
  `canViewEntity`/`filterEntitiesByAccess` (role rule OR the viewer owns
  the entity — a player never loses sight of their own PC),
  `canViewEntitySheet` (whether a viewer may read `extensionValues` —
  writers always; CHARACTER otherwise only the owning player, a hard rule;
  other categories follow `Entity.sheetPublic`), and
  `OWNER_EDITABLE_ENTITY_FIELDS` (the description/extensionValues
  allowlist the player-owner update path enforces).
  `canViewVisibility(PRIVATE, role)` deliberately keeps its role-only
  signature — several modules use it as a "sees every entity" tier check
  where no single entity exists. `RelationshipAccess.ts` (KAN-134) adds the
  Relationship-specific rules on top: `canViewRelationshipVisibility`
  (the relationship's own `PUBLIC`/`STORYTELLER`/`TARGETED` level),
  `canSeeRelationshipEndpoint` (whether a given `SOURCE`/`TARGET` side is
  redacted for this viewer), and `canAuthorRelationshipVisibility`
  (true for the Storyteller tier — the same roles that may author a
  relationship at all, since writes go through `requireCampaignWriter`; this
  is the seam for if that ever changes). Framework-free — consumed by the
  apps/api guards.
- `shared/errors/` — `DomainError` (abstract base), `NotFoundError`,
  `ValidationError`, `AuthenticationError`, `ForbiddenError`.
- `shared/` also holds the rules several aggregates used to carry a copy of:
  `textRules.ts` (display name / optional text / type label validators),
  `expiry.ts` (`isExpiredAt` — a credential is expired AT its expiry
  instant, `<=`, for both invites, the password reset token, the email
  change request, `ApiToken` and `OAuthAuthorizationCode`; their
  clock-reading methods take an optional `now`), `InviteLifecycle.ts` +
  `InviteStatus.ts` (the one state machine `AdminInvite` and
  `CampaignInvite` hold by composition — `AdminInviteStatus` and
  `CampaignInviteStatus` are re-exports of the same enum), and
  `KeysetPageCursor.ts` (the one `<iso>|<id>` decoder/encoder/comparator;
  `ChatMessageCursor` and `DiceRollCursor` are thin wrappers that keep their
  own acceptance sets and error messages, because clients hold cursors).

Not yet implemented: Domain Events, Domain Services. Repository
implementations live in `apps/api` (see packages/database).

Should contain (per architecture rules):

- Entities
- Value Objects
- Repositories (interfaces)
- Domain Services
- Events
- Errors

No external dependencies.

---

## packages/database

Contains:

- Prisma schema (`Campaign`, `CampaignMember`, `Entity`, `User`, `Tag`,
  `EntityTag` models so far — `Tag` is campaign-scoped with a
  `[campaignId, name]` unique constraint; `EntityTag` is the join table with
  a `[entityId, tagId]` unique constraint, KAN-37)
- Generated Prisma Client (checked into `src/generated/prisma`, custom
  output path set in `schema.prisma` — do not `export * from "@prisma/client"`
  from `index.ts`; that package has no generated code behind it and will
  crash on import)
- `client.ts` — Prisma client singleton. Loads `DATABASE_URL` from this
  package's own `.env` via an `import.meta.url`-anchored path, not the
  bare `dotenv/config` default (which resolves relative to the calling
  process's cwd, not this package's location — breaks when a consumer
  like `apps/api` runs from its own directory).
- `src/repositories/pluginState/PrismaPluginStateStore.ts` —
  `createPluginStateStore(pluginId)`, the host's implementation of
  plugin-sdk's `PluginStateStore` over the core-owned `PluginState` table
  (`@@unique([campaignId, pluginId, key])`, `onDelete: Cascade` from
  `Campaign`). `state` is `String`, not `Json`, so the exact bytes a plugin
  serialized round-trip unchanged; nothing here parses them. This is what
  lets a plugin own its own server-side state code without depending on
  this package — which it could not do anyway, since `plugin-runtime`
  imports the plugin packages and this package imports `plugin-runtime`.
  A plugin that genuinely needs a queryable table of its own can still ship
  one via `scripts/syncPluginSchemas.ts`, which discovers `packages/*-plugin`
  by scanning rather than by a hardcoded list.
- `src/repositories/{entities,auth,campaigns}/` — `Prisma<Feature>Repository`
  - `<Feature>Mapper` for those three modules (KAN-76), re-exported from
    `index.ts` alongside the Prisma client. `CampaignMapper.toDomain` maps
    each included `CampaignMember` row inline via `CampaignMember.rehydrate`
    rather than importing `CampaignMemberMapper` from
    `apps/api/src/modules/campaignMembers/infrastructure` — that module
    wasn't in scope for the move, and packages/database must never depend
    on apps/api.

Repository implementations for every other module (`adminInvite`,
`adminUser`, `attachments`, `campaignInvite`, `campaignMembers`,
`diceRolls`, `events`, `map`, `noteLinks`, `notes`,
`passwordReset`, `pluginState`, `relationships`, `sessions`, `tags`,
`theme`, `workspace`) still live in `apps/api` (see
`apps/api/src/modules/<feature>/infrastructure`) — that's a deviation from
the target architecture worth fixing as more modules migrate.

Never contains business logic.

Five tables (`Entity`, `Note`, `Event`, `Session`, `ChatMessage`) also carry a
STORED generated `searchVector tsvector` column with a GIN index over it,
added in migration `20260815000000_add_search_vectors` for campaign-wide
search. Generated columns rather than expression indexes so the index and the
query cannot drift into a silent sequential scan; the `'simple'` text-search
config rather than `'english'` because the content is dense with proper nouns
and campaigns are not all written in one language. `schema.prisma` declares
them as `Unsupported("tsvector")? @default(dbgenerated(...))` purely so
`prisma migrate diff` reports no drift — the migration is the definition, and
the header comment on each field says so. Only `apps/api`'s search module
reads them, through raw SQL. Migration `20261225100000_search_split_compounds`
is the current definition: Postgres's parser reads "Elf/Human" as one file path
and the 5 of "Room-5" as -5, so each column is indexed with `/`, `-` and `+` as
spaces (weighted, for ranking) and again as written (lexemes only, so a pasted
path or URL still matches). `PrismaSearchRepository`'s `headline` makes the
matching split for the excerpt.

This package has its own `test`/`test:unit`/`test:integration` scripts and
vitest configs, mirroring `apps/api`'s unit/integration split (see Testing
section) — the `Prisma*Repository.integration.test.ts` files that moved
here are integration-tested against this package's real Prisma client and
a live Postgres. The remaining `apps/api` repository implementations are
tested the same way, from `apps/api`.

`migrate:deploy` is `prisma migrate deploy` followed by `backfill:tag-names`
(`scripts/backfillTagNames.ts` → `src/maintenance/renormalizeTagNames.ts`, a
data fix that needs `Tag.cleanName` from `@campaignos/domain` and so cannot be
SQL). It must work on an unbuilt checkout — CI and the README's fresh setup
migrate before any `turbo build`, and `@campaignos/domain` exports `dist/`
only — so every tsx script chained into it runs with `--tsconfig
tsconfig.source-deps.json`, which maps workspace packages to their source.
`migrateDeploySourceDeps.test.ts` fails if a chained script imports a
workspace package that mapping doesn't cover. The backfill is idempotent and
never blocks a deploy: each campaign runs in its own batched transaction, and
a campaign that fails is logged and skipped (exit 0 with a warning summary),
so it is retried on the next deploy instead of wedging every one after it.

`scripts/bootstrapSysAdmin.ts` (`pnpm --filter @campaignos/database
bootstrap:admin`) is a separate one-off, not part of the package's
runtime exports — it creates or promotes the user identified by
`ADMIN_EMAIL`/`ADMIN_PASSWORD` to `SYSADMIN` directly against
`PrismaUserRepository`, and is a no-op once any `SYSADMIN` already exists
(`BOOTSTRAP_ADMIN_FORCE=true` bypasses that skip). It exists because
registration is invite-only end to end (see `adminInvite/` above) and only
a SysAdmin can issue an `AdminInvite`, so the very first one can't come
through that flow — see README "Docker" for how it's wired into
`docker-compose.yml`.

---

## GraphQL layer (currently inside apps/api — packages/graphql not yet split out)

There is no standalone `packages/graphql` package yet. GraphQL currently
lives inside `apps/api`, and the `entities`, `auth`, `campaigns`, and `tags`
modules are all fully wired end-to-end (schema loads, resolvers call the
service, mutations persist, domain errors surface as proper GraphQL errors):

- `apps/api/src/graphql/` — server wiring: `server.ts` (graphql-yoga +
  node:http, passes `createContext` from `context.ts`), `schema.ts`
  (reads the central `schema/Root.graphql` off disk via `fs`, then merges
  it with each module's `typeDefs`/`resolvers` arrays into one
  `createSchema` call), `schema/Root.graphql` (the one and only
  `schema { query: Query mutation: Mutation }` block plus bare
  `type Query`/`type Mutation` — modules only ever `extend` these, never
  redeclare them), `context.ts` (builds `GraphQLContext`, including
  module-scope singleton services handed to every request, plus per-request
  `currentUserId`/`currentUser` decoded off the `Authorization: Bearer
<token>` header or, failing that, the HttpOnly `token` cookie
  (`cookies.ts` — set by `login`/`registerUser` via `setAuthCookie`,
  cleared by `logout`; `SameSite=Lax`, `Secure` in production, 8h
  `Max-Age` matching the JWT expiry). A failed/missing token resolves to
  `null` rather than throwing, so resolvers decide what's protected, not
  the context builder), `errors.ts` (`toGraphQLError` — maps
  `NotFoundError`/`ValidationError`/`AuthenticationError`/`ForbiddenError`
  to `GraphQLError` with an `extensions.code` — `NOT_FOUND`/
  `BAD_USER_INPUT`/`UNAUTHENTICATED`/`FORBIDDEN` respectively — so
  resolvers don't leak masked "Unexpected error." responses),
  `dateInput.ts` (`parseRequiredDate`/`parseOptionalDate` — every
  date-string GraphQL argument goes through these; they reject `null` and
  unparseable strings as `ValidationError` instead of letting
  `new Date(null)` silently coerce to the 1970 epoch or an Invalid Date
  reach Prisma as a masked internal error), `uploadsStaticHandler.ts`
  (serves `GET /uploads/*` off `UPLOADS_DIR` outside GraphQL —
  path-traversal-safe, tolerates malformed percent-encoding and query
  strings; requires a live credential, campaign membership and, for a
  record with a visibility of its own, that the requester may read that
  record — see "Image uploads" below),
  `mcpHandler.ts` + `inProcessFetch.ts` (serve the Model Context Protocol
  on `POST /mcp` over Streamable HTTP — stateless, API-token-only, and the
  MCP server is built _per request_ from that request's bearer token,
  because one built at boot would hold one user's credential and read every
  campaign that user can see, for everyone. It lives in this process rather
  than a container of its own for a rate-limiting reason: `clientIp.ts` is
  default-deny about `X-Forwarded-For` and `TRUSTED_PROXY_IPS` names exactly
  one peer, so a separate MCP service would have arrived untrusted and every
  MCP user would have shared one bucket. The tools still reach this API only
  through GraphQL — `inProcessFetch` answers their `/graphql` via
  `yoga.fetch` and their `/uploads/` via the real `serveUpload`, passing the
  caller's own `IncomingMessage` through so `clientIp` stays honest. Both
  image-upload sources are disabled there: the disk and the network that
  process can reach are the deployment's, not the caller's), and
  `requestCache.ts` (KAN-222 — `RequestCache`, a plain `Map`-based
  memoizer constructed fresh per request by `createContext` and exposed as
  `context.requestCache`, for the lookups a field resolver issues once per
  parent object rather than once per request: `findEntity`/`listEntities`
  back `Marker.entity`/`Territory.entity`/`Relationship.sourceEntity`/
  `targetEntity` — a map or graph with N linked features used to cost O(N)
  entity queries — and `getMembership` backs `requireCampaignMember`'s
  membership check. Never shared across requests, so nothing here can leak
  one viewer's reads to another; a caller that genuinely needs a fresh read
  within the same request — a mutation followed by a read of what it just
  changed — goes through the service directly instead).
- `apps/api/src/modules/<module>/graphql/` — per-module schema
  (`schema/*.graphql`, only `extend type Query`/`extend type Mutation` +
  the module's own types/enums/inputs) and resolvers (`resolvers/Query.ts`,
  `resolvers/Mutation.ts`, `resolvers/<Type>.ts`), re-exported via an
  `index.ts` barrel that also reads its `.graphql` files off disk (via
  `import.meta.url`, since this is ESM and `.graphql` files aren't
  importable directly) and exports `typeDefs`/`resolvers` arrays for
  `schema.ts` to merge in.

As the API grows, expect this to be extracted into `packages/graphql`
per the target structure. Until then, new modules should follow the
same `modules/<name>/{application,graphql,infrastructure}` layout as
`modules/entities`, contribute their own `schema/*.graphql` +
`resolvers/`, and get merged into `apps/api/src/graphql/schema.ts`
alongside the entities module.

No business logic in resolvers. Resolvers call services; type-level field
resolvers (e.g. `modules/entities/graphql/resolvers/Entity.ts`) only
translate the domain object's getters into the GraphQL field shape
(e.g. `Date` → ISO string), never add business rules.

---

## packages/compiler (not started)

Not yet implemented. Described here for future reference —
responsible for compile-time plugin composition:

- Discover plugins
- Validate plugins
- Merge GraphQL schema
- Merge Prisma schema fragments
- Merge permissions
- Merge event handlers
- Merge UI extensions
- Generate registries
- Generate TypeScript
- Execute Prisma generation

Runs before build.

No runtime plugin loading.

---

## packages/plugin-sdk (KAN-53)

> Building a new plugin? `docs/CREATING_A_PLUGIN.md` is the ordered
> how-to for this section, `packages/plugin-runtime`, and
> `packages/lantern-plugin` below.

`@campaignos/plugin-sdk` — the framework-free contract a plugin (Lanternfall
...) implements. Plugins depend on this package; core depends only on
these interfaces. In-repo workspace package, not npm-published — a
plugin is a directory under `packages/<name>-plugin`.

- `Plugin`/`PluginManifest` (`id`/`name`/`version`/`description`) — the
  top-level shape a plugin package default-exports.
- `EntityExtension`/`EntityFieldSchema`/`EntityFieldValue`/
  `validateEntityFieldValue`/`validateImmutableFieldValues` — schema-driven
  entity fields per
  `entityType`, validated against the plugin's own schema, rather than
  typed fields added to core `Entity` (a system's
  skill list can vary per character). `EntityExtension` used to
  also carry an optional `classifyDiceRollOutcome` — reading a roll now
  hangs off `Plugin.rollKinds` instead (below), because a roll's KIND says
  how to read it and who rolled it does not; keying by `entityType` was
  why an NPC's skill check got no outcome treatment while a character's
  identical roll did.
  A field can also be marked `createOnly` — answered on the New Entity
  form and locked from then on — for the case where the answer decides
  which half of a schema the sheet is even about. Core enforces it generically: `apps/web`'s
  `EntityFormWindow` renders whatever create-only fields the matched
  extension declares, and `EntityService.updateEntity` runs
  `validateImmutableFieldValues` before accepting new values. A value left
  unset stays settable once — that is the migration path for entities that
  predate the field.
  A field marked `sticky` is the softer lock, for a one-way progress marker
  on a sheet a player may edit: once settled (`true`, or any non-null value
  for a non-boolean), a write on a non-writer's behalf may not change it —
  `EntityService` runs `validateStickyFieldValues` on the owner path
  (`updateEntityAsOwner`, whole-sheet and patch), on sheet change request
  submission (`validateSheetValues`) and again when one is approved
  (`updateEntity`'s `applyingSheetChangeRequest`). A writer's own write is
  not checked, so a Storyteller can reset it. It suits a
  character-creation step that a player must not reopen.
- `Plugin.rollKinds?: RollKindDefinition[]` (`dice/RollKind.ts`) — one entry
  per kind of roll a system makes: an unqualified `kind` ("skillCheck" — the
  host prepends the plugin id), a `parseMetadata` narrowing the persisted
  JSON, and a mandatory, framework-free `describe(roll) => { summary, tier,
detail? }`. `describe` is the single read path for a roll: because it is
  React-free it sits on the eager root export, so the desktop dice log, the
  entity window's Rolls tab, the mobile drawer, the status-bar banner and the
  roll haptics all show one answer instead of each deriving their own.
  `apps/web` reaches it through `describeRoll` (`src/lib/pluginUI.ts`);
  `plugin-runtime`'s `findRollKind`/`listQualifiedRollKinds` resolve the
  qualified `"<pluginId>:<kind>"` a roll persists, and `apps/api`'s
  `DiceRollService` rejects one nothing declares — and refuses a payload the
  kind's optional `parseWriteMetadata` (default: `parseMetadata`, via the
  SDK's `parseRollKindWriteMetadata`) returns null for. A kind whose
  `redactMetadata` swaps a sheet value for the outcome it produced must
  declare one that refuses that redacted shape: `describe` trusts a recorded
  outcome over the dice, so accepting it on write would let a Player record
  any outcome. Redaction is read-only. The dice
  are the other half of what `describe` reads, so a kind may also declare
  `validateWriteShape(metadata, { groups, modifier })` — run by the same
  service after the payload passes, false refusing the roll — to require the
  exact expression its payload implies (`matchesRollShape` covers the common
  case): an honest skill-check payload over a single d2 read as a Critical
  every time. Lanternfall's `skillCheck` declares one.
  The payload's numbers are the third half-truth: a Player could log "Wits
  +99" over honest dice. A kind may declare
  `verifySheetClaims(metadata, sheet)`; for a roller without `EDIT_ENTITY`
  the same service requires the roll to be linked to a character they own
  and hands the kind that entity's saved `extensionValues`, refusing the roll
  on false (`rollKindSheetClaimsHold`). Writers are trusted. The host never
  parses the sheet: Lanternfall's `skillCheck` compares the rating it was
  rolled with against the attribute on the sheet.
  `tier` is
  the coarse cross-system `DiceRollOutcomeTier`, or null for a roll with no notion of
  passing (damage, a consequence table). Building a roll is deliberately NOT
  part of the contract — a kind owns interpretation, which is the half that
  was being duplicated. Register with the SDK's `rollKind()` helper, which
  erases the payload type at the array boundary (same variance problem, and
  same answer, as `PluginUIRegistration`'s mixed slot-props array).
- `RelationshipTypeDefinition`, `EventTypeDefinition` — the other two v1
  extension points (a monster-stat-block shape was flagged as a future need
  but deliberately left undesigned until a real ticket needed one — KAN-195
  confirmed the existing generic `rollDice` mutation covers percentile
  systems too, so no dedicated dice-engine interface was needed).
- Optional React-free `@campaignos/plugin-sdk/ui` subpath: `PluginUISlot`,
  `PluginUIRegistration`, plus the concrete prop contract for each slot —
  `CharacterSheetSlotProps` (KAN-193; `savedExtensionValues` is the sheet as
  the server holds it, which differs from `extensionValues` while the viewer's
  own change awaits approval — roll from the saved one; carries
  `campaignId`/`onRollDice` since KAN-194 — any plugin mechanic that rolls dice must go through
  `onRollDice`, never `Math.random()` locally, so the roll lands in the
  campaign's shared dice-roll log), `DiceLogEntrySlotProps` (KAN-195,
  `{ roll: { label, groups, modifier, total } }`) for a plugin that wants
  to render its own dice-log row, and `CombatantCardSlotProps` (KAN-197 —
  registerable with no `entityType` filter, so one component can serve
  every entity type a plugin's combat system covers; carries
  `onCallCombatMethod`/`onSaveEntity`/`onRollDice`/`onSetPendingReaction`/
  `onClearPendingReaction` plus the campaign's `combatMode`, and two
  optional viewer facts: `viewerOwnsCombatant` — a PLAYER looking at their
  own character, who may call the plugin's member methods — and, for a
  writer, `ownerPlayerName`).
  `CombatParticipantView` and `PendingReactionView` keep only what the host
  reads — entity ids — with everything else in an opaque `state`/`payload`
  the owning plugin writes and its own card reads back (each roster row,
  `CombatantSummary`, carries that opaque `state` too, already redacted for
  the viewer, so a card can read what its plugin recorded about a target).
  They previously
  spelled out conditions/delayed-action/weapon-readiness/per-turn actions
  and an attacker's success tier + skill value, which is one system's turn
  economy in a supposedly neutral contract.
  `RollDiceInput`/`RollDiceResult` live in the non-UI `./dice` subpath (and
  are re-exported here) because `CombatExtension` on the eager root export
  needs them server-safe.
- Combat: `Plugin.combat?: CombatExtension`
  (`combat/CombatExtension.ts`) — a `stateKey` naming which of the plugin's
  own state slots holds the encounter, plus an optional async
  `computeTurnOrder(ctx)` returning entity ids (async, and handed a
  per-combatant `rollDice`, since a system may roll for initiative and
  those rolls belong in the shared log). This is the only part of
  `apps/web`'s Combat window that can't be system-agnostic; everything else
  a system needs mid-fight belongs on its `COMBATANT_CARD`.
  `validatePlugin` cross-checks `combat.stateKey` against the plugin's own
  `stateHandlers` keys, since a mismatch means the window reads a slot the
  server serves nothing for. Resolved by `plugin-runtime`'s
  `findCombatPlugin`; `null` is the host's cue not to offer the window.
- Server-side state: `Plugin.stateHandlers?:
PluginStateHandlerRegistration[]` (`state/`) — a `key` plus a
  `create(store)` that gets a `PluginStateStore` (`load`/`save`/`clear`/`modify` of
  an opaque JSON string, `pluginId` already bound by the host). This is
  what lets a plugin own the code that reads and writes its own shared
  campaign state. `PluginStateHandler` used to live in `plugin-runtime` on
  the reasoning that a handler needs Prisma — but it needs _persistence_,
  and it has to be declared here specifically, since `plugin-runtime`
  imports the plugin packages and `packages/database` imports
  `plugin-runtime`, so a plugin depending on either closes a cycle.
  `create` actually receives a `PluginStateHandlerDeps` object — the store,
  plus three narrow read ports the host implements in `packages/database`:
  `CampaignEntityDirectory` (`entityIdsIn`, and `entityIdsOwnedBy` — which
  of these ids are entities a given member owns), `CampaignDiceRollLog`
  (`findRoll(campaignId, rollId)` — one roll's roller, entity, qualified
  kind, metadata, faces and `createdAt`, null for another campaign's — and
  `rollsSince(campaignId, { rollerUserId, entityId, kind, since, limit })`,
  that roller's own rolls of that kind for that entity since an instant,
  earliest first, capped at 50: how a handler checks a member's roll was
  their FIRST try rather than the best of several), and `CampaignEntitySheets`
  (`sheetValues(campaignId, entityId)` — one live entity's scalar
  `extensionValues`, nothing else; plugin-runtime builds it per plugin from
  that plugin's own declared `entityType`s via `createCampaignEntitySheets`,
  so it only ever reads sheet data the plugin's own schema defines — how a
  handler checks the skill value a member's roll claims).
  `invoke` is handed a `PluginStateActor` (`{ userId, isWriter }`). A
  registration may list `memberMethods`: the only methods a non-writer
  member may call (the host enforces it, never for an Observer); what that
  member may do inside one is the handler's to check, from the actor. `RollDiceResult.id` lets a
  plugin point its handler at the roll it just made.
- Plugin theming: `Plugin.themes?: PluginTheme[]` — eager, framework-free
  metadata (`key`/`label`/`swatch`/`supportsColorScheme`, kebab-case `key`
  validated by `validatePluginTheme`, folded into `validatePlugin`'s
  per-plugin duplicate-key check) safe to import anywhere, including
  server-side. The heavier half lives in a separate
  `@campaignos/plugin-sdk/theme-assets` subpath so no CSS/React import
  leaks into a non-UI consumer: `PluginThemeAssets` pairs a `key` (must
  match a declared `PluginTheme.key`) with a lazy `stylesheet()` loader,
  optional `fonts`, and `icons` (`ChromeIconName` → lazy icon-component
  loader pairs — see `packages/ui`'s `ChromeIcon` below for the consumer
  side) plus an unused-so-far `decorativeAssets` map. `packages/plugin-
runtime`'s `listAllThemes`/`isKnownThemeKey` aggregate `themes` across
  every registered plugin for `apps/web`'s theme picker and
  `apps/api`'s `CampaignThemeService` (see the `theme/` domain aggregate
  above) to consume.

---

## packages/plugin-runtime (KAN-54)

`@campaignos/plugin-runtime` — discovers, validates, and registers
plugins conforming to `plugin-sdk`'s `Plugin` contract; `apps/api` depends
on it the same way it depends on `@campaignos/domain`.

- In-memory `PluginRegistry` (`register`/`get`/`getOrThrow`/`has`/`list`):
  `register()` runs `plugin-sdk`'s `validatePlugin` and rejects a
  duplicate plugin id, plus a cross-plugin `entityType` collision guard
  (a second plugin declaring an already-registered `entityType` throws
  instead of silently shadowing the first).
- `KNOWN_PLUGINS` is a static, statically-imported array (currently
  `@campaignos/lantern-plugin`'s `lanternPlugin`) — dynamic plugin loading is out
  of scope until `packages/compiler` exists. `createDefaultRegistry()` is
  what `apps/api` boots with. `knownPlugins.ts` is one of only **two**
  places in the whole repo allowed to name a concrete plugin (the other is
  `apps/web`'s `lib/knownPluginModules.ts`); an ESLint
  `no-restricted-imports` rule shared from the repo root
  (`eslint.pluginBoundary.js`) bans `@campaignos/*-plugin` everywhere else
  in core, type-only imports included, and `pluginBoundary.test.ts` in
  `apps/api`/`apps/web` asserts the same thing independently of lint.
- `registerPluginStateHandlers(plugins, storeFor, registry?)` builds the
  whole `PluginStateHandlerRegistry` from what plugins declare on
  `Plugin.stateHandlers`, handing each a store scoped to its own plugin id
  — this is the entirety of `apps/api`'s per-plugin server wiring, and it
  names nothing. `findCombatPlugin(plugins)` (`combatRegistry.ts`) does the
  same job for `Plugin.combat`, returning `{ pluginId, combat }` or `null`
  for the campaign's own `systemId` only — `null` for a core-only campaign,
  matching the server's plugin-state scoping. `hasAnyCombatPlugin` answers
  the build-wide question (whether the Combat window exists at all);
  `apps/web`'s `systemUnavailableWindowIds` folds a campaign's missing combat
  into its `disabledWindows`.
- `Campaign`'s active-plugin selection (a field/join-table recording which
  plugin(s) a campaign uses) is deliberately not built — Lanternfall's character
  sheet activates per-entity via `entity.type` matching a registered
  `EntityExtension`, no campaign-level toggle needed yet.
  `Campaign.disabledWindows` is the precedent to follow when one is.
- `themeRegistry.ts`'s `listAllThemes(registry)`/`isKnownThemeKey(key, registry)`
  flat-map every registered plugin's `Plugin.themes` (see plugin-sdk
  above) — deliberately doesn't depend on `@campaignos/ui`/`THEME_PRESETS`,
  `apps/web` concatenates the built-in and plugin-contributed lists itself.
  `apps/api`'s `CampaignThemeService` uses `isKnownThemeKey` to validate a
  `setCampaignThemePreset` call against a plugin-registered key, since
  `packages/domain`'s `CampaignTheme` itself only checks kebab-case shape.

---

## packages/lantern-plugin

`@campaignos/lantern-plugin` — Lanternfall, a small original game written for
this repository. It is the reference implementation of the plugin contract,
and it is deliberately small: read all of it before you build another plugin.
Its own `README.md` has the rules of the game.

- `sheets/` — three entity extensions ("Lantern Wayfarer", "Lantern NPC",
  "Lantern Relic") and the attribute helpers that everything else shares.
- `dice/skillCheck.ts` — the one roll kind: 2d10 plus an attribute against a
  difficulty. It declares every write-time check that a roll kind can have
  (`parseMetadata`, `parseWriteMetadata`, `validateWriteShape`,
  `verifySheetClaims`), and `redactMetadata`, which hides the rating from a
  viewer who may not read the sheet. The roll's own `modifier` stays public.
- `combat/encounter.ts` — pure functions over the encounter JSON, which
  include `redactEncounter`, the only thing between a player and a hidden
  combatant. `combat/EncounterStateHandler.ts` checks the arguments that
  clients send, and writes through `store.modify` so that no concurrent write
  is lost. A vigor write also carries the value the client last saw, and the
  handler applies the difference, so two hits at once both count. A masked
  combatant's "Unknown combatant N" is stored (`numberMasked`), so it stays
  with that combatant when the order changes, and `clearOverrides` keeps a
  masked combatant's vigor, because its condition word comes from there.
- `presentation/` — three themes and a timer-sound pack. Each has an eager
  metadata `index.ts` and a lazy browser payload under `assets/`.
- `campaign/` — relationship types and the showcase campaign for `pnpm seed`.
- `ui/` and `combat/ui/` — the sheet, the dice-log entry, and the combatant
  card. `LanternSheet` draws whatever fields the extension declares.

`tsconfig.json` excludes `src/**/ui` and `src/**/assets`, so the root export
that `apps/api` loads stays free of React, CSS, and audio.

---

## packages/mcp-server

Tool definitions and the GraphQL client behind the Model Context Protocol
surface (`apps/mcp` is the runnable stdio process). Split core from process so
the hosted Streamable HTTP transport can reuse the same tools without a fork.

The load-bearing rule: **this is a client of the API, a peer of `apps/web` —
not a second backend.** It never imports `@campaignos/database`, never touches
Prisma, never calls an application service. Authorization here lives entirely
in the resolver guards and the services' visibility filters; anything that
reached past them would have to reimplement the five-role matrix, and the
first rule it got wrong would be the one leaking a Storyteller-only entity to
a Player's AI assistant. Going through GraphQL inherits all of it by
construction.

- `src/client/` — `CampaignOSClient` (JSON + GraphQL-multipart uploads, built
  from a credential _passed in_, never module state, because the hosted mode
  needs one per request) and `operations.ts`, every document the server sends.
  `operations.test.ts` validates all of them against `apps/api`'s real
  `.graphql` files — introspection is off in production, so that test is the
  only thing standing between a renamed field and a broken tool in someone's
  AI client.
- `src/images/` — magic-byte format detection (never the file extension: the
  server cross-checks declared type against content and would reject a
  mislabelled file), deny-by-default local-path containment resolved through
  `realpath`, and SSRF guards re-checked after every redirect.
- `src/tools/` — 28 tools (14 read, 14 write; `tools.test.ts` pins the count).
  `toolsFor(options)` drops the three upload tools when neither image source
  (allowed local roots, remote fetching) is enabled — the hosted `/mcp` route
  therefore advertises 25.
  No delete/archive, no admin, no invites, no member management. Lists are
  capped, take `limit`/`offset`, and _say so_ when truncated, reporting the
  `nextOffset` that reaches the following page. Every write tool states who
  will be able to read what it writes, because every default in this system is
  the widest option — a new entity is `PUBLIC`, a new note is `SHARED`, and a
  new timeline event is `PUBLIC`.
  The write half is split by record kind (`entityTools`, `noteTools`,
  `eventTools`, `counterTools`, `imageTools`) with `writeTools.ts` as the
  barrel. Two helpers carry the rules that must not vary: `writeTool` /
  `imageUploadTool` in `factories.ts` build the eleven tools that are one
  mutation and nothing else, and `toInput` in `input.ts` builds every mutation's
  variables. **`toInput`, never `compact`** — `compact` shapes output, where an
  empty value is noise, and using it on the way in deleted the request:
  `content: ""`, `recipientIds: []` and `description: null` are all things the
  services act on, and all three were silently dropped. A field where emptiness
  means "clear this" is declared `clearable` on its tool.
  `SERVER_INSTRUCTIONS` in `server.ts` carries the same rule once up front,
  since the audience decision is made before a tool is chosen. Two levels
  read as narrower than they are and are pinned by tests for that reason: a
  `PRIVATE` note is visible to every Storyteller-tier member rather than to
  its author alone, and a `PRIVATE` entity is not narrower than a
  `STORYTELLER` one. Counters are the exception worth knowing — a counter's
  description and step text are never shown below Storyteller tier, so a
  consequence can be written there in full; but a counter set
  `visibleToPlayers` shows players its name and fill level, so the secret
  stays out of the name.
- `src/resources/` — the `campaign://` URI space (campaign, entity, note,
  session, event). A resource read is a GraphQL query with the caller's token
  on it, so it inherits the same guards a tool call does; a URI is
  caller-supplied input and is cross-checked against the record it names, never
  trusted as evidence of which campaign something belongs to.
  Each record kind has exactly one reader here — `readCampaignOverview`,
  `readEntityById`, `readNoteById`, `readSessionById`, `readEventById` — and the
  equivalent detail tool calls it rather than re-issuing the query. They were
  two copies before and had already drifted: `get_campaign_overview` honoured
  the caller's `limit` while the resource hardcoded the default, so the same URI
  answered at two sizes depending which door you came in.
- `src/prompts/` — `prep-session`, `recap-session`, `npc-from-brief`,
  `whats-changed-since`. **Campaign text is never interpolated into an
  instruction string.** It travels in its own message as an embedded
  resource, because a prompt is the one place user-authored text enters the
  conversation as an opening instruction rather than as an answer — the exact
  position a prompt injection wants. `campaignPrompts.test.ts` asserts the
  separation so an edit that splices a note body into an instruction fails.

Adding a tool means adding a document to `operations.ts` and a definition to
`readTools.ts` or the write module for that record kind; the schema-validation
and annotation tests cover it automatically, and a write tool built through
`writeTool`/`imageUploadTool` picks up the credential sentence with it.
`server.test.ts` drives the whole surface over a real in-memory MCP session,
which is what catches a registration mistake that handler-level tests cannot
see.

Two settings are required rather than defaulted, and both deliberately:
`CreateServerOptions.allowRemoteImages` (whether the upload tools may fetch a
URL — `true` on a laptop, `false` for the hosted route, and no default because
either would be wrong for one of them) and `ResolveImageOptions.allowRemote`
below it. `ToolContext.images` carries the whole `ResolveImageOptions` object
rather than re-spelling its fields, so `fetchImpl` cannot go missing from the
outbound image fetch the way it did when three upload tools each hand-wrote the
literal.

Bounds copied out of `packages/domain` (counter sizes and lengths) are pinned by
`domainConstants.test.ts`, which imports the domain package as a **dev**
dependency — the runtime graph stays free of it, and a bound that moves fails a
test here instead of quietly teaching models the wrong number.

Plugin awareness runs through the `campaignSystem` query and nothing else. It
covers `entityExtensions` (the sheet fields behind the opaque
`extensionValues` scalar) and `relationshipTypes` (the vocabulary, with its
`inverseOf` pairings) — the two a writing client cannot work without, since
`extensionValues` is an opaque blob and `Relationship.type` is a free string
that fragments silently when spelled inconsistently. Still unexposed:
`combat` and `stateHandlers`, which sit behind the generic
`pluginState`/`mutatePluginState` slot and would need tools of their own, and
`eventTypes`, which no shipped plugin declares yet. Extending this is additive
in `SystemSchemaService` — it reads the registry, never a plugin, so the
boundary holds.

## packages/ui (KAN-75/KAN-31/KAN-80 — thin scope: Badge, Button, Checkbox, ChromeIcon, CommandPalette, EmptyState, ErrorBoundary, FilePickerButton, Form, Icon, IconButton, ImageCropper, Input, Link, Modal, OverflowMenu, OverflowMenuItem, RowButton, SearchInput, Select, Tabs, Textarea, Window; plus Storybook)

`@campaignos/ui`, consumed by `apps/web` today. Deliberately not a full
design system yet — built to exactly what each landed ticket needed
(KAN-31 auth + campaign screens, KAN-80 desktop shell, later ones adding
`Checkbox`/`Select`/`Textarea`/`Tabs`/`CommandPalette`/`Icon` as each
feature needed them), per KAN-75's DoD ("not a speculative component
library built ahead of need"). Tables are still unbuilt — every list-shaped
window (Members, Sessions, Timeline, Notes, the start menu) ships as a
plain `<ul>` instead, matching current scale; pick a Table up when a
window's list actually needs it (sorting, pagination, columns).

**No build step.** `main`/`types` point straight at `src/index.ts` (no
`dist/`), same "just-in-time package" pattern as `packages/database` —
Vite in `apps/web` transforms the TSX/CSS-Modules source directly. No
`build` script in `package.json`; `turbo build` skips it. Has its own
`lint`, `test` (Vitest + Testing Library, mirrors `apps/web`'s config),
and `typecheck` (`tsc --noEmit`) scripts, all wired into the root
`pnpm turbo run lint build test` (CI runs this — see Testing section).
Storybook is set up (`.storybook/`, `*.stories.tsx` per component;
`pnpm --filter @campaignos/ui storybook` on port 6006) for developing
components in isolation — not part of the CI pipeline.

**Styling: CSS Modules on CSS-custom-property tokens**, not Tailwind,
not a headless lib like Radix (yet). Every component's `.module.css`
only ever references `var(--accent)` etc. — never a hardcoded color.

**Type scale**: every `font-size` is a `--fs-*` token, in rem. Nothing
sets a root font-size, so rem follows the reader's own browser text-size
setting and px silently ignores it — which is why the scale is rem even
though the sizes were chosen in px. Both rules are enforced by stylelint
(`declaration-property-value-allowed-list`), which documents the four
exceptions: the `16px` iOS no-zoom floor on field components (an absolute
px on purpose), `inherit`, `em` (sized against the parent deliberately),
and `calc()`/`clamp()` sizes derived from another dimension.

**Theming**: `src/tokens/tokens.css` (exposed via the `./tokens.css`
subpath export) defines the palette as `[data-theme="light"]` /
`[data-theme="dark"]` attribute blocks, with `prefers-color-scheme` as
the fallback when no `data-theme` is set on the document. This is the
mechanism that used to live directly in `apps/web/src/index.css`
(same custom-property names, moved not renamed). `apps/web`'s
`useThemePreference` hook is the theme-switcher UI (tri-state auto/
light/dark in the Taskbar tray), calling
`document.documentElement.setAttribute("data-theme", "...")`.

**Color presets** (KAN-142, additive on top of light/dark): `src/tokens/presets.ts`'s
`THEME_PRESETS` (`default`/`midnight`/`forest`/`crimson` — keys must match
`packages/domain`'s built-in `THEME_PRESET_KEYS`, server-side structural
validation lives there, this is just the label/swatch metadata for the
picker) pairs with `[data-preset="..."]` blocks in `tokens.css`, applied
via a `[data-preset]` attribute on `<html>` alongside `[data-theme]` — see
"Theme support" below for the campaign-default/personal-override resolution
(`apps/web/src/hooks/useCampaignTheme.ts`). A `presetKey` isn't limited to
these four anymore — a plugin can register its own via `plugin-sdk`'s
`PluginTheme` (see packages/plugin-sdk above); `apps/web` concatenates
`THEME_PRESETS` with every registered plugin theme for the picker, and
`[data-preset]` doesn't care which list a key came from.

**Chrome tokens + `ChromeIcon`** (additive, for plugin theming): a second,
purely-additive layer of CSS custom properties in `tokens.css`
(`--title-bar-height`, `--title-bar-pattern`, `--title-bar-border-style`,
`--button-border-style`, `--corner-treatment`, `--decorative-border-image`
— each consumed via `var(--x, <literal-fallback>)` in `Window.module.css`/
`Button.module.css`, so an unmodified preset renders identically) lets a
plugin theme restyle window/button chrome beyond just color. `ChromeIcon`
(`src/components/ChromeIcon/`) replaces `Window`'s five hardcoded lucide
glyphs (close/minimize/maximize/restore/refresh) with a lookup against
`chromeIconRegistry.ts` — a module-scoped `Map<string, Component>` +
`useSyncExternalStore` (not React context; only one theme is ever active
app-wide) — falling back to the caller's own lucide icon when nothing is
registered for that name. `apps/web`'s `applyPluginTheme()` (see "Theme
support" below) is what calls `setChromeIconOverride` per icon when a
plugin theme activates, and `clearAllChromeIconOverrides()` when it's torn
down. This is the mechanism behind the Lanternfall themes' lantern-shaped
close button (see packages/lantern-plugin above).

**Components** (`src/components/`, one directory each, barrel-exported
from `src/index.ts`):

- `Badge` — the small pill used for roles, statuses, counts and tags
  (`variant?: "neutral" | "accent" | "success" | "warning" | "danger"`,
  `size?: "sm" | "md"`, an optional uppercase+letter-spaced `caps`). Before
  this existed the same shape was re-authored per call site and had already
  drifted — three copies of the role chip alone disagreed on height, font
  size and letter spacing. Consumers: `Taskbar`, `MobileStatusBar`,
  `DashboardPage`, `AdminUsersPage`, `NoteViewWindow`,
  `TimelineWindow`, `CombatWindow`, and the entity window's tag/visibility
  chips. Deliberately left alone: shapes that aren't drifted copies of this
  one — `SessionsWindow`'s square mono number/status tiles, `CombatWindow`'s
  circular turn-order badge and solid current-turn pill.
- `Button` — native `<button>` props +
  `variant?: "primary" | "secondary" | "ghost" | "text" | "destructive" | "tab"`.
  Base class is `display: inline-flex; align-items: center; gap` so an
  `Icon` passed as a child lines up with label text with no extra wrapper.
  Defaults `type="button"` (like `IconButton`) rather than inheriting the
  native `<button>` default of `"submit"` — without that, any `Button`
  placed inside a `Form` was an accidental submit button.
- `Icon` — thin wrapper around a `lucide-react` icon component
  (`<Icon icon={Trash2} />`, `size`/`strokeWidth` default to `18`/`1.75`).
  Callers import the icon component itself from `lucide-react` (a direct
  dependency of both this package and `apps/web`) rather than this package
  re-exporting one per icon.
- `ChromeIcon` — `{ name: string, fallback: LucideIcon }`, resolves through
  `chromeIconRegistry` (see "Chrome tokens + `ChromeIcon`" above) before
  falling back to the plain `Icon`-wrapped lucide component. Used
  internally by `Window`'s five chrome glyphs, and open to a plugin's own
  components.
- `IconButton` — square icon-only button (`icon: LucideIcon`, `label:
string` doubling as `aria-label`/`title` since it's the only accessible
  name, `variant?: "secondary" | "ghost" | "danger"`). For dense rows
  (list-item edit/delete, confirm/cancel) where a full-width labelled
  `Button` would dominate — e.g. `TimelineWindow`/`SessionsWindow`/
  `MembersWindow`'s row actions, `NoteViewWindow`'s titlebar delete, and
  `MapsWindow`'s export/import trigger.
- `Input` — native `<input>` props + `invalid?: boolean` (sets `aria-invalid` + error styling).
- `Textarea`, `Select` — same shape as `Input` (native props + CSS Modules
  styling, no extra behavior).
- `SearchInput` — the icon-inset search/filter field backing all eight
  search/filter boxes in the app (`StartMenu`, `ExplorerWindow`,
  `TimelineWindow`, the entity window's list filter, etc.). Not built on
  `Input`, which is a 15px form field — every search box in the app is
  denser, so this owns its own three fixed sizing steps instead of
  hand-rolling the icon inset per call site (which is what six of the eight
  were doing before this existed, two more byte-identically).
- `EmptyState` — the shared empty/loading message, in two variants: an
  inline muted line and a centred panel (`title`/`body`). Replaces ~52
  hand-written `.empty`/`.emptyState` messages across 20 files that had
  each been re-authored with a slightly different padding/opacity. Renders
  a `<p>`, so a caller embedding it inside a `<ul>` keeps its own `<li>`
  wrapper.
- `RowButton` — the full-width transparent list row (`density?: "compact" |
"comfortable"`). Replaces four drifted hand-rolled copies (differing
  padding/font-size) — the entity window's note and map-appearance rows
  among them.
- `FilePickerButton` — a `Button`-triggered hidden `<input type="file">`
  (`onFileSelected`, `accept`, `label`). Built on the `useFilePicker` hook
  (`packages/ui/src/lib/useFilePicker.ts`, also exported directly) for the
  two call sites whose trigger isn't a `Button` — `MapsWindow` opens its
  picker from an `OverflowMenu` row, the entity window from an icon overlay
  on the portrait. The hook clears the input's value before invoking the
  callback, so re-picking the same file (the user just fixed it on disk)
  still fires.
- `ImageCropper` — the crop step between picking an image and uploading it
  (`{file, aspect?, aspectOptions?, maxOutputPixels?, maxOutputBytes?,
busy?, onCancel, onCropped, onUseOriginal}`). Wraps `react-easy-crop`
  (the package's only non-`lucide-react` runtime dependency) in a `Modal`,
  with a zoom range, a rotate-90° `IconButton`, and a `Select` shape picker
  shown only when `aspectOptions` has more than one entry. Deliberately has
  no `open` prop — a `<dialog>` stays mounted when closed, so callers render
  it only while there is a file to crop (see `useImageCropUpload` in
  apps/web). The canvas half is `src/lib/cropImageToFile.ts`, exported
  separately: it re-encodes the crop to a `File` whose declared type
  actually matches its bytes, which is what `LocalImageStore`'s
  `assertContentMatchesType` demands — GIF has no canvas encoder, so a
  cropped GIF comes back as a renamed PNG, and "Use original" is the escape
  hatch for anyone who needs the animation. It also walks a
  quality/resolution ladder to land under the server's 5MB cap rather than
  letting the upload bounce.
- `Checkbox` — native `<input type="checkbox">` wrapped in a `<label>`;
  takes a required `label: ReactNode`. `variant?: "pill" | "row"` (default
  `"pill"`): the default is the bordered chip forms use for a handful of
  prominent choices, `"row"` is unadorned — just the box, label, and a
  comfortable hit area — for a dense list of filters where a pill per line
  would be all chrome (added when `RelationshipGraphWindow`'s type/group
  filter panels turned out to be hand-rolling exactly this because only the
  pill variant existed).
- `Form` family (`src/components/Form/`) — `Form` (styled `<form>`), `Label`,
  `FormField` (`{label, htmlFor, error?, children}`, wires label/input/error
  association), `FormError` (form-level error banner), `FormActions`
  (right-aligned button row — extracted once 7+ *FormWindow components had
  duplicated the same Cancel/Save/Delete row markup, KAN-107 era). Not a
  form-state library — no react-hook-form, this is markup only.
- `Link` — polymorphic via a plain `as?: ElementType` prop (default `"a"`),
  no `react-router-dom` dependency in this package itself. Consumers do
  `<Link as={RouterLink} to="/x">` in `apps/web`. Same inline-flex + gap base
  as `Button`, for the same icon+text reason.
- `OverflowMenu` — anchored "more actions" trigger (`MoreVertical` icon by
  default, or a caller-supplied `icon`) for secondary actions that would
  otherwise crowd a window's action row (e.g. `MapsWindow`'s map-image/
  viewport-sync controls, the Taskbar's color-preset picker,
  `ForceOpenEntityAction`). The panel is portaled to `document.body` and
  positioned from the trigger's own `getBoundingClientRect()` rather than
  relying on CSS-absolute placement, since a `Window`'s scrolling body would
  otherwise clip it; `placement?: "up" | "down"` (default `"down"`) opens
  upward for a trigger near a window's bottom edge. `children` is a render
  prop — `(close: () => void) => ReactNode` — so each row decides for itself
  whether picking it should close the menu (a `Select` inside it shouldn't),
  rather than the menu closing on any click inside the panel.
- `OverflowMenuItem` — a menu row with real semantics: `role="menuitem"` by
  default, or `role="menuitemradio"` + `aria-checked` when a `selected` prop
  is passed. Before this existed, the panel styled its rows through a
  `.panel button` descendant selector, so every caller wrote a raw `<button>`
  with none of the `menu`/`menuitem` semantics its `role="menu"` wrapper
  implied — including the theme-preset pickers, which marked the active
  preset with a plain data-attribute (visible, never announced).
  `ThemePresetMenu` (`apps/web`, below) is the component this made possible.
- `ErrorBoundary` — a class component (React error boundaries have no hook
  form) catching a render throw from arbitrary child content; a
  caller-supplied `fallback(error, reset)` render prop, or a default alert
  fallback with a "Try again" button otherwise. `resetKey` remounts the
  boundary (clearing a caught error) when it changes — `WindowChromeHost`
  keys it on the window's title, so reopening a window that broke starts
  clean rather than replaying the previous error. Added because no error
  boundary existed anywhere in `apps/web`: a render throw from any window's
  content (a plugin-contributed sheet, a malformed live-subscription
  payload) used to unmount the entire React tree and blank the document.
- `Modal` — wraps a native `<dialog>` (`open`/`onClose` props). Calls
  `showModal()`/`close()` imperatively via a ref when available, falling
  back to toggling the `open` attribute directly when they aren't (jsdom,
  used in tests, doesn't implement `HTMLDialogElement.showModal`/`close`).
  Clicking the backdrop (`event.target === dialogRef.current`, the standard
  native-`<dialog>` trick) and native cancel (Escape) both call `onClose`.
  Used by the create-campaign dialog and `ManageCampaignModal`. Most other
  create/edit flows since KAN-107/108 use a desktop `Window` instead (via
  `useAddEditWindow`) rather than `Modal` — reach for `Window` for anything
  that behaves like the rest of the campaign desktop.
- `Window` (KAN-80/KAN-88, extended by KAN-106/110/111) — chrome for one
  desktop window: title bar (`title`, an optional `titleBarActions` node
  rendered between the title and the system controls — e.g. `EntityWindow`'s
  force-open trigger, registered via `useWindowTitleBarAction` so it
  survives a tab switch — an optional refresh button shown when `onRefresh`
  is passed, and a close button calling `onClose`, both now `Icon`-based —
  `RefreshCw`/`X` — rather than raw glyph characters) + body
  (`children`) + a resize handle + an optional blocking `isLoading` overlay
  (spinner + `role="status"`, covers the title bar/body/resize handle so
  none of them can be interacted with mid-refresh). A focus trap
  (`src/lib/focusTrap.ts`) keeps Tab/Shift+Tab cycling within the window,
  Escape calls `onClose`, and closing restores focus to whatever had it
  before the window opened — opt out per-window via `autoFocus={false}` for
  a window that's simply present on initial load rather than one a user
  action just opened. Drag/resize and z-index-to-front are still not
  implemented inside `Window` itself — it just exposes
  `onTitleBarPointerDown`/`onPointerDownCapture`/
  `onResizeHandlePointerDown` passthrough props so the consumer's own
  pointer-event logic (`apps/web`'s `useDesktopLayout` hook) can drive
  position/size/z-index externally.
- `Tabs` — accessible tab list (`role="tablist"`/`"tab"`/`"tabpanel"`,
  roving `tabIndex`, Arrow/Home/End keyboard navigation) over a
  `{items: {id, label}[], activeId, onChange}` shape; renders whatever
  `children` the caller passes for the active panel's content (the caller
  owns panel switching, `Tabs` only owns the tab strip + a11y wiring). Used
  by `EntityWindow`'s Overview/Relationships/Notes tabs.
- `CommandPalette` — presentational ⌘K-style palette: sectioned, scored
  results (`sections: {label, items: {id, icon?, label, sublabel?}[]}`),
  arrow-key navigation, `onCommit`/`onClose`, and an optional `notice` above
  the list (a failed search). Owns none of the actual
  search/matching logic or the keyboard shortcut to open it — `apps/web`'s
  `AppCommandPalette` (see apps/web section) supplies the query scoring,
  data sources, and global ⌘K/Ctrl+K listener on top of this shell.

Usage from `apps/web`:

```tsx
import {
  Button,
  Form,
  FormActions,
  FormField,
  Icon,
  Input,
  Link,
  Modal,
  Tabs,
  Window,
} from "@campaignos/ui";
```

Real consumers: `LoginPage.tsx`, `RegisterPage.tsx`, `DashboardPage.tsx`
(`Button`/`Form`/`Input`/`Link`/`Modal`); `DesktopBoard.tsx` (`Window`, see
`apps/web` section below); every `*FormWindow.tsx` component (`Form`/
`FormField`/`FormActions`/`Input`/`Textarea`/`Select`/`Checkbox`);
`EntityWindow.tsx` (`Tabs`); `AppCommandPalette.tsx` (`CommandPalette`); and
most components across `apps/web/src/components` for `Icon`, since the UI
polish pass that replaced ad hoc unicode glyphs with real icons. `Badge`,
`EmptyState`, `RowButton`, `SearchInput`, `FilePickerButton` and
`OverflowMenuItem` are each adopted broadly (dozens of call sites apiece)
rather than by one or two components — see each one's own entry above for
what it replaced.

The `Dock` component (KAN-80 — row of toggle buttons reopening closed
windows) and the dedicated `npcs` catalog window/`NpcsWindow` were
removed: NPCs are entities like any other, and reopening a catalog window
is handled by the desktop shell itself (start menu, desktop icons and
taskbar), which duplicated the Dock's job for every window except NPCs.
`EntitySidebar` — which took that job over first — was removed in turn
when the OS-style shell landed; the start menu owns navigation now.

React is a `peerDependency` only (not a devDependency of this package)
— deliberately, to avoid a second physical React copy under
`packages/ui` causing "Invalid hook call" once Vite bundles this
package's source into `apps/web`.

---

## packages/shared (not started)

Empty. Will contain shared utilities:

- Result
- Either
- Date helpers
- IDs
- Logger interfaces

Avoid business logic.

---

## packages/core (not started)

Empty. Purpose not yet defined in code — do not assume its role; confirm
with the user before adding files here.

---

# Applications

## apps/api

Current implementation:

- GraphQL server via `graphql-yoga` on top of `node:http`
  (`src/graphql/server.ts`, `src/graphql/schema.ts`,
  `src/graphql/context.ts`, `src/graphql/errors.ts`). Fully wired and
  boots: `schema.ts` merges the central `Root.graphql` with the entities
  module's typeDefs/resolvers, `context.ts` injects a singleton
  `entityService` into every request, `errors.ts` maps domain errors to
  proper `GraphQLError`s. `src/index.ts` imports `./graphql/server`.
  `graphql` is pinned to `^17.x` in `package.json`. The v16 era is over —
  `queryDepth.ts` and `queryCost.ts` are hand-written validation rules
  precisely because graphql-armor did not support v17 when they were added,
  and `serverHardening.test.ts` asserts v17 behaviour. Do not "restore" a
  `^16` pin on the strength of an older note; check `package.json`, which is
  the source of truth.
- Thirty vertical-slice modules under `src/modules/` today: `auth`,
  `adminUser`, `adminInvite`, `campaignInvite`, `passwordReset`,
  `campaigns`, `campaignMembers`, `entities`, `tags`, `relationships`,
  `notes`, `noteLinks`, `sessions`, `events`, `counters`, `timers`
  (campaign stopwatches/countdowns/round clocks, synced live to every
  client — see Real-time below), `diceRolls`,
  `pluginState`, `attachments`, `map` (Markers/Territories/multiple maps
  per campaign, KAN-50/51/52), `theme`, `soundscape`
  (the DM-controlled multi-channel sound dashboard, which replaced the
  synced YouTube player of KAN-140-143), and `workspace`
  (server-persisted per-user desktop layout + recent-entities state,
  KAN-103). Most follow the same `application/` (service, use cases) →
  `graphql/` (schema + resolvers) → `infrastructure/` (Prisma repository +
  mapper) layout. `pluginState` is a deliberate exception, and GraphQL-only:
  its persistence lives behind `PluginStateStore` in `packages/database`
  and its handlers live in the plugin packages — so the module itself owns
  a schema and resolvers and nothing else. A second, `noteLinks`, has
  `graphql/` + `infrastructure/` but no `application/`: its use cases live
  in `NoteService`. Only the most load-bearing modules are detailed below.
  See
  `docs/FEATURES.md` for current per-module status — that file is kept in
  sync with what's actually built, this section isn't re-derived from it
  automatically.
  - `src/modules/entities/`, split into `application/` (`EntityService.ts`
    — create/update/delete/get/list use cases), `graphql/` (schema +
    resolvers, fully implemented — `entities(campaignId, filter:
EntityFilter)` takes an optional `EntityFilter { type, nameContains,
tagIds }` input, passed unchanged through `EntityService.listEntities`
    down to `PrismaEntityRepository.findByCampaign`, which AND-combines an
    exact `type` match, case-insensitive `nameContains`, and an any-match
    `tagIds` filter via the `EntityTag` join — always excludes
    soft-deleted rows), and `infrastructure/` (`LocalImageStore` only —
    `PrismaEntityRepository`/`EntityMapper` moved to
    `packages/database/src/repositories/entities` (KAN-76), imported back
    via `@campaignos/database`). Also owns image upload:
    `uploadEntityImage(entityId, file: Upload!)` mutation over the
    [GraphQL multipart request spec](https://github.com/jaydenseric/graphql-multipart-request-spec)
    (native `graphql-yoga` support, no extra deps).
    `LocalImageStore.save()` validates MIME type (JPEG/PNG/GIF/WEBP),
    filename length, and a 5MB size cap, then writes to
    `UPLOADS_DIR/<entityId>/<uuid>.<ext>` and returns that path as
    `Entity.image`. `UPLOADS_DIR` defaults to `<cwd>/uploads` if unset
    (`src/config/env.ts`). Reads (`entity`/`entities`) require
    `requireCampaignRole(..., "VIEW_ENTITY")` (any role); writes
    (`createEntity`/`updateEntity`/`deleteEntity`/`uploadEntityImage`)
    require `requireCampaignWriter` (EDIT_ENTITY — Owner/Storyteller/
    Co-Storyteller, KAN-62). Player and Observer reads are additionally
    filtered to `Visibility: PUBLIC` via the domain's
    `canViewVisibility`/`filterByVisibility` — `entities` drops non-public
    results, `entity(id)` throws `FORBIDDEN` for a non-public entity.
  - `src/modules/campaigns/`, same layout: `application/`
    (`CampaignService.ts` — create/update/archive/list; `archiveCampaign`
    additionally requires an `OWNER`-role `CampaignMember` to exist —
    `CampaignMapper.toDomain` now hydrates `campaignMembers` via an
    `include: { members: true }` query, so this check is reachable
    (KAN-79)), `graphql/` (`createCampaign` guarded via
    `requireCurrentUser` and persisting the caller as the OWNER member;
    `updateCampaign`/`archiveCampaign` guarded via
    `requireCampaignRole(..., "MANAGE_CAMPAIGN_SETTINGS")` (Owner only,
    KAN-62); `campaigns` query scoped to the caller's own `CampaignMember`
    rows via `requireCurrentUser` (KAN-78) and excluding archived
    campaigns; `campaign(id)` requires `requireCampaignMember`). No
    `infrastructure/` left here — `PrismaCampaignRepository`/`CampaignMapper`
    moved to `packages/database/src/repositories/campaigns` (KAN-76).
  - `src/modules/auth/` (KAN-28), same layout: `application/`
    (`AuthenticationService.ts` — `register`/`login`, bcrypt hashing via
    `bcrypt-ts`, JWT issuance via `jsonwebtoken` with a minimal
    `{ sub: userId }` payload — full domain objects never go in the token;
    `register` validates the RAW password via `User.validatePlainPassword`
    before hashing — the domain entity only ever sees the hash, which
    would pass any length rule), `graphql/` (`login`/`registerUser`
    mutations returning `AuthPayload { token, user }` and also setting the
    HttpOnly auth cookie; `logout` clears it _and_ bumps the caller's
    `sessionsValidFrom`, since clearing a cookie cannot invalidate a token
    that is also returned in `AuthPayload.token` and accepted from an
    `Authorization` header — so it signs the account out on every device,
    and still succeeds for a caller with no live session; `me` query
    resolves `context.currentUser` or `null`). No `infrastructure/` left here —
    `PrismaUserRepository`/`UserMapper` moved to
    `packages/database/src/repositories/auth` (KAN-76). Session strategy is JWT
    (stateless, no session table) — decided explicitly over server-side
    sessions and refresh-token pairs; revisit only if
    revocation-before-expiry becomes a real requirement. Registration is
    now invite-only: `registerUser` requires a matching, pending
    `inviteToken` (see `adminInvite` below) — there is no open self-signup
    path. `login` also rejects a banned `User` (`isBanned()`), and
    `context.ts` re-checks ban state and `sessionsValidFrom` against the
    JWT's issue time on every request, not just at login. That decision
    lives in the exported, pure `resolveSessionUser(fetchedUser, claims)`
    rather than inline in `createContext`, so it is directly unit-testable
    without mocking the module-level repository singletons.
    `sessionsValidFrom` (renamed from `passwordChangedAt`) is the single
    revocation lever: a password reset, an authenticated password change,
    an email change, account deletion and `logout` all bump it, and every
    JWT issued strictly before it stops being honoured on the next request.
  - `src/modules/adminUser/` — `AdminUserService`: `listUsers` (cursor-
    paginated `adminUsers(before, limit): UserPage!`), `banUser`/`unbanUser`
    (self-ban blocked), `promoteToSysAdmin`. All gated by a dedicated
    `requireSysAdmin` guard (`currentUser.isSysAdmin()`) in
    `modules/auth/graphql/guards.ts` — orthogonal to the campaign-scoped
    `PermissionAction` system, since SysAdmin is a platform-level role, not
    a per-campaign one.
  - `src/modules/adminInvite/` — the account-creation gate.
    `AdminInviteService.createInvite({email})` (SysAdmin-only) generates a
    32-byte random token, persists only its SHA-256 hash plus a 7-day
    expiry, and emails an accept link
    (`{WEB_ORIGIN}/register/{token}`) via the shared `EmailService`/Resend
    (see `campaignInvite` below). `acceptAndCreateUser`
    (`PrismaAdminInviteRepository`) transactionally flips the invite to
    `ACCEPTED` and inserts the `User` row in one transaction, closing the
    accept-twice race. `revokeAdminInvite` (SysAdmin-only),
    `adminInvites` query (SysAdmin-only), and a public, guard-free
    `adminInviteByToken(token): AdminInvitePreview` (email only — lets
    `RegisterPage` preview whose invite is being accepted before login)
    round it out. Actual redemption is `auth`'s `registerUser`, not a
    mutation on this module.
  - `src/modules/search/` — campaign-wide search (KAN-280).
    `searchCampaign(campaignId, query, types, limit)` returns ranked,
    visibility-filtered hits across entities, notes, timeline events,
    session summaries and chat, grouped by type.
    `PrismaSearchRepository` runs Postgres full text in two passes per
    type: raw SQL for `ts_rank_cd`/`ts_headline` against the STORED
    generated `searchVector` columns (migration
    `20260815000000_add_search_vectors`), then an ordinary Prisma load of
    the ranked ids through each module's existing mapper — so what the
    service filters is the same aggregate every other read path produces.
    Three things about it are load-bearing:
    - **The authorization is the domain's.** Every hit goes through
      `canViewEntity` / `canViewNote` / `canViewEventVisibility` /
      `canViewSession` / `canViewChatMessage`. There is no visibility
      logic in the module, only the plumbing that applies it. A search
      index is a read path, and a read path carrying a second-hand copy of
      the rules eventually disagrees with the first-hand one.
    - **The counts cannot be used to infer hidden rows.**
      `SearchService.collect` lifts the chat feed's bounded refill loop,
      but reports `hasMore` from _visible_ hits only — where chat may
      honestly say `hasMore: true` on a short page because its client can
      page onwards, search has nowhere to page to, so the same flag would
      be a bare statement that hidden rows exist. Running out of rounds
      understates rather than leaks. `SearchService.test.ts` asserts it.
    - **No pagination, deliberately.** Rank shifts as content changes, so
      a `(rank, id)` cursor skips and repeats rows. `limit` (default 10,
      max 50) caps each type instead. Cost is bounded separately: one
      `searchCampaign` per document (`createMaxFieldOccurrencesRule`), a
      per-user and per-IP rate limit, `ts_headline` over a 20k-character
      prefix, and a `SET LOCAL statement_timeout` on every ranking query.
      Entity `extensionValues` are excluded from the index entirely, which is
      what keeps the redaction rule true of the highlighted excerpt and not
      just the row — see `canViewEntitySheet`. Snippets cross the GraphQL
      boundary as `[SearchSnippetSegment!]!` (`{text, matched}`) rather than
      HTML, so the highlight is a React `<mark>` and never
      `dangerouslySetInnerHTML` over campaign prose.
  - `src/modules/sheetChangeRequests/` — the approval queue for
    player-owned character sheets (see the `sheetChangeRequest` aggregate
    in packages/domain above). `SheetChangeRequestService.submit` (the
    entity's owning player only, and only while the campaign's
    `requireSheetApproval` is on — otherwise a ValidationError says to
    save directly) validates the proposal against the current plugin
    schema via `EntityService.validateSheetValues` and supersedes any
    existing PENDING row in place (one live PENDING per entity, partial
    unique index in migration `20260807011000_add_sheet_change_request`);
    `approve` applies through `EntityService.updateEntity` (full
    re-validation against the entity as it is NOW; a failure surfaces and
    the request stays PENDING — reject is the way out), `reject` just
    closes. **A PENDING request locks the sheet**: `EntityService` refuses
    any direct `extensionValues` write (or type change) on that entity
    until it is decided, because approval applies the proposal wholesale
    and would silently revert an edit made in between (a Storyteller applying
    damage). Only `approve` writes through, via `updateEntity`'s
    `applyingSheetChangeRequest` option; `CharacterSheetSection` shows a
    writer the sheet read-only with a banner while it holds. GraphQL: `sheetChangeRequests(campaignId, status)` +
    approve/reject are `requireCampaignWriter`; `mySheetChangeRequest`
    returns only the caller's own pending request (null otherwise, not a
    hint one exists); `submitSheetChangeRequest` guards membership at the
    resolver and ownership in the service, so the MCP path inherits it.
    The related per-viewer sheet redaction lives in the entities module:
    `Entity.extensionValues` resolves to `{}` (plus a computed
    `canViewSheet: Boolean!`) for viewers `canViewEntitySheet` denies, and
    `updateEntity` routes a player-owner through
    `EntityService.updateEntityAsOwner` (description/extensionValues only,
    `OWNER_EDITABLE_ENTITY_FIELDS` enforced on the raw input; sheet writes
    refused while approval mode is on).
  - `src/modules/campaignInvite/` — the per-campaign counterpart, scoped
    to a `campaignId` and pre-assigning a `CampaignRole`.
    `CampaignInviteService.createInvite` (`MANAGE_MEMBERS`) rejects
    inviting as `OWNER` and rejects an email that's already a member; same
    token/hash/7-day-expiry/Resend-email shape as `adminInvite`. Unlike
    `adminInvite`, redemption lives in-module:
    `acceptCampaignInvite(token)` — any authenticated user may call it, but
    the service enforces the caller's own email matches the invite's
    target email (blocks accepting someone else's invite from a different
    account) — then transactionally marks the invite `ACCEPTED` and
    inserts the pre-assigned-role `CampaignMember` row.
    `revokeCampaignInvite`/`campaignInvites(campaignId)` (`MANAGE_MEMBERS`),
    plus a public `campaignInviteByToken(token)` preview (campaign name,
    email, role). Also owns `ResendEmailService`
    (`infrastructure/ResendEmailService.ts`, the `resend` npm package) —
    shared by `adminInvite` and `passwordReset` too, despite living in this
    module, since campaign invites landed first.
  - `src/modules/account/` — `AccountService`: self-service operations a
    signed-in user performs on their own account, kept separate from
    `auth` (which owns getting _into_ an account and is reachable while
    logged out). `changePassword(userId, currentPassword, newPassword)`
    re-verifies the current password with `compareSync` before accepting a
    new one — holding a valid session is deliberately not sufficient, so a
    borrowed cookie can't lock the real owner out. Because the change bumps
    `sessionsValidFrom` and thereby invalidates the very JWT that authorized
    the request, the resolver re-issues a token via
    `authenticationService.issueToken` (public for exactly this reason) and
    calls `setAuthCookie`, returning `AuthPayload!`. Net effect: every other
    device is signed out, this one is not. Guard: `requireCurrentUser`.
    Every current-password check (password/email change, account deletion,
    API-token minting, OAuth approval) goes through one
    `assertCurrentPassword` with a lockout of its own
    (`User.failedReauthAttempts`/`reauthLockedUntil`): the attempt is
    reserved under a row lock before the compare
    (`UserRepository.claimReauthAttempt`) and decided from that claim's
    result, so a parallel burst gets at most `LOCKOUT_ATTEMPTS` compares.
    Login's lockout — trippable by anyone who knows the address — never
    blocks re-auth; a re-auth miss still counts toward login's too, and a
    correct re-auth clears only its own counter.
  - `src/modules/passwordReset/` — `PasswordResetService.requestReset(email)`
    always resolves regardless of account existence (same
    email-enumeration defense as `login`'s constant-time dummy-hash
    comparison); when the account exists, generates a token/hash pair
    (1-hour expiry, reissued onto any existing unused/unexpired row) and
    emails a reset link (`{WEB_ORIGIN}/reset-password/{token}`) via
    `ResendEmailService`. `resetPassword(token, newPassword)` validates the
    new plaintext password, then `useAndChangePassword` transactionally
    marks the token used and updates `User.Password` — bumping
    `sessionsValidFrom`, which invalidates any live JWT for that account
    per `context.ts`'s re-check. `login`, `registerUser` and
    `requestPasswordReset` are rate limited by `requireWithinRateLimit`
    (`auth/graphql/rateLimitGuard.ts`), keyed on both the client IP and the
    submitted email/token — on the _input_, never on a resolved account, so
    the limiter can't be used to probe which addresses exist.
  - `src/modules/pluginState/` — a generic, opaque per-`(campaignId,
pluginId, key)` JSON state slot for plugin-owned shared state; the API
    never inspects the `state` string itself. `pluginState(campaignId,
pluginId, key)` query (`requireCampaignMember`) and
    `mutatePluginState(campaignId, pluginId, key, method, argsJson)`
    mutation (`requireCampaignWriter` — same `EDIT_ENTITY` gate as
    `updateEntity` — with one exception: a method the plugin's registration
    lists in `memberMethods` is also open to a member holding
    `CREATE_DICE_ROLL`, i.e. a PLAYER and never an OBSERVER, outside
    scenario workspaces; `PluginStateHandlerRegistry.isMemberMethod` answers
    it, the handler gets a `PluginStateActor`, and a non-writer's returned
    state is passed through `redactForViewer` like the query's) both
    dispatch to a `PluginStateHandler` looked up in
    `context.pluginStateHandlerRegistry` by `(pluginId, key)`, returning
    `null`/no-op when nothing is registered for that key.
    `pluginStateChanged(campaignId, pluginId, key)` subscription
    republishes every mutation to watching members (a `null` state signals
    the slot was cleared). This is a deliberately _not_-combat-specific
    mechanism — it's the reusable transport any future plugin can use for
    its own shared campaign state, not just Lanternfall.

    Handlers are **not** written here and **not** registered by name.
    A plugin declares its own on `Plugin.stateHandlers` and implements them
    inside its own package (see packages/lantern-plugin above); `context.ts`
    calls `registerPluginStateHandlers(pluginRegistry.list(),
createPluginStateStore, campaignEntityDirectory, campaignDiceRollLog,
createCampaignEntitySheets)`,
    which builds the whole registry from what the
    registered plugins declare. Persistence is the core `PluginState` table
    (`packages/database`), reached through plugin-sdk's `PluginStateStore`
    port with `pluginId` already bound, so a plugin can only touch its own
    slots and never sees Prisma. Adding a plugin with shared campaign state
    needs no change in `apps/api` at all.

    There is deliberately **no `src/modules/combat/`**: an encounter's rules
    and its state handler belong to the plugin. Guards are still `pluginState`'s
    (`requireCampaignWriter` to act — except the plugin's declared member
    methods, above — and `requireCampaignMember` to read/subscribe).

  - `src/modules/diceRolls/` — `DiceRollService`,
    `PrismaDiceRollRepository`/`DiceRollMapper`, backing
    `campaignDiceRolls(campaignId, before, limit)`/`rollDice` and a roll
    subscription (see "Dice rolling" in `docs/FEATURES.md`'s Sessions &
    Timeline section for the full mechanic — every plugin's percentile/
    dice systems, including Lanternfall's, roll through this same mutation). Takes
    the shared `PluginRegistry` for one reason: a roll naming a `kind` no
    registered plugin declares is rejected rather than persisted as a row
    nothing can decode (`listQualifiedRollKinds`, mirroring how
    `EntityService` checks an entity type against the same registry) — and
    one whose `metadataJson` that kind's write-time parser refuses
    (`parseRollKindWriteMetadata`; see plugin-sdk's `Plugin.rollKinds` above
    for why a redacted payload must never be writable), or whose dice that
    kind's `validateWriteShape` refuses (`rollKindAcceptsWriteShape`), or —
    for a non-writer — whose sheet claims the kind's `verifySheetClaims`
    finds the linked character's saved sheet doesn't hold
    (`rollKindSheetClaimsHold`; such a roll needs a linked character).
  - `src/modules/counters/` — `CounterService`,
    `PrismaCounterRepository`/`CounterMapper`, backing
    `counters(campaignId)`/`counter(id)` and `createCounter`/
    `updateCounter`/`deleteCounter`/`setCounterProgress`/`advanceCounter`/
    `regressCounter`. The one thing worth knowing here: **reads are gated at
    the same tier as writes**. Every field, query included, goes through
    `requireCampaignWriter` (`EDIT_ENTITY` — Owner/Storyteller/
    Co-Storyteller), so a Player or Observer gets `FORBIDDEN` rather than a
    filtered subset. That is deliberately unlike `notes`/`relationships`/
    `sessions`, which let every member read and filter per-visibility: a
    counter is Storyteller pacing prep, and there is no player-facing
    version of it to fall back to — hence no visibility column on the model
    either. Id-addressed operations load the counter first and guard on its
    own `CampaignId` via `requireCounterManager` (`graphql/guards.ts`),
    never on a caller-supplied campaign id. `PrismaCounterRepository.update`
    replaces the whole `CounterStep` set in one transaction rather than
    diffing it — steps are value objects of the aggregate, and a half-written
    set would break the domain's contiguous-1..n invariant on the next read.
    Allowed in scenario workspaces (prep content, so no
    `requirePlayableCampaign`), and carried through `PrismaCampaignCloner`
    with progress reset to zero.
  - `src/modules/soundscape/` — the DM sound dashboard, which replaced the
    synced YouTube player (`mediaSync`, KAN-140-143). Two aggregates:
    `AudioTrack` (a campaign's uploaded library) and `SoundscapeChannel`
    (one layer of the live mix). Writes are gated on the `MANAGE_SOUNDSCAPE`
    permission; reads need only campaign membership, because hearing the mix
    and knowing what is playing is the feature rather than a privilege.

    **The channel never ticks.** It persists `offsetSeconds` (banked from
    previous runs) plus `startedAt` (non-null iff `PLAYING`), and every
    reader derives the live playhead from the two — wrapped by
    `durationSeconds` when looping, clamped to it when not. This is
    `CampaignTimer`'s model rather than `mediaSync`'s, and it is what makes a
    playing channel cost no traffic and a late joiner reconstruct the same
    playhead from one read. `Soundscape.serverNow` carries the clock
    correction, exactly as `CampaignTimer.serverNow` does.

    `soundscapeChanged(campaignId)` publishes the **whole mix** on every
    change rather than the channel that changed: a removal is a statement
    about the set, so a per-channel event would need a second shape for "and
    this one is gone" and a late-joining client would have to reassemble the
    set from deltas it never saw. It is also unfiltered — unlike
    `mediaSynced` there is no target list, so the Storyteller receives their
    own broadcast and needs no second local-apply path. Its codec travels by
    reference (encode the campaign id, re-read the mix) like the entity and
    event channels, so a `NOTIFY` payload stays small however many channels
    play.

    Uploads go through `LocalAudioStore` (its own magic-byte sniffer;
    `image-size` throws on audio), capped at 15MB per file and bounded per
    campaign by a track count and a byte budget. `uploadsStaticHandler`
    serves audio with real content types, `Accept-Ranges` and 206 responses
    — without which Safari refuses to play and no browser can scrub — and
    with `private, no-cache` plus a strong ETag rather than `no-store`, since
    a looping track would otherwise re-download every pass. Not a max-age:
    `no-cache` keeps the bytes but revalidates each playback, so a member who
    loses access stops being able to play the file at once.

  - `src/modules/campaignMembers/` (KAN-77) owns `CampaignMember` as its
    own aggregate (not nested under `Campaign`) and the shared guard
    library other modules build on (`graphql/guards.ts`):
    `requireCampaignMember` (any role, throws `ForbiddenError` if no
    membership), `requireCampaignRole` (membership + permission-matrix
    check, KAN-62 — `MANAGE_MEMBERS` gates `addCampaignMember`/
    `removeCampaignMember`/`updateCampaignMemberRole`), and
    `requireCampaignWriter` (shorthand for
    `requireCampaignRole(..., "EDIT_ENTITY")`). `CampaignMemberService`
    enforces the single-owner invariant in both directions: adding or
    promoting a second OWNER is rejected, and removing or demoting the
    existing OWNER is rejected so a campaign can never be orphaned.
  - `src/modules/tags/` (KAN-37), same layout: `application/`
    (`TagService.ts` — `addTagToEntity`/`removeTagFromEntity` (find-or-create
    the campaign-scoped `Tag` by normalized name, then idempotently
    attach/detach the `EntityTag` link), `listCampaignTags`, `listEntityTags`;
    takes both `TagRepository` and `EntityRepository` since it needs to
    resolve `campaignId` from `entityId` and validate the entity exists),
    `graphql/` (`addTagToEntity`/`removeTagFromEntity` mutations guarded
    via `requireCampaignWriter` (tags mutate shared world data, same as
    entity writes), `campaignTags` query via `requireCampaignMember` — the
    mutations resolve the entity first via `entityService.getEntity` to
    derive its `campaignId`, since neither takes `campaignId` directly;
    plus `Entity.tags` field resolver added directly to
    `modules/entities/graphql/resolvers/Entity.ts`, the one `Entity` field
    that needs `context`), `infrastructure/` (`PrismaTagRepository`,
    `TagMapper`).
- `JWT_SECRET` and `RESEND_API_KEY` are both loaded via `src/config/env.ts`
  (fail-fast if unset — `RESEND_API_KEY` is required for the invite/
  password-reset emails described above, there is no log-only stub path)
  from `apps/api/.env`, itself loaded via Node's native `--env-file` flag
  (`package.json` `dev`/`dev:debug` scripts) or, for tests, `vitest.setup.ts`
  via `process.loadEnvFile` — no `dotenv` dependency. `RESEND_FROM_EMAIL`
  is optional (defaults to `no-reply@storyforge.app`). `.env` is
  gitignored; `.env.example` is the committed template; CI supplies both
  required vars as workflow env vars instead (see Testing section).
- `config/env.ts` validates, not just reads. `required()` rejects any value
  matching `/change[-_]?me/i` or listed in its placeholder deny-list — a
  committed placeholder that happens to satisfy a length check is a published
  credential, which is exactly what the old 32-char-only `JWT_SECRET` check
  allowed. `WEB_ORIGIN` additionally has to parse as a bare origin (`new URL`,
  round-tripped against `.origin`, wildcards refused): the CORS layer
  substring-matches `*` in that value and, on a hit, reflects the caller's
  Origin with `Access-Control-Allow-Credentials: true`. Keep both when adding
  new required vars, and keep `.env.example` placeholders empty.

Not yet implemented: a DI container, an event bus, service
registration/wiring beyond manual instantiation. Auth/permission gating
(KAN-61/62) is a guard hierarchy in `modules/auth/graphql/guards.ts`
(`requireCurrentUser`) and `modules/campaignMembers/graphql/guards.ts`
(the rest), applied at the top of every campaign-scoped resolver across
every module:

- `requireCurrentUser` — authenticated, no campaign check (used directly
  by a few resolvers, e.g. `campaigns`/`me`, and as the base every other
  guard calls internally).
- `requireCampaignMember(context, campaignId)` — authenticated + any-role
  membership in the target campaign. Used for all reads, and for writes
  on the collaborative surfaces (notes, attachments) where Players are
  meant to write (`createNote` takes `authorId` from the membership).
- `requireCampaignRole(context, campaignId, action)` — membership +
  `hasPermission(role, action)` against the domain permission matrix
  (`packages/domain/src/permission`). `MANAGE_MEMBERS` gates the
  CampaignMember mutations; `MANAGE_CAMPAIGN_SETTINGS` gates
  `updateCampaign`/`archiveCampaign`; `VIEW_ENTITY` gates entity reads
  (combined with `canViewVisibility`/`filterByVisibility` so
  Player/Observer only see `PUBLIC` entities).
- `requireCampaignWriter(context, campaignId)` — shorthand for
  `requireCampaignRole(..., "EDIT_ENTITY")` (Owner/Storyteller/
  Co-Storyteller). Gates ALL world-data writes: entities (incl. image
  upload), tags, relationships, sessions, and events, plus `pluginState`
  writes (KAN-197's combat encounter — bar a plugin's declared member
  methods, which a PLAYER may call too, see the pluginState module) and
  dice rolls into a rollable session.
- `requireCampaignBroadcaster(context, campaignId)` — shorthand for
  `requireCampaignRole(..., "BROADCAST_TO_PLAYERS")`. Gates every
  Storyteller-only real-time push: force-sync viewport, force-open entity
  window, and `forceSyncMedia` (see "Real-time" below).
- `requireCampaignTimerManager(context, campaignId)` — shorthand for
  `requireCampaignRole(..., "MANAGE_TIMERS")`. Gates every timer write:
  create/edit/delete, and start/pause/reset/advance. Reads deliberately go
  through `requireCampaignMember` instead plus a per-role visibility filter
  (`modules/timers/graphql/guards.ts`'s `canViewTimer`) — a clock nobody at
  the table can read is not a clock, so unlike counters the write tier is
  NOT the read tier here.
- `requireCampaignChatSender(context, campaignId)`
  (`modules/chat/graphql/guards.ts`) — shorthand for
  `requireCampaignRole(..., "SEND_CHAT_MESSAGE")`. Gates `sendChatMessage`
  only. Reads go through `requireCampaignMember` with no further filter at
  all — every message in a campaign's party chat is visible to every member
  of it, which is exactly the equivalence that stops holding when whispers
  land (see "Real-time" below).
- `requireSysAdmin(context)` (`modules/auth/graphql/guards.ts`) —
  authenticated + `currentUser.isSysAdmin()`. Orthogonal to the
  `campaignId`-scoped guards above — gates `adminUser`/`adminInvite`'s
  platform-level mutations/queries, with no `PermissionAction` equivalent
  since there's no campaign to scope it to.

Treat any resolver missing one of these guards as a bug, not an accepted
gap, when touching this code. Related invariants enforced at the service
layer: a campaign has exactly one OWNER (`CampaignMemberService` rejects
adding/promoting a second owner AND removing/demoting the existing one —
so the campaign can never be orphaned; ownership transfer is not
implemented yet and would need an atomic swap), and archived campaigns
are excluded from `listCampaigns` (still reachable via `campaign(id)`).
An archived campaign is read-only: `requireCampaignMember` refuses every
mutation and every new subscription on it ("This campaign is archived.",
`campaignMembers/graphql/archivedCampaign.ts`), except the per-viewer
`saveWorkspaceState`/`markChatRead`/`leaveCampaign`, and `CampaignDesktopPage`
sends a reader who reaches one back to the dashboard.

Remaining known gaps: visibility-based read filtering now covers entities,
timeline events and maps, but each aggregate carries its own enum rather than
sharing one — `EntityVisibility` (`PUBLIC`/`STORYTELLER`/`PRIVATE`),
`EventVisibility` (`PUBLIC`/`STORYTELLER`, KAN-49), `MapVisibility`
(`PUBLIC`/`STORYTELLER`, shared by maps, markers and territories, a feature
inheriting its map's), `SessionVisibility`
(`PUBLIC`/`PRIVATE`, gated on attendance rather than role alone) and
`Note`'s `SHARED`/`PRIVATE`/`TARGETED` (KAN-63); `DiceRoll.visibility`
is the one that is still schema-only, with no resolver filtering behind
it. The `Campaign.members`
field resolver is unguarded by design for now (the web app reads it to
resolve the viewer's own role — needs a dedicated "my membership" query
before it can be restricted, though the members it returns now expose
only `displayName`/`avatarUrl`, not peer emails — see
`auth/graphql/userFieldVisibility.ts`); `Campaign.name` is globally unique across
all users (single-tenant assumption baked into the schema — revisit
before multi-tenant use).

No business logic belongs here — resolvers call services, services call
repositories.

---

## apps/web

No longer the default Vite scaffold — routing, a GraphQL client, full
auth flow, and the campaign desktop shell are all wired:

- `react-router-dom` v7 (`src/router.tsx`/`src/routes/routeConfig.tsx`):
  `/login`, `/register`, `/register/:token` (invite-token registration),
  `/invites/:token`, `/forgot-password`, `/reset-password/:token` (all
  public — reachable while logged out by design, since a locked-out or
  not-yet-registered visitor is by definition unauthenticated),
  `/dashboard` and `/campaigns/:id` (behind `ProtectedRoute`), and
  `/admin/users` (behind the separate `AdminRoute`).
- `ProtectedRoute` (`src/routes/ProtectedRoute.tsx`) — runs the `me`
  GraphQL query via `urql`, redirects to `/login` if `data.me` is null.
- `AdminRoute` (`src/routes/AdminRoute.tsx`) — same shape as
  `ProtectedRoute` but additionally checks `me.role === "SYSADMIN"`,
  redirecting non-admins away from `/admin/users`.
- `urql` client (`src/lib/urqlClient.ts`), `Provider` wired in `main.tsx`.
  `lastGoodDataExchange` (`src/lib/lastGoodData.ts`) keeps a mounted query's
  last good `data` beside the `error` when a re-read fails for a transient
  reason (network, 5xx, rate limit), and never over a refusal (`FORBIDDEN`,
  `NOT_FOUND`, `UNAUTHENTICATED`). So `data` with an `error` means "possibly
  out of date", and only an answer without a transient error may be read as
  "not there" — `isTransientError` tells the two apart. `RequireAuth` follows
  the same rule: a verified page stays mounted until `me` answers null.
  A data window follows it through `windowQueryGate`
  (`src/components/WindowQueryGate.tsx`), whose required `loaded` flag says
  whether there is anything to keep: the gate replaces the window only on a
  first load, or on a refusal. Past the gate, render
  `<StaleNotice error={error} noun="…" onRetry={refetch} />`, which says the
  refresh failed and offers a retry. A window with several mutations on one
  error line picks the error with `useLatestError` (`src/hooks/`), never
  `a.error ?? b.error`: urql keeps each error until that same mutation runs
  again, so the first in line would mask every later failure.
- `LoginPage`/`RegisterPage` (`src/pages/`) — built on `@campaignos/ui`
  (KAN-75): `Form`/`FormField`/`Input`/`Button`/`Link`. Fully wired to the
  `login`/`registerUser` mutations; on success, `navigate("/dashboard")`.
  `RegisterPage` additionally resolves `adminInviteByToken(token)` at
  `/register/:token` to preview which email the invite targets before
  submitting, since registration always requires a valid invite token.
- `ForgotPasswordPage`/`ResetPasswordPage` — `requestPasswordReset(email)`/
  `resetPassword(token, newPassword)`, the standard forgot/reset flow (see
  the `passwordReset` module in apps/api above); `ForgotPasswordPage`
  always shows the same "check your email" success state regardless of
  whether the account exists, matching the API's enumeration-safe
  behavior.
- `AcceptInvitePage` (`/invites/:token`) — resolves
  `campaignInviteByToken(token)` to preview the campaign name/role before
  the visitor logs in or registers, then `acceptCampaignInvite` once
  authenticated.
- `AdminUsersPage` (`/admin/users`, SysAdmin-only) — `adminUsers` list
  (ban/unban/promote row actions) plus `AdminInviteDialog` (create/revoke
  `AdminInvite`s) for onboarding new accounts — the only UI surface for
  inviting a brand-new user into the platform at all.
- `DashboardPage` (`src/pages/DashboardPage.tsx`) — lists the caller's
  campaigns (`campaigns` query) with member count and the caller's role
  per card; "New campaign" opens `CreateCampaignDialog` (a `Modal` +
  `createCampaign` mutation, re-fetches the list on success); each card
  has an "Enter campaign" button (`navigate('/campaigns/${id}')`) and,
  for the `OWNER` role, a "Manage" button opening `ManageCampaignModal`
  (KAN-82 — name/description edit via `updateCampaign`, the Features
  checklist (`TOGGLEABLE_WINDOW_CATALOG`), game system, combat mode and
  combat turn length, plus an
  archive flow gated behind an inline confirm step; both actions
  refetch the dashboard's campaign list on success). Note this modal is
  reachable only from the dashboard, not from inside a campaign — it holds
  standing settings, not anything a Storyteller reaches for mid-session, so
  a feature that needs both (timers: default turn length here, the clocks
  themselves in the `timers` window) is split across the two surfaces.
- `CampaignDesktopPage` (`src/pages/CampaignDesktopPage.tsx`, KAN-80) —
  loads the campaign via the `campaign(id)`/`me` queries, resolves the
  caller's role from `campaign.members`, then renders `DesktopBoard` or
  `MobileDesktop` via `useMediaQuery(MOBILE_MEDIA_QUERY)`
  (`src/lib/breakpoints.ts`). That query is two clauses, not one width:
  under 768px wide, **or** `(pointer: coarse)` under 1024px — so a tablet
  gets the mobile shell rather than a window manager sized for a mouse,
  while a touchscreen laptop (primary pointer `fine`) keeps the desktop.
  Being pointer- and width-dependent, it can flip on an orientation change
  alone; both shells read the same layout state, so crossing that line
  mid-session keeps whatever was open. Also
  mounts, unconditionally and regardless of which window has focus:
  `AppCommandPalette` (the global command palette) and
  `ForceOpenEntityListener` (KAN-133 — receives a Storyteller's
  force-open-entity broadcast, see the real-time section below) and
  `ForceOpenEventListener` (its timeline twin), plus wires
  `useWorkspaceStateSync` (KAN-103/104) alongside `useDesktopWindowsController`,
  `useCampaignTheme` and `useExplorerPreferences` — the last two own state a
  window reads but cannot hold, because both shells unmount a window's
  content whenever it isn't in the foreground.
  - `DesktopBoard` (`src/components/DesktopBoard.tsx`) — renders one
    `@campaignos/ui` `Window` per entry in `WINDOW_CATALOG`
    (`src/lib/windowCatalog.ts`), positioned/sized/z-ordered from
    `useDesktopWindowsController`/`useDesktopLayout`
    (`src/hooks/useDesktopLayout.ts`). That hook owns drag and resize
    (pointer-event based, clamped to the board's bounds, KAN-88; a drag
    moves the window with a CSS `transform` rather than writing `left`/
    `top`, so the browser compositor handles it with no layout/repaint of
    the window or anything under it, committing the real coordinates once
    on pointerup — and both gestures register `pointercancel` alongside
    `pointerup` and hand back a teardown, so a gesture the OS revokes
    mid-drag, e.g. an edge swipe, doesn't leave the listeners bound for the
    rest of the session), bring-to-front on click/drag-start, close/reopen
    (`toggle`), _named layout presets_ (KAN-101 — `savePreset(name)`/`applyPreset(name)`,
    stored alongside the layout itself), and dynamic per-id windows
    (KAN-95 — `openWindow`/`closeWindow` for windows not in the static
    catalog, e.g. an entity detail window keyed `entity:<id>`) — a dynamic
    window's content element is now built once, when the window opens,
    rather than rebuilt for every open window whenever the set of open
    windows changes. Each window's chrome (`WindowChromeHost`, which also
    wraps the content in `@campaignos/ui`'s `ErrorBoundary` — see above) is
    memoised on its own geometry so a layout change to one window doesn't
    re-render every other open window's title bar and icons. Everything
    persists to `localStorage` under `campaignos:desktop:<campaignId>` on
    every drag/resize-end/toggle/preset change, so arrangement survives a
    page reload, scoped per campaign — and, since KAN-103/104, the same
    layout plus the recently-opened-entities list, the theme override, the
    named presets and the UI-preferences blob additionally sync to the
    server per user per campaign (`useWorkspaceStateSync`, debounced save,
    server hydration on mount, fails open to localStorage-only on any
    error). Windows also carry real window-manager state: `minimized`
    (open but rolled down to the taskbar — distinct from `hidden`, which is
    closed), `maximized`, and the `restore` geometry captured before a
    maximize/snap. All three are optional fields, so a layout persisted
    before they existed — in localStorage or in a server workspace snapshot
    — still loads. Drag-to-edge snapping (top = full, left/right = half),
    `arrange("tile" | "cascade")` and `showDesktop()` sit on top of the same
    hook; the geometry rules themselves are pure functions in
    `src/lib/windowSnap.ts`.
  - **Desktop shell** (the OS treatment): `CampaignDesktopPage` is
    full-bleed (`position: fixed; inset: 0`, overriding `index.css`'s
    centered `main`) and stacks `DesktopBoard`, `Taskbar` and `StartMenu`
    over a plain themed background (`background-color: var(--bg)` plus an
    optional `--desktop-bg-image` campaign background, see Theme support
    below). The earlier `DesktopWallpaper` canvas constellation backdrop has
    been removed — even after being frame-rate-capped to fix a
    `backdrop-filter: blur()` chrome-flicker regression, it was still net
    overhead for a background that's meant to read as inert.
    - `Taskbar` — presentational: start button, one button per _open_
      window (`src/lib/taskbarItems.ts` derives the list and the focused id
      from the layout's z-order), and a tray with the role chip, the theme
      control (`useThemePreference` — tri-state auto/light/dark writing
      `[data-theme]`, applied before first paint from `main.tsx`), a
      `ThemePresetMenu` for the personal color-preset override (see Theme
      support below), a clock and the show-desktop strip.
    - `StartMenu` — navigation: pinned catalog windows, this campaign's
      entities grouped/collapsible by type, recently-opened entities, the
      writer-gated create actions, saved layout presets, and a footer with a
      dashboard button and a log-out button (`logout` mutation, then
      navigates to `/login`). Its search is a shallow client-side filter over
      what the menu already shows (ranked with `commandScore.ts`); ⌘K's
      `AppCommandPalette` remains the deep search — now server-side and
      across all five content types, not just notes and sessions.
      Traps Tab within its own panel while open and restores focus to
      whatever opened it on close. Its Recent + Entities sections are
      `EntityBrowserSections` (`src/components/EntityBrowserSections.tsx`),
      shared with `MobileHome` below rather than each hand-rolling the same
      markup over the same `useStartMenuContent` data — a `density?:
"compact" | "comfortable"` prop is the one deliberate difference
      between the two (mobile wants the larger touch target).
    - `DesktopIcons` — the catalog as desktop shortcuts (a single click or
      Enter opens — or raises/restores an already-open window — and leaves
      that icon visually selected).
    - `DesktopContextMenu` — right-click the desk for the create actions,
      tile/cascade, show desktop and "Reset layout" (which clears storage
      and restores `DEFAULT_LAYOUT`).
    - `useQuickCreateWindows` — the one implementation of "New Entity"/"New
      Note" window opening, shared by the start menu, the context menu and
      the command palette.
  - `MobileDesktop` (`src/components/MobileDesktop.tsx`) — an Android-style
    launcher, not a single-panel fallback reusing `Taskbar`/`StartMenu` (an
    earlier iteration did; it's since been rewritten). Five dedicated
    components, all reading the _same_ shared `useDesktopWindows()` layout
    `DesktopBoard` reads — which screen shows is _derived_, not owned, so
    there's no separate mobile window model to keep in sync:
    - `MobileStatusBar` — the same tray controls as desktop's `Taskbar`
      (role/theme/preset/media/clock, the preset control the same
      `ThemePresetMenu` `Taskbar` uses, just `placement="down"` since the
      status bar sits at the top of the screen and `Taskbar` sits at the
      bottom); also the surface for the dice-roll heads-up notification and
      the drag handle for the dice drawer (both below).
    - `MobileHome` — the "home screen": header, search, an app-icon grid,
      quick-create actions, recents, and the full grouped entity list, all
      driven by `useStartMenuContent` — the _same_ hook `StartMenu` uses,
      so mobile has full feature parity with desktop by construction, not
      a parallel reimplementation kept in sync by hand. Its recents/entity
      list is the same `EntityBrowserSections` `StartMenu` uses (see
      above), with `density="comfortable"`.
    - `MobileAppScreen` — the full-screen foreground "app": resolves the
      active window the same way desktop does and renders its identical
      content, just without draggable chrome, plus a Back app-bar. That app
      bar is also mobile's `WindowChromeHost`: it provides
      `WindowChromeContext`, so content's `useWindowChromeSync`/
      `useWindowTitleBarAction` calls land somewhere instead of falling
      through to `NOOP_CHROME`, and the refresh button, an indeterminate
      loading bar and any title-bar action show up in the bar. That refresh
      is mobile's only refetch affordance, since the shell disables
      pull-to-refresh on purpose. `setHasUnsavedChanges` is the one part it
      accepts and drops — that flag guards a _close_, and Back/Home
      minimize. Content is wrapped in the same `ErrorBoundary` desktop
      windows get; without it a throwing app unmounted the whole shell,
      nav bar included.
    - `MobileRecents` — an Android-style task switcher built from the same
      `buildTaskbarItems` desktop's `Taskbar` uses; tap to resume, "×" to
      actually close — the only place mobile closes rather than
      backgrounds (minimizes) a window. "Leaving" an app via Back/Home
      minimizes it, so resuming from the grid or Recents picks up exactly
      where it was.
    - `MobileNavBar` — Back/Home/Recents, replacing `Taskbar` on mobile.

    A new `isMobile` third param on `visibleWindowCatalog(role,
disabledWindows, isMobile)` lets a catalog entry opt out on mobile via
    `mobileHidden`.

  - **Mobile dice-roll drawer + status-bar notification** — tapping the
    status bar (excluding its own controls, so the theme/preset/media
    buttons keep working) opens `MobileDiceDrawer` — an Android
    notification-shade-style, **read-only** live feed of
    `campaignDiceRolls` + the roll subscription (same GraphQL documents
    `DiceRollsWindow` uses on desktop; rolling dice still requires opening
    the Dice Rolls app). It opened on a hold-then-swipe-down gesture
    originally: that starts at the top of the viewport moving downward,
    which is exactly the browser's pull-to-refresh, and no arming delay
    separated the two reliably — a missed pull reloaded the app and lost
    the session. Worth knowing before adding another vertical gesture here;
    `useEdgeSwipeBack` (below) is horizontal for the same reason.
    Independently, `MobileStatusBar` shows every incoming roll as a
    4-second heads-up banner, titled and colored by `describeRoll`
    (`src/lib/pluginUI.ts`) — the rolling plugin's own reading of the roll,
    via its `kind` (see plugin-sdk's `Plugin.rollKinds` above), rendering
    neutrally with the roll's plain label when it has no kind. This used to
    key off the rolling ENTITY's type and fall back to `roll.label?.trim()`,
    which printed the raw encoded payload for every roll kind a
    plugin's classifier didn't cover. `DiceRollFeedbackListener`
    (mounted once per campaign, both shells) pairs the roll sound with a
    `navigator.vibrate` pulse shaped by that same tier
    (`src/lib/diceRollHaptics.ts`), no-oping on the many platforms without
    a motor.

  - **Mobile platform rules.** The mobile shell targets phone hardware, not
    just a narrow viewport, and these are the pieces that are easy to
    regress:
    - **Safe areas.** `index.html` carries `viewport-fit=cover`; without it
      every `env(safe-area-inset-*)` is 0 and the padding below is a no-op.
      `index.css` aliases the four insets as `--safe-top`/`-bottom`/
      `-left`/`-right` (always with a `0px` fallback — a bare `env()` an
      engine doesn't know invalidates the whole `calc()` rather than
      resolving to zero). `MobileStatusBar` and `MobileNavBar` grow past
      the notch and the home indicator with content-box padding, so their
      controls keep a full-height row; the screen container takes the
      horizontal insets so the bars stay full-bleed.
    - **Shell metrics.** `--statusbar-height`/`--statusbar-button-size`/
      `--taskbar-height` are overridden on `.wrap` in
      `MobileDesktop.module.css`, not per bar — they're custom properties,
      so the status bar, nav bar and drawer inherit one consistent set even
      though they live in different stylesheets. `(pointer: coarse)` grows
      them for touch; `(max-height: 480px)` shrinks them for landscape and
      must stay ordered after it, since a landscape phone matches both.
    - **Touch targets** reach ~44px under `(pointer: coarse)` in
      `IconButton`, `OverflowMenu`, `RowButton`'s comfortable density and
      the shell's own hand-rolled buttons. `IconButton` grows its box
      rather than layering an invisible hit area, since these sit in dense
      rows where oversized overlays would steal taps from the neighbour.
    - **16px field floor.** Every field component in `packages/ui` raises
      its font to 16px on coarse pointers, because iOS Safari zooms in on a
      smaller one and never zooms back — unrecoverable in a
      `position: fixed` shell. `fieldFontSize.test.ts` fails if a new field
      component skips it. It can't be one global rule: a bare
      `textarea`/`select` selector loses to each component's own class.
    - **Gestures.** `useEdgeSwipeBack` only arms in the leftmost 24px, which
      is what keeps it off Leaflet, `@xyflow` and scrolling tables, and it
      bails the moment a drag turns vertical. It's additive — `MobileNavBar`
      remains the keyboard/screen-reader path.
  - `WINDOW_CATALOG` (`src/lib/windowCatalog.ts`) is data-driven —
    `{id, title, render, visibleToRoles?, toggleable?}` entries. There is no
    dedicated `npcs` entry — NPCs are entities like any other, reached via
    the start menu's Entities list. Each entry also carries the `icon` the
    desktop icons, taskbar buttons and start-menu tiles all draw.
    `visibleWindowCatalog(role, disabledWindows?)` (KAN-142's granular
    per-campaign settings) filters both the per-role rule below and an
    Owner-controlled `Campaign.disabledWindows` list — `toggleable: true`
    marks the entries (`sessions`/`timeline`/`notes`/`relationships`/`maps`/
    `diceRolls`/`explorer`/`counters`/`timers` — keep this in step with
    `TOGGLEABLE_WINDOW_IDS` in `@campaignos/domain`'s `Campaign`, which
    validates the ids) an Owner can turn off from `ManageCampaignModal`'s
    "Features" checklist; `members`, `theme` and `search` are exempt since
    none is a "feature a campaign might not need" — for search specifically,
    "this campaign opted out of being findable" is not a thing an owner would
    mean, and with the feature windows off there is simply less to find.
    `disabledWindows` is a client-side presentation toggle only: no server
    code reads it, so a disabled feature's queries and mutations still work
    through the API and the MCP tools. All entries below are real, role-aware
    content today — no `ComingSoonPanel` placeholders remain:
    - `members` (`MembersWindow`) — Owner gets add/remove/change-role with
      mutation errors surfaced in a `FormError` banner; hidden entirely from
      Players/Observers via `visibleToRoles`.
    - `sessions` (`SessionsWindow`) and `timeline` (`TimelineWindow`) —
      list + create/edit/delete for `Session`/`Event`, writer-gated
      (Owner/Storyteller/Co-Storyteller) the same way world-data mutations
      are elsewhere. `TimelineWindow` (and the entity window's
      `TimelineTab`) badge a `STORYTELLER`-visibility event as "Storyteller
      only" — a marker, not a filter: the API never sends those rows to a
      Player in the first place. Rows carry a writer-only drag handle wired
      to `hooks/useListReorder.ts` (KAN-49), which is the app's only
      drag-reorder and its second hand-rolled pointer gesture after
      `useDesktopLayout.startDrag` — there is no dnd library here, and the
      handle rather than the row carries `touch-action: none` so the mobile
      shell can still scroll the list. Reordering is disabled, with a stated
      reason, while the search or participant filter is narrowing the list:
      a drop between two visible rows is ambiguous when rows are hidden
      between them. Neither list re-sorts client-side — the server is the
      sort authority, and a disagreement would make the drop anchor point at
      the wrong event.
    - `event:{id}` (`EventWindow`) — the read view of one event: image, full
      description, participant chips, session and visibility, with a
      writer-only Edit that opens the shared `event-form:{id}` window. Same
      view/edit split as `note:{id}` vs `note-form:{id}`, and restorable
      through `dynamicWindowRegistry` for the same reason.
      Opened by a title click from both `TimelineWindow` and `TimelineTab`,
      for every role.
    - `explorer` (`ExplorerWindow`) — the campaign's file browser, and the
      one window that shows two kinds at once. `ExplorerWindow` is a thin
      container: queries, roles, search and the create actions. Everything
      it draws comes from `components/explorer/` — `ExplorerShell` (toolbar,
      breadcrumb, icon-grid/list pane) over a recursive `ExplorerTree`,
      neither of which knows what it is rendering. The shell is fully
      controlled: view mode, sort, selection and search all live above it,
      because all four have to outlive it. View mode, sort and the open
      folder are persisted per user and campaign via
      `useExplorerPreferences`/`ExplorerPreferencesContext` (view mode per
      pointer class — list on touch, icons on a mouse), riding the same
      `WorkspaceState.preferences` blob the theme override rides. The two
      halves of the tree are pure modules in `src/lib`:
      `entityExplorerSource.ts` (category → type, delegating the grouping to
      `entityGroups.ts` rather than re-deriving it) and
      `noteExplorerSource.ts` (the real `Note.parentNoteId` hierarchy).
      Adding a third kind means one more source module, not a change to the
      shell — the contract is the `ExplorerNode`/`ExplorerItem` pair in
      `components/explorer/explorerTypes.ts`, and selection is a plain
      prefixed node id (`entities:CHARACTER:NPC`, `notes:<id>`) so the shell
      never has to understand the hierarchy. Two rules in
      `noteExplorerSource` are load-bearing and easy to break: a note is a
      folder when it has **child notes**, not when it has folder children
      (deriving it from the nested nodes collapses the whole tree, since
      leaves are never folders); and a child whose parent the visibility
      filter removed becomes a root instead of disappearing with it. Both
      are covered by `noteExplorerSource.test.ts`, along with the cycle
      guard that keeps a self-parented row from hanging the window. The
      notes branch is hidden when `Campaign.disabledWindows` contains
      `notes`, so disabling the feature doesn't leave a back door here.

      Its toolbar search box is also **the campaign's search surface**
      (KAN-281): it runs `searchCampaign` server-side across all five
      content types, not a client-side filter over the two lists the tree
      holds. Searching swaps the browse tree for the result set's own shape
      — one `Results` root with a child per type that matched, each carrying
      its count (`searchExplorerSource.ts`, the third source module the
      contract above anticipated), so selecting a type narrows the pane the
      way filter chips would, in the vocabulary this window already speaks.
      Results pin the pane to list view and hide the view control
      (`forceListView`): the excerpt under each row is most of the value and
      an icon tile has nowhere to put one. Rows open through
      `useOpenSearchHit`, shared with the palette so a result cannot lead
      somewhere different depending on which surface found it. The query
      itself lives in `SearchQueryContext` so the palette's "See all
      results" row can hand it over.

      It stays `toggleable`, and search does not change that: an Owner
      turning Explorer off turns off a window, not the ability to search —
      the ⌘K palette is mounted unconditionally and searches the same way.

    - `counters` (`CountersWindow`) — the campaign's generic clocks/step
      trackers: per counter a clickable segmented track (clicking segment
      _i_ sets progress there; clicking the currently-last-filled one
      un-ticks it, so one control both fills and empties), +/− buttons, the
      current and next step's consequence text, and a dot marker on every
      step that carries one. `visibleToRoles` is
      Owner/Storyteller/Co-Storyteller — the same tier the API enforces on
      reads, so this is not a case like Maps/Dice Rolls where the window is
      shown to everyone and write actions are gated inside it. The pure
      rules (`clampStepCount`, `progressForSegmentClick`) live in
      `src/lib/counters.ts` rather than the components, both for
      react-refresh and so they're testable without mounting. Editing goes
      through `CounterFormWindow` (`useAddEditWindow`), whose step-count
      field tracks its raw text separately from the committed count —
      clamping on every keystroke makes the field unusable, since clearing
      it reads as 0, snaps to 1, and turns a typed "12" into "112".
    - `timers` (`TimersWindow`) — the campaign's real-time clocks: a
      stopwatch, a countdown, or a round clock, each with a live readout
      (tabular figures, since digits that shuffle sideways four times a
      second are the most noticeable flaw in a seconds display), a progress
      bar on the shared `--gauge-ok → --gauge-spent` ramp (ui's `Meter`), and
      start/pause/reset/next-round controls. Unlike Counters this is visible
      to **every** role — a clock nobody at the table can read is not a
      clock — with the write controls gated on `isWriter` inside, the
      Maps/Dice-Rolls split. The API filters which timers a Player or
      Observer sees (`visibleToPlayers`), so a Storyteller can keep a
      countdown to something the table shouldn't know about. Pure rules live
      in `src/lib/campaignTimers.ts` and `src/lib/duration.ts`; the data
      comes from `useCampaignTimers`, shared with the taskbar pill (see
      "Real-time" below). Editing goes through `TimerFormWindow`
      (`useAddEditWindow`), which accepts a duration as bare seconds or a
      `1:30`-style clock and offers `ROUND` mode only when the campaign
      hasn't already got a round clock.
    - `notes` — **no window of its own.** The standalone Notes app was
      retired once Explorer's notes branch had outgrown it (that branch shows
      the real `parentNoteId` hierarchy, which the flat list never did, and
      its toolbar search reaches note bodies server-side). Browsing and
      creating live in `ExplorerWindow`; reading, editing and now **deleting**
      live in `NoteViewWindow`, whose delete sits in the titlebar
      (`useWindowTitleBarAction`) beside where `EntityWindow` and
      `EventWindow` keep theirs, behind a confirm dialog that says the delete
      cascades to sub-notes. `notes` survives as an owner-facing _feature_
      toggle — `CAMPAIGN_FEATURE_TOGGLES` in `src/lib/windowCatalog.ts` is
      what Manage Campaign and the two create dialogs render and rebuild
      `disabledWindows` from, and it carries ids the catalog no longer has;
      deriving that list from the catalog alone would silently re-enable
      notes for every campaign that had them off. Every role reaches notes
      since KAN-63/89/90: the API filters what each can read (`SHARED` to
      everyone, `PRIVATE` to the author, `TARGETED` handouts to their named
      recipients) rather than a window hiding itself. Players can author
      their own notes (`requireCampaignMember`, not writer-gated, KAN-90).
      `[[Label]]` / `[[Label|entity:<id>]]` /
      `[[Label|note:<id>]]` wiki-link syntax renders as clickable links:
      `src/lib/noteLinks.ts`'s `toMarkdownWithWikiLinks` rewrites `[[...]]`
      into ordinary markdown links pointing at `#sf-link:entity:<id>` /
      `#sf-link:note:<id>` / `#sf-link:unresolved` fragment hrefs (chosen
      over a custom URL scheme since markdown sanitizers strip unknown
      schemes), using the same resolution order as the server-side
      `NoteLinkResolver` (explicit `|kind:<id>` wins, then a same-named
      entity, then a matching note title); an unresolved link still renders,
      dimmed, rather than disappearing. `NoteContent.tsx` is the one
      renderer shared by `NoteViewWindow` and `NoteFormWindow`'s own preview
      pane, so what a note's author sees while editing matches what every
      reader sees.
    - `relationships` (`RelationshipGraphWindow`) — a `@xyflow/react`
      node-link diagram of `entities(campaignId)`/`relationships(campaignId)`,
      colored by `type` via `src/lib/categoryColor.ts`'s fixed 8-hue
      categorical palette (first-seen order, since `Entity.type`/
      `Relationship.type` are open free strings, not enums). No
      `visibleToRoles` restriction — every campaign role sees the graph
      (subject to the KAN-134 per-relationship visibility rules below).
      Writers (checked client-side the same way `MapsWindow` derives
      `isWriter`) get an "Add Relationship" button and can click an edge to
      edit or delete it via `RelationshipFormWindow` (`useAddEditWindow`,
      same shape as `MarkerFormWindow`/`TerritoryFormWindow`), which also
      edits the relationship's `visibility`/`recipientIds`/
      `concealedEndpoint` (mirrors how `NoteFormWindow` edits note
      visibility — only changed fields are sent on update). Source/target
      entity pickers are unrestricted by category (unlike Marker/Territory,
      KAN-121/122 — a Relationship connects any two entities) and, since
      the endpoints became editable (below), render both pickers plus a
      swap button in edit mode too. The type field suggests
      category-pair-appropriate values via a `<datalist>`
      (`src/lib/relationshipTypeSuggestions.ts`, now also merging in types
      already used in the campaign and plugin-declared types, deduped case-
      and separator-insensitively) but stays a free string end to end — a
      hint, not a constraint, so a plugin (e.g. Lanternfall's
      KEEPS_LAMP_FOR) can still define its own values with no core change; on submit
      `canonicalizeRelationshipType` folds a typed value onto the
      campaign's own existing spelling only, never a plugin's.
      A writer-only "Connect" toolbar toggle (`src/lib/graphConnect.ts`)
      turns `EntityGraphNode`'s routing handles into grabbable connection
      points — dragging one portrait onto another opens the create form
      with both endpoints pre-filled, leaving only Type to enter; off by
      default since reading/panning is the dominant interaction.
      A toolbar over the graph offers 4 layout kinds
      (`src/lib/graphLayout.ts`'s `layoutGraph` — `force`, the default, a
      synchronous Fruchterman-Reingold force-directed layout with seeded
      jitter for determinism across re-renders; `type`; the original
      deterministic `circle`; and `grid`) and a group mode
      (`src/lib/graphGroups.ts`'s `deriveGroups` — `none`/`type`/`category`/
      `tag`, or `faction`, which clusters `CHARACTER` entities under an
      `ORGANIZATION` entity via a checkbox-filtered set of
      "affiliation" relationship types, since `Relationship.type` is free
      text). Groups render as a convex-hull backdrop per cluster
      (`src/lib/graphHull.ts` + `GraphClusterLayer`, rendered inside React
      Flow's `ViewportPortal` so it pans/zooms with the graph). The graph is
      laid out once from the _whole_ entity/relationship set — not just
      what's currently visible — and filtering (a category checkbox, a
      hidden cluster, the edge-visibility switches) only ever changes which
      already-laid-out nodes render (KAN-224); toggling a filter used to
      re-run the 400-iteration layout and reset every node's position,
      discarding wherever a Storyteller had dragged things. The Entity
      Types panel's per-category count (KAN-226) reflects only what the
      graph can actually draw — `hiddenFromGraph` defaults `true` for every
      non-`CHARACTER` category, so counting every entity regardless used to
      tick e.g. "LOCATION 12" with nothing on screen; it now reads "0 of 12"
      /"M of N"/the plain count depending on the split, with a `title`
      pointing at each entity's own Settings tab (deliberately read-only —
      no new way to reveal a hidden entity from the graph itself).
      `RelationshipVisibility`/endpoint-concealment (KAN-134) —
      `Relationship` carries `visibility` (`PUBLIC`/`STORYTELLER`/
      `TARGETED`, mirroring `Note`) and an independent `concealedEndpoint`
      (`SOURCE`/`TARGET`/`null`) that redacts one side's entity id from
      non-Storyteller viewers while keeping the edge itself visible — seeing
      an edge normally requires seeing both entities it connects, but a
      concealed side is exempted from that check, so a relationship can
      point at a still-secret `STORYTELLER`-only NPC and stay visible with
      that one side blanked out. The redaction happens in the
      `sourceEntityId`/`targetEntityId` GraphQL field resolvers
      (`apps/api/src/modules/relationships/graphql/resolvers/Relationship.ts`)
      — the domain object always carries both real ids; `RelationshipRecipient`
      (mirrors `NoteRecipient`) backs `TARGETED`. Nested `sourceEntity`/
      `targetEntity` field resolvers (KAN-223) go through the same
      concealment check and ride the KAN-222 `RequestCache`, so a consumer
      needing a counterpart's name (`RelationshipsTab`) no longer has to
      fetch the campaign's whole entity roster to map two ids to two names.
      See `packages/domain/src/permission/RelationshipAccess.ts` above for
      the rule implementation.
      Endpoints are editable post-creation (`UpdateRelationshipInput`'s
      optional `sourceEntityId`/`targetEntityId`, reversing KAN-41's
      create-only rule — repointing by delete + recreate used to discard
      the description/visibility/recipients/concealment authored alongside
      the two ids being corrected): `Relationship.repoint()` moves both
      ends in one call so the self-relationship guard sees the pair the
      caller intends, and `RelationshipService.updateRelationship`
      duplicate-checks the resolved `(source, target, type)` triple via
      `existsByEdge`'s `excludeId`. An entity's Relationships tab is
      direction-aware (`src/lib/relationshipDirection.ts`): an edge's
      outgoing row keeps the authored type, its incoming row shows the
      normalized inverse (a core table merged with plugin-declared
      `RelationshipTypeDefinition.inverseOf`, which had existed in
      `plugin-sdk` since the beginning with no reader until this landed) or,
      when no inverse is known, the authored value plus an "inbound"
      marker rather than a guessed rewording.
    - `maps` (`MapsWindow`) — `MapCanvas` (`react-leaflet`) rendering a
      campaign's Markers/Territories and, optionally, a custom uploaded map
      image (`CRS.Simple`) instead of the geographic tile layer. Writers get
      draw-mode toolbars to place markers/draw territory polygons directly
      on the map and link them to a `LOCATION`- (Markers, KAN-121) or
      `LOCATION`/`ORGANIZATION`-category (Territories, KAN-122) entity via
      `EntitySelectField`'s `categories` filter; a marker/territory's pin
      or outline color is the linked entity's own `color` when set, falling
      back to a hash-of-`type` color otherwise (`MapCanvas`'s
      `resolveFeatureColor`). Maps, markers and territories each have a
      visibility (see `map/` in packages/domain): the map, marker and
      territory forms carry a picker (`MapVisibilityField`, defaults in
      `lib/mapVisibility.ts` — a new feature starts Storyteller only when
      linked to a non-`PUBLIC` entity, and `PUBLIC` otherwise even on a hidden
      map, so revealing the map reveals what was drawn on it; revealing a map
      warns about features still set to Storyteller only), writers see a
      hidden map's tab badged "Storyteller only" and hidden pins/territories
      drawn faded and dashed, and the API never sends a hidden one to a
      Player or Observer at all — nor a hidden map's image file on
      `/uploads`, since players may hold that URL from before it was hidden. Also hosts the Storyteller-only live-viewport
      force-sync control — see the real-time section below; it is disabled,
      and refused server-side, for a Storyteller-only map. A single
      `IconButton` in the actions bar (shown only when the campaign has no
      custom map image, since that mode's coordinates are pixel-space and
      not portable) opens `MapExportImportModal` (KAN-136): exports the
      campaign's markers/territories as a JSON file
      (`{format: "campaignos.geo-map-export", version: 1, ...}`,
      never the map image), and imports one additively — bad rows are
      dropped individually rather than rejecting the whole file, and the
      rows replay through the existing `createMarker`/`createTerritory`
      mutations sequentially (no new GraphQL surface for this feature). A row
      carries its `entityId`; the import restores the link when that entity is
      in the campaign and of a category the row may link to, and otherwise
      creates the row unlinked and counts it in the summary.
      Map-image upload/replace/remove and the viewport-sync target picker +
      trigger now live inside a single "More map actions" `OverflowMenu`
      (opens upward, since the actions bar sits at the bottom of the
      window's scrolling body) rather than as loose buttons crowding the
      bar; while drawing a territory, clicking a non-first placed vertex
      removes just that point and a live status hint shows the running
      point count plus the key legend. `Query.markers`/`Query.territories`
      validate that the given `mapId` actually belongs to the given
      `campaignId` (`MarkerService`/`TerritoryService`'s
      `requireMapReadableInCampaign`) before reading — previously the two
      arguments were authorized independently, so any campaign member could
      read another campaign's markers/territories by pairing their own
      `campaignId` with a foreign map's id. Territory label placement
      (`mapLabels.ts`'s `fitTerritoryLabel`, an anchor/angle search over
      several thousand point-in-polygon tests per territory) is cached by
      `fitTerritoryLabelCached` on `(territoryId, zoom, geometryVersion)`
      and culled against `MapCanvas`'s tracked viewport bounds, so a
      territory outside the visible area — or one already fitted at the
      current zoom — costs nothing to redraw. `MapFocusContext`
      (`src/lib/MapFocusContext.tsx`, owned by `CampaignDesktopPage` and
      shared with an entity's Map Appearances tab as a same-browser sibling
      channel — not the cross-user real-time transport below) backs "show
      me on the map": clicking an appearance switches `MapsWindow` to that
      feature's map, centres the camera on it, and pulses the pin or
      territory outline, rather than only raising the window as before.
    - `theme` (`ThemeSettingsWindow`) — Owner-only (`MANAGE_CAMPAIGN_SETTINGS`,
      via `visibleToRoles`), not `toggleable` (see above). Sets the
      campaign's default `CampaignTheme` (KAN-142): a curated `presetKey`
      and an optional background image, both applying to every member who
      hasn't chosen a personal override via the Taskbar's preset picker. See
      "Theme support" below for the full domain/GraphQL shape.
- `src/index.css` only holds `apps/web`-shell layout/typography rules;
  design tokens (colors, fonts, shadows) live in
  `@campaignos/ui/tokens.css`, imported once in `main.tsx`.
- **Command palette** (KAN-99/100, KAN-281) — `AppCommandPalette.tsx` wraps
  `@campaignos/ui`'s presentational `CommandPalette` with the actual data.
  Two modes, and the split is the point. With the box **empty** it is a
  browser: recents, the quick actions (new entity, new note), and the
  campaign's entities, notes and sessions fuzzy-scored client-side
  (`src/lib/commandScore.ts`) against the same
  `EntitiesDocument`/`NotesDocument`/`SessionsDocument` queries the rest of
  the app already runs. **Typed into**, those three sections are replaced by
  `searchCampaign` (debounced 250ms, five hits per type), which reaches note
  bodies, timeline events and chat that no client-side filter over a fetched
  list could — and reaches them under the server's visibility rules rather
  than over whatever the client happened to have fetched. The command
  sections stay above the results, and the "See all results" row (which hands
  the query to Explorer's toolbar search through `SearchQueryContext`) sits above
  them too: five types at five rows each overflows the palette, so an escape
  hatch below all of it is one nobody scrolls to. Opens on ⌘K/Ctrl+K
  globally. Recently-opened entities (`useRecentEntities.ts`,
  `localStorage`-backed, most-recent-first, capped at 10, hydrated from the
  server workspace-state sync above) surface as their own section so a
  session's frequently-referenced NPCs stay one keystroke away. Rows that
  would open a window the campaign has switched off (`disabledWindows`, passed
  in by `CampaignDesktopPage`) are left out — the Notes/Sessions sections,
  "New Note", "See all results" when Explorer is off, and any search-result
  type whose window is off (`lib/searchResults.ts`'s `nonEmptyGroups`, which
  Explorer's search applies too). The desktop never draws a disabled window,
  so such a row used to mark one open invisibly and leave it "in front".
- **Entity detail window** (`EntityWindow.tsx`, KAN-96/97) — opened via
  `useOpenEntityWindow` (shared by `StartMenu`, `RelationshipGraphWindow`'s
  node click, `AppCommandPalette`, and `ForceOpenEntityListener`) as a
  dynamic `entity:<id>` window. `@campaignos/ui` `Tabs`: Overview
  (name/type/description/visibility — name and description are each
  inline-editable via a `Pencil` `IconButton` that swaps the value for an
  `Input`/`Textarea` with Save/Cancel, `updateEntity`-backed, staying in
  edit mode with the draft intact on a failed save; a portrait upload
  control — click the portrait to open it full-size in its own
  `image:entity-<id>` window via `useOpenImageWindow`, not persisted
  in the saved layout; a picked file goes through the crop editor first,
  see "Image uploads" below — and, for `LOCATION`/`ORGANIZATION` entities, the
  map-color override control, see the Entity notes above), a writer-only
  Settings tab (omitted entirely for `CHARACTER` entities — currently just
  the `hiddenFromGraph` toggle, see the Entity notes above), a Character
  Sheet tab (shown only when a registered plugin `EntityExtension` matches
  the entity's `type` — see packages/lantern-plugin above; renders that
  plugin's `CHARACTER_SHEET` UI slot), Relationships (this entity's
  `Relationship` rows, clicking a counterpart opens _its_ entity window),
  and Notes (`entityWindow/NotesTab.tsx` — the notes linked to this entity,
  plus a create action that seeds the body with a wiki-link back to it). `type`/
  `category` still have no edit path post-creation — `EntityFormWindow` is
  create-only for those two fields; portrait, map-color, hidden-from-graph,
  and now name/description are all editable via dedicated single-purpose
  mutations rather than one general update form. The Storyteller-only
  force-open trigger (below) lives in the window's titlebar (`Window`'s
  `titleBarActions` slot, registered via `useWindowTitleBarAction`) rather
  than a tab, so switching tabs doesn't hide it.

Target responsibilities not yet realized: UI extension rendering
(plugin-contributed UI), and a general entity edit form (name/type/
description — currently create-only, see above).

No business logic.

---

### Image uploads

Six surfaces upload an image, all over the same GraphQL multipart `Upload!`
path into `LocalImageStore`: the account avatar (`AccountPage`), the entity
portrait (`entityWindow/OverviewTab`), the map image (`MapsWindow`), the
campaign desktop background (`ThemeSettingsWindow`), note attachments
(`NoteViewWindow`) and the event illustration (`EventWindow`, 16:9 by
default rather than the portrait's 1:1).

**Anything that gains an image column must also be added to
`PrismaUploadOwnerLookup`
(`apps/api/src/modules/sharedImages/infrastructure/`), in the same change and
with a test.** That class walks entity → note → event → map → campaign → user
to turn a file's owning directory into a campaign to check membership against;
a type missing from it resolves to nothing and every one of its images 403s.

Membership is only the floor. When the owning record has a visibility of its
own, the lookup returns it as a `gate` and `uploadsStaticHandler`'s
`mayReadOwner` applies the same domain predicate the record's GraphQL read
uses: an entity portrait follows `canViewEntity` (so a PC's owner still sees
it), a note attachment follows `canViewNoteRecord` (a TARGETED handout's
attachments reach its recipients only), and a map image follows
`canViewMapVisibility` — including the pre-KAN-52 map images still stored under
the campaign's own directory, found by matching the requested path against
`Map.imageUrl` — and an event illustration follows `canViewEventVisibility`.
That matters because a record is often hidden _after_ players have loaded its
file, and the file's path does not change when it is: events start PUBLIC, so
every Player who opened the timeline holds the path. Soft-deleted entities and notes and deleted
accounts own nothing, so their files are refused. The owner check runs before
the filesystem is consulted, so a refused request gets the same 403 whether
or not the file exists.

Every path that removes or replaces an image deletes the old file, best
effort and only after the row has moved off it — entity portraits (also on
delete), event images, map images, avatars (also on account deletion), the
campaign background, note attachments (also on note delete) and audio tracks —
and every one of those deletes is pinned to the record's own directory
(`isUploadOwnedBy` / `isOwnedPortraitUrl`), so a column that ever named another
record's path can never become a delete of that record's file. Best effort
means a failed unlink is logged, never thrown: the row already points
elsewhere, and a throw inside `saveAndCommit`'s commit callback would make the
store delete the _new_ file instead.

`LocalImageStore.save` strips metadata before the bytes reach disk
(`stripImageMetadata.ts`), without re-encoding: a JPEG loses its EXIF, XMP and
IPTC segments, a PNG its `eXIf`/`tEXt`/`iTXt`/`zTXt` chunks, a WebP its `EXIF`
and `XMP ` chunks (and their VP8X flags). Every member who can load a file gets
its exact bytes, and a phone photo's EXIF carries where it was taken. The one
tag kept is a JPEG's EXIF orientation, in a minimal block of its own, because
browsers honour it when drawing — which is also why `uploadMapImage` swaps
width and height for orientations 5–8 before they become the map's coordinate
space. The stripped bytes are re-sniffed, and a file whose structure can't be
walked is stored as it came.
It lives in a module rather than beside `uploadsStaticHandler.ts` (where it
used to) because two callers now ask it the same question — that route
authorizing a request, and `SharedImageService` refusing to mint a share grant
over a file the sharing campaign does not own, or whose record the sharer
cannot read themselves (both apply `sharedImages/application/uploadGate.ts`'s
`mayReadUploadGate`) — and a second copy of the list
would be a second, drifting access-control check. It has already happened twice (map images and
avatars), and it fails closed, so it reads as a broken image rather than as
an access-control bug.

`src/lib/imageUploads.ts` is the single source of truth for the client half
— `MAX_IMAGE_UPLOAD_BYTES`, `ACCEPTED_IMAGE_TYPES`, `OVERSIZE_IMAGE_MESSAGE`,
each mirroring `LocalImageStore`. All five used to re-declare these, in two
different accept-string orders and four spellings of the same message, and
`AccountPage` had no size check at all.

Three of the five — avatar, entity portrait, desktop background — put
`@campaignos/ui`'s `ImageCropper` between "file picked" and "file uploaded",
wired by `src/hooks/useImageCropUpload.ts`. The hook owns the pending file,
the size check and the editor's lifecycle; the call site keeps owning its
own mutation, so its existing fetching/error handling is untouched. The
default aspect at each call site is the shape that actually renders (avatar
1:1 — `UserAvatar` is always square; portrait 1:1 — the entity window draws
it in a 160×160 `object-fit: cover` box; background 16:9), with a free
option in the picker.

The map image and note attachments are deliberately _not_ cropped: a map's
pixel dimensions are its Leaflet coordinate space, and an attachment is a
document rather than a framed image. They still take the shared constants.

---

### Viewing an image

`ImageWindow` is the one full-size viewer — an entity portrait, a timeline
event's illustration and a Storyteller's pushed image all open through it
(`useOpenImageWindow`), which is also why the "Show to players" trigger only
had to be wired once.

It shows the picture contain-fitted and hands the zoom to
`src/hooks/useImageZoom.ts`, which takes the viewport and image refs from the
caller and returns the transform plus the handlers to spread on the viewport.
Scale runs from 1 (fit — there is nothing below it, since a contain-fitted
picture already fills what its aspect allows) to 8, driven by wheel/trackpad
pinch, a two-finger pinch, a drag to pan, a double-click toggle, `+`/`-`/`0`
and the arrow keys, and the button chip the window floats over the picture.
Two things about the implementation are load-bearing rather than incidental:

- **The wheel listener is native, registered in an effect with
  `passive: false`.** React attaches wheel listeners passively at the root,
  so `preventDefault` from an `onWheel` prop is ignored (and warns) — and
  without it a trackpad pinch zooms the whole browser page instead of the
  picture.
- **Pan/pinch are tracked through `window` pointer listeners**, not pointer
  capture — same shape as `useTopSheetDrag`, so a gesture that ends outside
  the window (or is cancelled) still unwinds.

Offsets are clamped against the image's `offsetWidth`/`offsetHeight` — the
_layout_ size a transform doesn't change, so those stay the 1x dimensions at
any zoom — which is what keeps a magnified picture from being dragged off
into the void. Nothing here is persisted: a fresh window opens at fit, which
is also why the hook has no reset input (a different picture is a different
window).

---

### Theme support (KAN-142)

`CampaignTheme` (`packages/domain/src/theme/`) is one row per campaign
(`@@unique([campaignId])` in `schema.prisma`, "replace in place" like
`MapImage` — no history of past themes) holding a curated `presetKey`
(`packages/domain/src/theme/ThemePresetKeys.ts`'s `THEME_PRESET_KEYS`:
`default`/`midnight`/`forest`/`crimson` — a plain string list rather than a
Prisma enum, so a plugin-registered preset needs no migration) plus an
optional background image (reuses the entity-image upload path: same 5MB/
JPEG-PNG-GIF-WEBP validation, `LocalImageStore`; picked through the same
crop editor, see "Image uploads" below). `apps/api/src/modules/theme/`
follows the usual application/graphql/infrastructure split; all three
mutations (`setCampaignThemePreset`, `uploadCampaignBackgroundImage`,
`deleteCampaignBackgroundImage`) and the `campaignTheme(campaignId)` query
are gated by `MANAGE_CAMPAIGN_SETTINGS` (Owner only) — this sets the
campaign-wide _default_, edited from the `theme` catalog window (see above).

Any member can instead layer a personal override on top, picked from the
Taskbar's `Palette`-icon `OverflowMenu` (a `presetKey` only — no per-member
background image). `useCampaignTheme` (`apps/web/src/hooks/`) resolves
override-over-campaign-default, writes `[data-preset]` on `<html>` (parallel
to the existing light/dark `[data-theme]` attribute — `tokens.css` has a
preset block per key) and a `--desktop-bg-image` CSS var the desktop page's
background reads. The override rides along as a `theme` field inside the
same per-user `WorkspaceState` blob that already carries layout/recentIds
(KAN-103/104) — debounce-synced to the server the same way, no new
persistence mechanism.

**Plugin themes** (see the plugin-sdk/plugin-runtime/packages/ui theming
notes above, and the Lanternfall themes in packages/lantern-plugin) are not a
parallel mechanism — a plugin theme key is just another `presetKey` value.
`ThemeSettingsWindow`/the Taskbar's preset picker both source their option
list from `apps/web/src/lib/themeAssets.ts`'s `ALL_THEME_PRESETS`
(`[...THEME_PRESETS, ...listAllThemes(createDefaultRegistry())]`) instead
of `packages/ui`'s `THEME_PRESETS` alone, and `presetKey` validation moved
from a closed list to the structural check described under `theme/` in
packages/domain above, specifically so a non-built-in key doesn't get
rejected. The only behavioral difference: `useCampaignTheme`'s
`[data-preset]`-writing effect additionally calls
`themeAssets.ts`'s `applyPluginTheme(effectivePresetKey)` — a no-op for
any built-in preset key, but for a plugin key it injects the theme's
stylesheet as a `<style data-plugin-theme>` tag, loads any `@font-face`
sources, and registers each `ChromeIcon` override — and tears it all down
(`teardownPluginTheme()`) on cleanup or when the key changes back to a
built-in preset.

---

### Real-time: GraphQL subscriptions over one WebSocket (KAN-127–133)

`apps/api/src/graphql/`'s `pubsub.ts` + `subscriptionAuth.ts` +
`subscriptionLimit.ts` + `websocket.ts` are the transport foundation: a
pub/sub keyed by `(channel, campaignId)`, exposed to GraphQL as
`Subscription` fields and carried to the browser over a single multiplexed
WebSocket (`graphql-ws` on `ws`, mounted on the same port and the same
`/graphql` path queries POST to). Feature channels publish on their own event,
never on an interval. (The `modules/campaignBroadcast/` module and its
proof-of-concept `campaignBroadcast(campaignId)` heartbeat channel from KAN-127
are gone.)

**It was SSE, and that is worth knowing when reading older comments.** Every
subscription used to be its own long-lived POST answered as an event stream,
which is simpler and has a hard ceiling: a browser allows six connections per
origin on HTTP/1.1, and a campaign desktop opens ten subscriptions. Past six,
every _other_ request — the query behind a window someone just opened, the
re-read a `campaignDataChanged` ping asks for — queues behind streams that never
end. HTTP/2 multiplexes and hides it, so the fault was invisible in a deployment
behind a TLS terminator and total in local dev. One socket carries every channel
now, so the cost is one connection regardless of protocol version. The GraphQL
half did not change: same schema, same resolvers, same per-subscriber `resolve`
checks, same slot cap, executed through yoga's own envelop instance so the
WebSocket path cannot drift into a different security posture from the endpoint
beside it.

**The pub/sub has no replay**, on either driver, and that shapes the client.
Anything published while a listener is away is gone, so a client that reconnects
must assume it missed something and re-read. `apps/web/src/lib/connectionStatus.ts`
is the one place that knows the socket dropped — it counts reconnections, and
`LiveUpdatesContext` folds that count into the change stream every window
already watches, as a jump the bounded log cannot account for. The row-carrying
feeds (dice, timers, soundscape, combat) call their own `network-only` refetch
through `useReconnectRefetch`; chat additionally keeps its cursor-based
`campaignChatMessagesSince`/`campaignChatRevisionsSince` catch-up, because a
missed message is a lost sentence rather than a stale number. Combat's
`useCombatStateJson` tracks whether its query or its last event is newer, so
that catch-up read actually replaces the pre-drop event on screen.

A change to the viewer's _own_ membership (promoted, demoted) is treated the
same way: `LiveUpdatesValue.viewerId` makes `useLiveRefresh` re-read every
window on a MEMBER change naming the viewer, because it moves what every read
may return — a demoted Storyteller's open windows otherwise kept showing hidden
entities, notes and events. Chat reloads from the top on it and combat
re-reads its redacted blob.

The same holds one level down, and the same catch-up covers it. Under the
Postgres driver the _server_ can be the one that missed events — its `LISTEN`
connection drops and reconnects while every browser's socket stays up, so no
client would ever learn it is behind. `PubSub.onResync` fires when the listener
comes back after such a gap (never on a first connect, never for the memory
driver), and `websocket.ts`'s `closeSocketsForResync` answers it by closing
every socket with 1012 "Service Restart" — a code graphql-ws treats as
non-fatal and retries, so each client reconnects and runs exactly the catch-up
above. One signal for "you may have missed something", whichever side lost it.

**Revocation is immediate, not lazy.** Every channel's `resolve` still
re-checks its subscriber per event, but that alone only noticed a revoked
session or a removed member when a stream next had something to deliver — never,
on a quiet table. `graphql/liveOperations.ts` is the eager half: the transport
registers each live operation in a `LiveOperationRegistry` indexed by user and
by campaign (from each root field's `campaignId` argument — every Subscription
field takes one, and a test pins it), and the mutations that end access publish
an `accessRevoked` event on the pub/sub, so it reaches every instance:
`publishSessionsRevoked` (logout, password change/reset, email change, account
deletion, ban, API-token revocation, and the token an OAuth code replay
revokes — wired through `OAuthService`'s `onTokensRevoked` port) re-checks that user's sockets and closes the
dead ones with 4403; `publishMembershipEnded` (remove/leave) and
`publishCampaignArchived` end that campaign's operations with a final
`CAMPAIGN_ACCESS_ENDED` result (`reason` `REMOVED`/`LEFT`/`ARCHIVED`), which the
web client turns into a redirect to the dashboard with a notice
(`lib/campaignAccess.ts`, `CampaignAccessEndedListener`). The receiver always
re-checks the database before acting, so a stale or duplicate event costs a query,
never a wrongly closed socket. A new mutation that ends someone's access must call
one of the three publishers.

**No fatal close codes for transient failures.** graphql-ws's client gives up for
good on 4500/4400/4401/4406/4409/4429 and most 1xxx codes before consulting
`shouldRetry`. Server side, `websocket.ts` catches what used to escape into
graphql-ws's 4500 (a throwing `onSubscribe`, `execute` or `subscribe`, a
subscription source that throws) and closes with 1013 "Try Again Later" instead;
a query that does not parse fails that operation alone. Client side,
`lib/wsRetry.ts` re-codes fatal closes so every close reaches
`connectionStatusStore.shouldRetry`, which retries transient ones forever with
capped backoff and gives up on protocol-level ones (4406, 4400, 1002, ...) after
three tries. After six consecutive failures, or on giving up, the tray shows
"Live updates stopped" with a Reload instead of an endless "Reconnecting…"; a
4403 close triggers a `me` check that sends a signed-out reader to sign in.

**Two pub/sub drivers**, selected by `PUBSUB_DRIVER` and named nowhere outside
`graphql/pubsub.ts`: `memory` (an in-process bus, correct for exactly one API
instance) and `postgres` (`LISTEN`/`NOTIFY` on the database the stack already
runs, which is what makes a second instance possible). Persisted payloads
travel as ids and are re-loaded by the receiver, which keeps every envelope
under `NOTIFY`'s 8000-byte limit; a push whose recipient list alone outgrows it
is split across envelopes by `targetUserIds`. Both drivers give each
subscriber a bounded queue (`pubsub/boundedStream.ts`): publish never throws,
and a subscriber more than 1000 events behind has its stream ended, which
closes that socket with a retryable 1013 so the client reconnects and re-reads.
The memory driver used to be graphql-yoga's `createPubSub`, whose repeater
throws on overflow from inside EventTarget dispatch and took the whole process
down — don't go back to it.

Two shapes of subscriber filtering are in use, and which one a channel wants
depends on who decides the audience. When the _publisher_ picks the
recipients, the resolved `targetUserIds` ride on the payload and the
`subscribe` generator filters against them (`forceSyncViewport`,
`entityWindowForceOpened`, `forceSyncViewport`). When it depends on the
_receiver's_ own role or access, there is no list to carry and `resolve`
recomputes it per event per subscriber (`campaignDiceRolled`'s session
visibility, `campaignTimerChanged`'s `visibleToPlayers`). Either way
`resolve` also re-derives membership through `currentCampaignMembership`,
since a subscription's context is a connect-time snapshot.

A `resolve` that withholds an event returns `null`, and **the transport drops
that frame** (`websocket.ts`'s `dropWithheldEvents`: no errors and every root
field null means "not for you"). graphql-js cannot skip an event from inside
`resolve`, so before this every withheld whisper, Storyteller aside, hidden
timer and PRIVATE-session roll still reached the socket as `{ field: null }` —
nothing readable, but a frame whose timing told a Storyteller when two players
whispered and told a Player how often the Storyteller spoke privately, which is
the oracle chat's refill loop exists to deny. No client depends on the nulls
(every apps/web feed already ignored them), so never make a subscription field
non-null and never return a sentinel object to mean "skip" — return `null`.

Three Storyteller-only push features are built on top, all gated by the
`BROADCAST_TO_PLAYERS` permission (KAN-128, `packages/domain/src/permission`,
`requireCampaignBroadcaster` — see apps/api above) and all using the same
"all players, or an explicit `userIds` list" target shape
(`{allPlayers: Boolean!, userIds: [ID!]!}`) and the same
`BroadcastTargetPicker` frontend control:

- **Force-sync viewport** (KAN-129/130/131) — a Storyteller's `MapsWindow`
  reports its live camera (`MapCanvas`'s `onViewportChange`) and can push it
  to targeted players via `forceSyncViewport`; each target's `MapCanvas`
  applies it imperatively (`viewport` prop, one-shot "jump to this view",
  not a continuous lock — the player's own panning afterward is left
  alone) on receiving `onForceSyncViewport`.
- **Force-open entity window** (KAN-132/133) — a Storyteller can push
  `forceOpenEntityWindow` (from `EntityWindow`'s titlebar, via
  `ForceOpenEntityAction`, rendered inside an `OverflowMenu` now rather than
  its own expand/collapse panel) to open a
  specific entity's window on targeted players' screens, bypassing the
  normal `Visibility: PUBLIC` read filter by design (a deliberate,
  documented exception — the Storyteller is explicitly choosing to show
  this). `ForceOpenEntityListener`, mounted once per campaign alongside
  `AppCommandPalette`, receives it on every client and opens the window via
  the same `useOpenEntityWindow` every other entity-opening call site uses,
  passing `revealed`: the window's own re-read is refused for a player (the
  API answers a hidden entity with NOT_FOUND, like a deleted one), and a
  revealed window keeps the pushed snapshot instead of turning into "no
  longer available" — and replaces, rather than merely raises, a window for
  the same entity that could not read it.
- **Force-open event window** — the timeline twin of the above
  (`forceOpenEventWindow`, from `EventWindow`'s titlebar via
  `ForceOpenEventAction`; `ForceOpenEventListener` mounts alongside its
  entity counterpart and opens the window via `useOpenEventWindow`). Read the
  two together, because they take **opposite** approaches to visibility and
  that is the single most important fact about either: the entity push
  bypasses the filter, the event push _publishes first_. `EntityWindow`
  renders from a prop, so the payload itself can carry a hidden entity;
  `EventWindow` takes only an `eventId` and re-fetches through `Query.event`,
  which correctly rejects a Player on a STORYTELLER event — so a bypass there
  would push a window reading "you can no longer view this event". Instead
  the mutation persists a STORYTELLER event as PUBLIC (a real `updateEvent`,
  awaited, so the row is committed before the publish) and only then
  broadcasts; the subscription resolver still runs `canViewEventVisibility`
  as an assertion that the ordering held. Consequences worth knowing: pushing
  a Storyteller-only event permanently widens its audience to the whole
  campaign, not just the chosen targets (the UI warns before sending), and it
  is guarded by `requirePlayableCampaign` — in a scenario
  workspace the entity version is a harmless no-op, but this one would reveal
  a prep event to an audience of nobody. (`forceSyncMedia` and
  `forceSyncViewport` carry the same guard. `mutatePluginState` deliberately
  does not: a Storyteller may rehearse a fight in a scenario workspace, and
  combat state reaches no player there.) Because the reveal is permanent and campaign-wide, the
  mutation also sends a `campaignDataChanged` EVENT/UPDATED ping — but only
  when it actually flipped the visibility (`changeBroadcast.ts`'s `onlyIf`) —
  so every member's open `TimelineWindow` re-reads, not just the targets'.
- **Show an image to players** (`modules/sharedImages/`) — the third push,
  and the only one that reveals a picture without revealing what it is
  attached to. Any image window (`ImageWindow`, reached by clicking an
  entity's portrait or a timeline event's illustration) carries a
  `ShareImageAction` in its titlebar for a Storyteller-tier viewer;
  `forceOpenImageWindow` takes the stored `/uploads/<ownerId>/<file>` path
  plus an optional caption, and `ForceOpenImageListener` opens a bare
  `image:shared-<id>` window on each targeted client.
  **The withholding is a URL, not a read filter, and that is what makes this
  different from the two above.** The uploads route gates a file on its owning
  record (see "Image uploads"), so a hidden NPC's portrait is simply refused
  to a Player there — and even where it would be served, the path's first
  segment is the id of the very NPC, event or map the Storyteller declined to
  name. A player must be handed neither. So `SharedImageService` confirms the
  file belongs to the campaign, then seals a `{path, campaignId}` grant
  (`sharedImageToken.ts`, 12h, AES-256-GCM under a key HKDF-derived from
  `JWT_SECRET`, bound to `typ: "shared-image"`), and the client receives
  `/shared-images/<token>`. Sealed, not signed: it used to be an HS256 JWT,
  whose payload is base64url JSON anyone holding the URL could decode — and
  read the very owner id this exists to withhold. `sharedImageHandler.ts` serves that: it reads the
  path out of the grant, re-checks authentication and campaign membership on
  every request — so the token is never a capability, and losing access
  revokes the image immediately rather than at expiry — and re-derives the
  file's owner, refusing once that owner is gone or belongs to another
  campaign, so a grant does not outlive the record it was minted from. It
  deliberately does not apply the owner's own visibility: sharing is exactly
  how a Storyteller shows players a file whose record they cannot read. Nothing is persisted and no visibility is changed: a
  Storyteller-only NPC stays Storyteller-only after its portrait has been
  shown. A recipient's window is passed no `campaignId` and holds no path, so
  it offers no share action of its own.
  The three pushes share one panel (`BroadcastAction`) and one target resolver
  (`campaignMembers/application/BroadcastTargetResolver`); the earlier
  duplicate copies of both, whose comments asked to be collapsed once a third
  arrived, now delegate to them.
  The **DM sound dashboard** (`modules/soundscape/`) used to sit here as a
  fourth push — a synced YouTube player on ephemeral state. It no longer does:
  it is persisted, campaign-wide and unfiltered, so it is described with the
  timers below rather than with the pushes above. Three differences are worth
  carrying forward from the feature it replaced:

- It publishes the **whole mix** per event, not a delta, so a client's
  reconcile is idempotent and a late joiner needs no replay.
- It has **no target list**, so the Storyteller receives their own
  broadcast. Excluding the broadcaster is what forced the old widget to apply
  each change locally as well as publish it — a second code path, and the one
  its drift bug lived in.
- Each listener's master and per-channel trim stay **local** (localStorage),
  so turning the rain down for yourself does not turn it down for the table.
  The old "Sync with Storyteller" opt-out was the same need answered less
  precisely, and was not persisted across reloads.

**Campaign timers** are the fourth feature on this transport and the first
one that is _persisted_ rather than ephemeral (`modules/timers/`, gated by
the `MANAGE_TIMERS` permission — see the guard list above). Three modes:
`STOPWATCH`, `COUNTDOWN`, and `ROUND` (a per-turn countdown that also counts
combat rounds; at most one per campaign, enforced by a partial unique index).

The time model is the part worth knowing: **nothing ticks server-side.** A
timer persists `elapsedSeconds` (banked from previous runs) plus `startedAt`
(non-null iff `RUNNING`), and every reader derives the live value as
`elapsedSeconds + (RUNNING ? now - startedAt : 0)`. Events therefore fire
only on state transitions, so a running timer costs no traffic at all, and a
client that reloads or joins late reconstructs the same reading from one
query. Expiry is derived, never stored — there is no `EXPIRED` state and no
job to write one.

Clock skew is handled by a `serverNow` field on every `CampaignTimer` the API
returns, query and subscription payload alike: the client computes
`offsetMs = serverNow - Date.now()` and renders from server time. Without it
two players whose laptops disagree by a minute would see two different
countdowns off identical data. `apps/web`'s `useCampaignTimers` hook owns
that correction and a 250ms tick (only while something is running), and is
the single source both timer surfaces read — the `timers` window and the
taskbar/mobile-status-bar pill, the latter mounted as `TimerTrayWidget`
alongside `SoundboardWidget` for the same reason (`DesktopBoard` unmounts a
minimized window's content). `CombatWindow` drives the round clock from the
writer's own click handlers — never from the subscription effect, which every
client receives — passing the encounter's own round number through
`advanceCampaignTimerRound`'s optional `round` argument so the two counters
can't drift apart.

**Party chat** is the fifth feature on this transport (`modules/chat/`,
`packages/domain/src/chatMessage/`), and the first one where a _missed event
is a defect_. Everything above degrades gracefully when a push is lost — a
stale viewport, a paused video, a roll absent from a log nobody was reading.
A lost sentence is a lost sentence. Two things follow from that, and both are
departures from the patterns above rather than copies of them.

**Pagination is a `(createdAt, id)` tuple cursor.** Paging on `createdAt`
alone (`createdAt: { lt: before }`, `orderBy createdAt desc`) drops every row
sharing the boundary instant — they sit on the wrong side of a strict `<` and
no page ever returns them. Chat messages burst from several people at once
against a millisecond-resolution `now()`, so ties are routine. `ChatMessageCursor`
therefore encodes both halves as `<iso>|<id>`, `PrismaChatMessageRepository`
compares them as a tuple (`OR: [{createdAt lt}, {createdAt eq, id lt}]`), the
index is `(campaignId, createdAt, id)`, and `useCampaignChatFeed` sorts on the
_encoded cursor string_ — which orders identically to the server's ORDER BY,
so the two cannot disagree about a tie. `campaignDiceRolls` used to page on
`createdAt` alone and has since moved to the same shape (`DiceRollCursor`,
`DiceRollPage.nextBefore`; a bare-ISO legacy cursor keeps its old strict-`<`
meaning so an already-loaded client keeps paging). Copy this shape for any
future feed.

**Reconnects fetch the gap.** graphql-yoga's pub/sub has no replay: a stream
that drops and resubscribes silently misses everything published while it was
away, and neither yoga nor urql raises a "you reconnected" event. So there is
a second query, `campaignChatMessagesSince(after:)` — oldest-first, deliberately
_not_ a direction flag on the paging query, because its `hasMore` means
something different ("the gap outran a page; reload from the top rather than
stitch a hole into the middle"). `useCampaignChatFeed` fires it on three
signals: the subscription's `error` clearing after having been set (urql tore
the stream down and rebuilt it), `visibilitychange` back to visible (a phone
that slept), and `online` (a laptop that changed networks).

Authorization uses the _receiver-decides_ shape from the two above: no
`targetUserIds`, `resolve` re-derives membership per event per subscriber via
`currentCampaignMembership` and returns `null` to drop. Writes are gated on
the `SEND_CHAT_MESSAGE` permission (`requireCampaignChatSender`;
Owner/Storyteller/Co-Storyteller/Player) and refused in a scenario workspace;
reads need membership only, so an `OBSERVER` reads the table without a
composer. `sendChatMessage` carries a user+IP rate limit
(`CHAT_MESSAGE_RATE_LIMIT`, 30/min) for the same fan-out reason `rollDice`
does, and a worse one: its payload is up to 2000 characters of caller-chosen
text delivered to every open stream.

**Three visibility levels**, and the two below `PARTY` are deliberately
different mechanisms rather than one generalized recipient model.
`STORYTELLER` is a _role_ check, re-evaluated against the reader's current
role, so a demoted Co-Storyteller loses the channel's history as well as its
future. `WHISPER` is a _fixed set_ resolved at write time
(`ChatMessageRecipient`, modelled on `NoteRecipient`), so a whisper stays
addressed to the same three people even if one is later promoted. One rule
function, `canViewChatMessage` in `packages/domain/src/permission`, and three
call sites — the paged query, the catch-up query and the subscription's
`resolve`. Players may whisper, which is a deliberate divergence from
`canAuthorNoteVisibility` (a targeted note is a handout, a Storyteller tool;
a whisper is ordinary play), and Storyteller-tier roles get no override on a
whisper between players.

Both queries walk a **bounded refill loop** — one implementation,
`apps/api/src/shared/visibleFeedScan.ts`'s `scanVisiblePage`, called from
`ChatMessageService` and `DiceRollService` (it used to be four copies inside
the chat and dice resolvers; the resolvers now keep only guards and cursor
sealing) — for the same reason it exists for `campaignDiceRolls`: filtering a page
after fetching it and reporting the unfiltered `hasMore` alongside turns the
pair into a counter for hidden messages, and paging the cursor backwards turns
that into a measurement of how much the Storyteller is whispering. Both halves
of the answer have to describe the same filtered feed.

Everything still travels **one channel**. The payload carries no recipient
list; the receiver decides, per event, in `resolve`. A channel per level or
per whisper thread would run into `MAX_SUBSCRIPTIONS_PER_USER` (60) and the
browser's six-connections-per-origin limit on HTTP/1.1, which the campaign
desktop is already close to.

**Unread state** is a `ChatRead` cursor per (campaign, user) — one position,
not a row per message read, which is what the total ordering buys.
`markChatRead` advances it and never retreats it: the server takes the max as
a tuple, because two tabs or one slow request landing late will happily send
an older position after a newer one, and a badge that walks backwards
re-announces what has already been read. Deliberately its own table rather
than a field on `WorkspaceState` — that row is window layout, rewritten on
every drag, and a marker that moves on every glance at the chat has no
business contending with it.

`unreadChatCount` runs the same visibility filter the feed does, and that is
not optional: counting raw rows would tell a Player exactly how many
Storyteller messages and whispers they are not allowed to read — the refill
loop's oracle arriving through a different door. Capped at 99 ("99+"), which
also bounds the query. `useWindowBadges` keys badges by catalog window id so
the four surfaces that offer a window — desktop icons, taskbar, Start menu,
mobile launcher — stay generic; the next window that wants a count adds a
line there and gets all four.

Known limitations, all deliberate. Messages cannot be edited or
deleted. There is no in-character/out-of-character axis — that is a rendering
flag, not an access rule, and folding it into the enum above would put a
presentational boolean through the same review as a filter that leaks plot.

The feed itself is **not** owned by `ChatWindow`: `useChatFeedState` runs in
`CampaignDesktopPage` and reaches the window through `ChatFeedContext`, the
same shape as `useMapFocusState`/`MapFocusContext`. That is not a style
choice — `DesktopBoard` unmounts a _minimized_ window's content, so a
window-owned subscription went deaf the moment someone rolled the chat down to
the taskbar. It is the `SoundboardWidget`/`TimerTrayWidget` placement applied
to a feed, it keeps loaded history alive across a close and reopen, and it is
the prerequisite for an unread badge (which needs a count while the window is
shut). Pagination lives with it rather than in the window, so there is exactly
one `campaignChatMessages` query per campaign.

One more thing chat makes load-bearing that nothing above did: the pub/sub in
`pubsub.ts` is in-memory and per-process **by default**. For viewport sync that is a
scaling footnote; for chat it is a correctness bound — two API instances
means two halves of a table that cannot hear each other. That is what
`PUBSUB_DRIVER` exists for.

**`PUBSUB_DRIVER=memory|postgres`** picks the implementation, and nothing
outside `graphql/pubsub.ts` and `graphql/pubsub/` names either one — every
publisher and subscriber is typed against the narrow `PubSub` interface, which
is what makes this a configuration change rather than a migration. `postgres`
routes every channel through `LISTEN`/`NOTIFY` on the database the deployment
already runs (Redis was the alternative; a second stateful service in
docker-compose and the ops docs is a real cost against a human-paced,
campaign-scoped workload).

Three things about the Postgres driver are worth knowing before touching it.

**Payloads are encoded, and persisted ones travel by reference.** A domain
aggregate does not survive JSON — TypeScript's `private` is compile-time only,
so `JSON.stringify` emits `idValue`/`campaignIdValue` and nothing takes them
back. So `graphql/pubsub/channelCodecs.ts` encodes persisted payloads as ids
and the receiving process re-loads them through the same repositories the
resolvers use. That also sidesteps `NOTIFY`'s 8000-byte limit, which an
`Entity` with a long description would blow through — and note it does _not_
weaken `entityWindowForceOpened`'s deliberate visibility bypass, because the
bypass is about skipping the filter, not about the row being unreachable: the
receiver loads it unfiltered, exactly as the publisher did. Ephemeral channels
(`forceSyncViewport`, `imageWindowForceOpened`) are plain data and travel as
themselves. `pluginStateChanged` used to as well, and was the one payload with
no size bound — a fight past ~19 combatants crossed NOTIFY's limit — so it now
travels by reference: the envelope carries the slot's scope and the
subscription resolver re-loads the state through the plugin's handler, which
it consults anyway to redact per viewer.

**One Postgres channel, filtered in-process.** A channel per
`(channel, scopeId)` would mean a `LISTEN`/`UNLISTEN` round trip on every
subscription open and close and a `LISTEN` count growing with campaigns.

**`subscriptionLimit.ts` becomes per instance.** `MAX_SUBSCRIPTIONS_PER_USER`
counts in a process-local Map, so N instances allow N x 60 streams per user.
Accepted and documented there rather than moved to shared storage: that cap is
a self-DoS guard, not a security boundary.

There is no online-presence tracking anywhere in the app — "all players"
resolves against the campaign's static membership roster
(`campaignMembers/application/BroadcastTargetResolver`, which
`ViewportSyncTargetResolver` and the `forceOpenEntityWindow`/
`forceOpenEventWindow`/`forceOpenImageWindow` resolvers all delegate to), not
who currently has a subscription open.

### Copy conventions

- Window titles are Title Case: "New Entity", "New Map", "Edit Session".
  Panel/section headings inside a window stay sentence case ("Keyboard
  shortcuts" is a panel title, not a window).
- Mutation-failure fallback copy uses the "Couldn't …" register
  ("Couldn't roll dice."), never "Failed to …" or "Could not …".
- The desktop shell says "windows"; the mobile shell says "apps". This
  split is deliberate — phone users think in apps, not overlapping
  windows — so don't "unify" it.

---

# Plugin Architecture

Plugins represent RPG systems only.

Examples

- Lanternfall (`packages/lantern-plugin`)

Plugins cannot modify core features.

Plugins extend the application through predefined extension points.

Plugins contribute:

- Prisma schema fragments
- GraphQL schema
- Event handlers
- Character sheets
- UI tabs
- Sidebar widgets
- Dashboard widgets
- Permissions
- Seed data

---

# UI Extensions

Plugins may contribute UI only through approved extension points.

Examples

```
Character tabs

Inventory tab

Stats tab

Magic tab
```

```
Dashboard widgets

Recent rolls

Light tracker

XP tracker
```

```
Sidebar widgets

Session tools

Combat tracker

Open clues
```

Plugins cannot replace existing pages.

Plugins cannot alter navigation.

Plugins cannot inject arbitrary React components.

All extensions are registered by the compiler.

---

# Events

Communication between Core and Plugins happens using Domain Events.

Example

```
CharacterCreated
CharacterDeleted
CharacterMoved
SessionStarted
ItemCreated
DiceRolled
```

Core emits events.

Plugins subscribe.

Plugins may emit their own events.

Avoid direct coupling between modules.

---

# Event Rules

Events are immutable.

Example

```ts
interface CharacterCreated {
  characterId: string;

  projectId: string;

  occurredAt: Date;
}
```

Never mutate events.

---

# Repository Rules

Repositories are interfaces.

Example

```ts
interface CharacterRepository {
  save(character: Character);

  findById(id: CharacterId);
}
```

Prisma implementations live inside packages/database.

---

# GraphQL Rules

Resolvers should be thin.

GOOD

```
Resolver

↓

Use Case

↓

Repository

↓

Domain
```

BAD

```
Resolver

↓

Prisma

↓

Business Logic
```

---

# Entity Rules

Entities own state.

Use methods.

Prefer

```ts
character.rename(...)
```

instead of

```ts
character.props.name = ...
```

---

# IDs

Always use Value Objects.

Avoid raw strings.

Example

```ts
CharacterId;

ProjectId;

WorldId;
```

---

# Errors

Use domain errors.

Example

```
CharacterAlreadyExists

WorldArchived

ProjectNotFound

InvalidCharacterName
```

Avoid throwing generic Error.

---

# Result Pattern

**Not in use. Do not introduce it.**

This section previously said to prefer `Result<T, Error>` over exceptions for
business failures. Nothing in the codebase ever did: there is no `Result`, `Ok`
or `Err` type anywhere in `packages/domain` or `apps/api`, and all 19 aggregates
signal business failures by throwing a `DomainError` subclass.

The house pattern is throw-based, and it is deliberate:

- Domain code throws `ValidationError` / `NotFoundError` / `ForbiddenError` /
  `AuthenticationError` / `RateLimitError` (see Errors above). Never a generic
  `Error` — `graphql/errors.ts` maps by class and re-throws anything it does not
  recognise, so a generic `Error` reaches the client as an opaque 500.
- `graphql/errors.ts` is the single mapping table from those classes to GraphQL
  error codes.

A standards doc that mandates a pattern with zero adoption is worse than one
that describes the real convention — every review citing it was citing a
fiction. If `Result` is ever wanted, it should arrive as a deliberate migration
with its own ticket, starting with the single-use-credential state machines
(`accept`/`revoke`/`reissue`/`use`), not as a second convention living alongside
this one.

---

# Dependency Direction

Allowed

```
Web

↓

GraphQL

↓

Services

↓

Repositories

↓

Database
```

Domain remains independent.

---

# Compiler Workflow

```
Load plugins

↓

Validate manifests

↓

Merge schemas

↓

Merge GraphQL

↓

Merge permissions

↓

Generate registry

↓

Generate Prisma schema

↓

Prisma Generate

↓

Application Build
```

No runtime schema merging.

---

# Naming

Classes

```
Character

Project

Location
```

Interfaces

```
CharacterRepository

PluginDefinition

EventHandler
```

Services

```
CreateCharacterService

DeleteLocationService

ArchiveProjectService
```

Events

```
CharacterCreated

ProjectArchived

DiceRolled
```

---

# Code Style

Prefer composition.

Avoid inheritance unless justified.

Keep functions small.

Prefer immutable data.

Avoid static state.

Use strict TypeScript.

Avoid `any`.

---

# Tooling

Git hooks are wired via Husky: `.husky/pre-commit` and `.husky/pre-push`,
`core.hooksPath` set to `.husky/_`, `prepare: "husky"` in root `package.json`.
They form a two-tier gate — cheap and narrow per commit, complete per push:

- **`pre-commit`** runs `pnpm lint-staged`, then `node scripts/testStaged.mjs`.
  `lint-staged` isn't a defined root script, but `pnpm` resolves it straight
  from `node_modules/.bin`; its config (root `package.json`) runs
  `eslint --fix` + `prettier --write` on staged `*.{js,ts,tsx,jsx}` and
  `prettier --write` on staged `*.{json,md}`. It goes first so a lint error
  costs nothing but a lint run.
- **`scripts/testStaged.mjs`** groups the staged files by workspace package
  and, for each, runs `vitest related` — only the test files whose import
  graph reaches a staged file — instead of that package's whole suite. It
  reads each package's own `test:unit` script to pick up the right
  `--config`, which is what keeps `apps/api`'s and `packages/database`'s
  Prisma integration tests (and their live-Postgres requirement) out of a
  commit. Staged paths outside any package fall through to the full
  `pnpm turbo run test:unit` unless they're docs/CI-only (see the
  `TEST_IRRELEVANT_ROOT_PATHS` list in the script). `node
scripts/testStaged.mjs --dry-run` prints what a commit would run without
  running it.
- **`pre-push`** runs the full `pnpm test:unit`. This is where the coverage
  `pre-commit` deliberately skips gets caught: dependents of a changed
  package (editing `packages/domain` doesn't run `apps/api`'s tests at commit
  time — workspace deps resolve through built `dist`, so vitest's module
  graph doesn't cross the package boundary) and deleted files. Turbo caches
  `test:unit` per package, so a push only pays for packages that actually
  changed.

`test:unit` excludes the Prisma repository integration tests (see Testing
section) so neither hook ever needs a live Postgres — CI still runs the full
suite (unit + integration) via `pnpm turbo run lint build test`.
`apps/api/vitest.setup.ts` falls back to throwaway
`JWT_SECRET`/`RESEND_API_KEY` values when no local `.env` is present, so the
hooks also never need one of those — a real `.env` (if present) still wins.

Two turbo `inputs` exclusions exist purely to stop cache invalidation the
hooks would otherwise pay for on every commit: `build` ignores `*.test.ts(x)`
(every buildable package's tsconfig already excludes them from the emit, so
they cannot change output — but hashing them made a test-only edit in
`packages/domain` rebuild it and invalidate every downstream `test:unit`),
and the `test*` tasks ignore `*.md`.

---

# Testing

Vitest, wired per-package (`packages/domain`, `packages/database`,
`apps/api`; each has its own `test` script, `turbo.json`'s `test` task runs
them via `dependsOn: ["^build"]` so workspace deps are built first). Current
`test:unit` coverage, i.e. everything except the Prisma repository
integration tests below (no live Postgres needed to reproduce these
numbers): 953 `packages/domain` + 21 `packages/database` + 1841 `apps/api`.
`packages/database` and `apps/api` each additionally run a Prisma
repository integration suite against a real Postgres (see below) not
counted here.

Every package also exposes a `test:unit` script (turbo task `test:unit`)
that runs the same suite minus the Prisma repository integration tests —
that's what `.husky/pre-push` runs, and what `.husky/pre-commit` runs a
`vitest related` slice of (see Tooling), so neither committing nor pushing
requires a live Postgres. `apps/api` and `packages/database` additionally expose
`test:integration` (turbo task `test:integration`) to run just the Prisma
repository tests for the modules each package owns. The split is driven by
filename: integration tests are named `*.integration.test.ts` and picked up
via dedicated Vitest configs (`vitest.unit.config.ts` excludes them,
`vitest.integration.config.ts` includes only them, both `mergeConfig`-extending
the base `vitest.config.ts` — `packages/database` mirrors the same three-file
pattern `apps/api` established). The plain `test` script/task is untouched
and still runs everything (unit + integration) in one pass — that's what
CI's `pnpm turbo run lint build test` uses, unchanged.

- **Domain unit tests** (`packages/domain/src/**/*.test.ts`) — `Campaign`
  (incl. `combatModeValue`), `Entity`, `CampaignMember`, `User` (incl.
  SysAdmin promotion, ban/unban), `Tag`, `Relationship`, `Note` (incl.
  `moveTo`/nesting), `NoteLink`, `Session`, `Event`, `Marker`/`Territory`,
  `WorkspaceState`, `CampaignTheme` (incl. the structural kebab-case
  `presetKey` check), `Counter`/`CounterStep` (incl. advance/regress
  clamping and resize preserving text while clamping progress),
  `AdminInvite`, `CampaignInvite`,
  `PasswordResetToken`, `DiceRoll`, `Id`, the permission matrix,
  `SearchQuery` (tsquery-operator stripping and prefix matching) and
  `SearchSnippet` (segment parsing), `DomainError` subclasses. Pure logic,
  no mocks, no I/O.
- **Application service tests** (`apps/api/src/modules/*/application/*.test.ts`)
  — `CampaignService`, `EntityService`, `AuthenticationService`, `TagService`,
  `RelationshipService`, `NoteService` (incl. link syncing, nesting/moveNote,
  cycle- and depth-cap rejection, cascade soft-delete), `SessionService`,
  `EventService`, `SearchService` (fan-out, per-type visibility filtering,
  the refill loop, and the assertion that a result count cannot be used to
  infer hidden rows), `AdminUserService`, `AdminInviteService`,
  `CampaignInviteService`, `PasswordResetService` (`ResendEmailService`
  mocked out — a real network call is never exercised in unit tests),
  `CombatEncounterService`, `CounterService`, `DiceRollService` against hand-rolled `vi.fn()`
  mocks of the repository interfaces (`TagService` mocks both
  `TagRepository` and `EntityRepository`). `AuthenticationService` uses real
  `bcrypt-ts`/`jsonwebtoken` (not mocked) so the token roundtrip is actually
  verified, not assumed. `NoteLinkParser`/`NoteLinkResolver`
  (`apps/api/src/modules/notes/application/`) get their own pure-logic test
  files despite living outside `packages/domain` — parsing is regex-only and
  resolution only needs repository mocks, no Prisma.
- **Mapper tests** (`apps/api/src/modules/*/infrastructure/*Mapper.test.ts`,
  plus `packages/database/src/repositories/{entities,auth,campaigns}/*Mapper.test.ts`
  for the three modules moved there under KAN-76) — `toDomain`/`toPersistence`
  roundtrips against literal Prisma-shaped records.
- **GraphQL resolver tests** (`apps/api/src/modules/*/graphql/resolvers/*.test.ts`)
  — e.g. `entities/graphql/resolvers/{Query,Mutation}.test.ts` — against a
  hand-rolled `EntityService` mock, asserting argument pass-through
  (including `entities(campaignId, filter)`) and `toGraphQLError` mapping.
- **Prisma repository integration tests**
  (`apps/api/src/modules/*/infrastructure/Prisma*Repository.integration.test.ts`,
  plus `packages/database/src/repositories/{entities,auth,campaigns}/Prisma*Repository.integration.test.ts`
  for the three modules moved there under KAN-76) — hit a
  **real** Postgres (the same one `DATABASE_URL` points at — locally that's
  the `campaignos-postgres` docker container, in CI it's the `postgres:16` service
  container declared in `.github/workflows/ci.yml`), not a mock. Each test
  creates its own rows (unique names/emails via `randomUUID()`) and deletes
  them in `afterEach` — no test database/schema isolation exists yet, so
  cleanup discipline is load-bearing; don't add a test that skips it.

Mock repositories for service tests. Avoid mocking the domain. Don't mock
Prisma for repository tests — that's what the integration layer above is for.

**Protocol end-to-end suite** (`apps/api/e2e/*.e2e.ts`, config
`apps/api/vitest.e2e.config.ts`) — the real-time features driven against
**real API processes**: each file boots `src/index.ts` under tsx on ports
4100/4101 (`e2e/harness/servers.ts`, killable and restartable mid-test),
seeds accounts straight through `@campaignos/database` (registration is
invite-only) and then signs in, mutates and subscribes exactly as apps/web
does — HTTP for queries, one retrying graphql-ws socket per user per server.
It covers `campaignDataChanged` id withholding for every resource (checked
against each user's own query as the oracle), the four Storyteller pushes,
chat visibility/edits/catch-up, dice, timers, the soundscape, Lanternfall combat
state redaction, membership and role changes mid-stream, process
kill/restart with exactly-once redelivery, subscription-slot leaks, two
instances on `PUBSUB_DRIVER=postgres` (including a severed `LISTEN` → 1012
resync → catch-up), and 4403 on logout/password change/ban/API-token revoke/OAuth code replay;
every delivery is timed and must land within 2s (`E2E_FLUID_MS`). Not part of
`test`, `test:unit` or turbo — it needs Postgres and free ports. Run with:

```bash
pnpm turbo run build --filter=@campaignos/api   # the servers load workspace deps from dist
pnpm --filter @campaignos/api test:e2e
```

It creates (and afterwards drops) its own database, `campaignos_e2e_proto`
by default, on the local socket. Overrides: `E2E_DATABASE_URL`/`E2E_DB_NAME`,
`E2E_PORT_A`/`E2E_PORT_B`, `E2E_KEEP_DB=1` to keep the database,
`E2E_SERVER_LOGS=1` to stream the servers' output. Files run one at a time
(`fileParallelism: false`) because they share ports.

Gotchas learned building this out, worth knowing before adding more:

- `apps/api/vitest.setup.ts` loads `apps/api/.env` for `JWT_SECRET` via
  Node's native `process.loadEnvFile` — wrapped in try/catch for `ENOENT`
  since `.env` doesn't exist in CI (env vars come from the workflow's `env:`
  block instead).
- Turborepo v2 defaults to **strict env mode** — it strips env vars from a
  task's child process unless the task declares them in `turbo.json`. Both
  `DATABASE_URL` and `JWT_SECRET` are declared under the `test` task's `env`
  array for exactly this reason; a run that works locally (real `.env` files
  present) can still fail in CI if a new required env var isn't added there
  too.
- `tsconfig.json` in `apps/api` and `packages/domain` excludes
  `src/**/*.test.ts` from the build (`tsc`) output. Without that exclude,
  `dist/**/*.test.js` gets emitted, and since Vitest v4's default `exclude`
  is just `node_modules`/`.git` (no longer `dist`), every test ran twice —
  once from `src`, once from the stale `dist` copy with no way to load env
  files relative to it.

`apps/web` and `packages/ui` have Vitest + Testing Library test infra
(component/unit level, 2073 tests total: 1836 `apps/web`, all passing + 237
`packages/ui`)
— `apps/web/src/router.test.tsx`, page-level tests per page
(`LoginPage`/`RegisterPage`/`ForgotPasswordPage`/`ResetPasswordPage`/
`AcceptInvitePage`/`AdminUsersPage`/`DashboardPage`/
`CampaignDesktopPage.test.tsx`), component-level tests for the desktop
shell (`DesktopBoard.test.tsx`, `Taskbar.test.tsx`, `StartMenu.test.tsx`,
`DesktopIcons.test.tsx`, `DesktopContextMenu.test.tsx`,
`MobileDesktop.test.tsx` and its five sub-components' own test files; any
test mounting something that reads `useDesktopWindows` builds its context
value with `src/lib/desktopWindowsStub.ts` rather than hand-rolling the
whole API) and every real window/form component
(`MapsWindow`/`MapCanvas`/`RelationshipGraphWindow`/`SessionsWindow`/
`TimelineWindow`/`ExplorerWindow`/`EntityWindow`/`CombatWindow`/the
`*FormWindow` family/etc.), and per-component `*.test.tsx` files under
`packages/ui/src/components/` (including `Window`, `ChromeIcon`) — run via
the same root `pnpm turbo run lint build test` as everything else.
`packages/lantern-plugin` has its own equivalent Vitest + Testing Library setup
No test
infra for the compiler (not started).

## Browser end-to-end suite (`apps/web/e2e`)

Real Chromium against the real API and the real web app, with a Storyteller
and one or two Players side by side in separate browser contexts. It covers
the real-time surface: live updates of every world-data kind (including
hide/reveal), the three "show to players" pushes, viewport sync, chat with
unread badges, dice, timers, soundscape, Lanternfall combat with a masked monster
(`combat.e2e.ts`), resilience (API restart, a player going offline, one client's socket cut
while the server stays up, reload mid-combat), live role changes, and the
key pushes again in the mobile shell. Each spec records how long updates
take to land (`⏱` lines in the output).

```bash
pnpm --filter web test:e2e              # boots everything, runs, tears down
pnpm --filter web test:e2e e2e/push.e2e.ts   # one spec
pnpm --filter web typecheck:e2e
```

**Not** part of `test`/`test:unit` or turbo, and not run by the git hooks or
CI. It needs a local Postgres (the unix socket at `/var/run/postgresql`,
user `root` by default — `E2E_PG_HOST`/`E2E_PG_USER` override) and a
Playwright Chromium (`E2E_CHROMIUM` points at an executable if the bundled one
is missing). `e2e/harness/global-setup.ts` creates a throwaway database
(`campaignos_e2e_ui`, `E2E_DB`), runs `prisma migrate deploy`, bootstraps the
SysAdmin with `bootstrap:admin`, and boots the API (`tsx`, `PORT`) on
`E2E_API_PORT` (4200) and vite on `E2E_WEB_PORT` (5273), with throwaway
secrets and the auth rate limits raised; teardown drops the database
(`E2E_KEEP_DB=1` keeps it). One worker, serial specs: the stack is shared and
the resilience spec restarts the API.

**Scripted dice.** Rolls are normally drawn from the CSPRNG, which no spec can
assert outcomes against, so the harness can queue exact die faces:
`scriptDice([40], [3, 4])` (`e2e/harness/api.ts`) queues one entry per
upcoming roll, each the faces in the order the API draws them (group by group,
die by die — a Lanternfall check is two d10 faces). The control server (`POST`/
`GET`/`DELETE /_dice`) keeps the queue in a JSON file named by
`CAMPAIGNOS_E2E_DICE_SCRIPT_FILE`, and `DiceRollService` consumes it through
`apps/api/src/modules/diceRolls/infrastructure/scriptedDice.ts`. That seam is
inert unless NODE_ENV is explicitly `development` or `test` (the
`isProductionMode` switch) **and** the variable is set; it has no GraphQL or
HTTP surface of its own, an empty queue rolls for real, and
`scriptedDice.test.ts` pins that production, unset and unknown NODE_ENV values
ignore it. A spec using it checks `diceQueue()` is empty after each test, so
the UI made exactly the rolls the rules call for.

Seeding goes through the real GraphQL API and the real invite-only flow — a
small control server (`E2E_CONTROL_PORT`, 4299) stands in for Resend via the
SDK's `RESEND_BASE_URL`, so the invite emails are captured and their tokens
redeemed exactly as a user would. The same server owns the API process, which
is how a spec stops and restarts it (`POST /_api/stop`, `/_api/start`).
`e2e/harness/run-stack.ts` boots the stack and keeps it up for writing a spec
against it (`E2E_EXTERNAL_STACK=1 pnpm --filter web test:e2e` then skips the
boot). Failure traces and screenshots land in `apps/web/e2e/.results/`
(gitignored).

---

# AI Agent Guidelines

When implementing features:

1. Start with the domain.
2. Create Value Objects if necessary.
3. Implement Entity behavior.
4. Define repository interfaces.
5. Implement the service/use case.
6. Add domain events.
7. Implement Prisma repositories.
8. Expose via GraphQL.
9. Render in the web application.
10. Add tests.

Never begin with the database schema unless specifically requested.

---

# Things Agents Must NOT Do

Do NOT:

- Put business logic in GraphQL resolvers.
- Put business logic in React components.
- Make the domain depend on Prisma.
- Import a concrete RPG-system plugin (`@campaignos/*-plugin`) from core —
  `apps/api`, `apps/web`, `packages/domain`, `packages/ui`,
  `packages/database`, `plugin-sdk` or `plugin-runtime`. Type-only counts.
  If core needs something a plugin knows, add an extension point to
  `plugin-sdk` and resolve it through `KNOWN_PLUGINS`; if a plugin needs
  something only the host can do (persistence, dice, the network), take it
  as a port/callback the host passes in. Two files are exempt and are the
  only ones that may name a plugin: `plugin-runtime`'s `knownPlugins.ts`
  and `apps/web`'s `lib/knownPluginModules.ts`. Enforced by
  `eslint.pluginBoundary.js` and by `pluginBoundary.test.ts`.
- Import core internals from a plugin. A plugin package may import
  `@campaignos/plugin-sdk`, `@campaignos/domain` and `@campaignos/ui`, and
  nothing else of the host's: not `@campaignos/database`, not
  `plugin-runtime`, not the API or its transport, not another plugin, and
  not a sibling package by relative path. Enforced by
  `eslint.pluginIsolation.js`, wired into each plugin's lint config.
- Put a plugin's code in core because it needs infrastructure. That was how
  one system's whole combat backend ended up in `apps/api/src/modules/`.
- Use runtime plugin discovery.
- Allow plugins to modify navigation.
- Expose Prisma models outside the database package.
- Bypass services to access repositories directly from GraphQL.
- Use mutable domain events.
- Use raw string IDs.
- Introduce circular dependencies between packages.

---

# Preferred Development Order

For every new feature:

1. Domain
2. Service
3. Repository interface
4. Domain Event
5. Database implementation
6. GraphQL
7. UI
8. Tests

---

# Current Canonical Core Features

The core application currently implements (see `docs/FEATURES.md` for the
full per-feature checklist):

- **Authentication** — `User` aggregate + `AuthenticationService`
  (register/login, bcrypt hashing, JWT issuance), wired end-to-end through
  `login`/`registerUser`/`logout` GraphQL mutations (KAN-28; the token is
  also set/cleared as an HttpOnly cookie), plus a `me` query
  (`context.currentUser`, resolves to `null` when logged out). Every
  campaign-scoped resolver across every module is gated by one of the
  guards described in the apps/api notes above (`requireCurrentUser` →
  `requireCampaignMember`/`requireCampaignRole`/`requireCampaignWriter`/
  `requireCampaignBroadcaster`), backed by the KAN-61/62 five-role
  permission matrix in `packages/domain/src/permission`. Orthogonal to
  that per-campaign matrix, `User` also carries a platform-level
  `role`/`bannedAt` (SysAdmin, ban/unban — gated by `requireSysAdmin`, see
  `adminUser` above), and registration is invite-only end to end
  (`adminInvite` gates account creation, `campaignInvite` gates campaign
  membership, `passwordReset` backs forgot/reset-password) — see
  "Accounts, Invites & Admin" in `docs/FEATURES.md` for the full picture.
- **Campaign** — the top-level container. Everything belongs to a
  Campaign. Domain entity + `CampaignService` (create/update/archive,
  KAN-29) now implemented, same domain → service → Prisma repository
  shape as Entity. GraphQL resolvers (`campaign`, `campaigns`,
  `createCampaign`, `updateCampaign`, `archiveCampaign`) wired.
  `campaigns` is scoped to the caller's own `CampaignMember` rows
  (KAN-78). `CampaignMapper.toDomain` hydrates `campaignMembers` from an
  `include: { members: true }` query (KAN-79), so `archiveCampaign`'s
  no-owner check now resolves correctly.
- **Entity** — a single generic, polymorphic domain object with a
  `type: string` field (e.g. `"Ferryman"`, `"Dungeon"`, `"Guild"`) rather
  than separate Character/Location/Item/Note models. Since KAN-118
  (entity type constraints, KAN-117), `Entity` also carries a required
  `category: EntityCategory` — a small, closed, core-owned enum
  (`CHARACTER`/`LOCATION`/`ORGANIZATION`/`ITEM`/`OTHER`) that other
  features constrain against (e.g. Marker/Territory entity links, KAN-121/
  122). `category` is the enforced classification; `type` stays the free
  subtype/flavor label KAN-35 established — plugins keep contributing new
  `type` values with no core change, only `category` is closed. Since
  KAN-119, a `CHARACTER`-category entity can also carry
  `isPlayerCharacter: boolean` (default `false`) — the real PC/NPC split,
  replacing the old `type:"npc"` string convention the removed KAN-39 NPCs
  window relied on; `Entity.changeCategory`/`changeIsPlayerCharacter`
  cross-validate so a non-`CHARACTER` entity can never be flagged as a PC
  (`EntityService.updateEntity` applies whichever of the two fields moves
  toward `isPlayerCharacter=false` first when both change in the same
  call, since `false` is always valid regardless of category — otherwise
  a legal combined transition, e.g. category `CHARACTER`→`LOCATION` +
  `isPlayerCharacter` `true`→`false`, could be rejected by validation
  order alone). Since KAN-120, a Player Character can also carry
  `ownerUserId: string | null` — the owning campaign member, referenced by
  User id rather than a synthetic `CampaignMember` id (that aggregate has
  none; it's identified by `(campaignId, userId)` everywhere, see
  `CampaignMemberMapper`'s synthesized GraphQL `id`). `Entity.linkOwner`
  enforces the same-aggregate half of the invariant (only a PC can have an
  owner; `changeIsPlayerCharacter(false)` auto-clears it rather than
  blocking); `EntityService` resolves the cross-aggregate half (owner must
  be a real member of the entity's campaign) via
  `CampaignMemberRepository.findByCampaignAndUser`, applied last in
  `updateEntity` after category/isPlayerCharacter have settled. Data model
  only — does not itself change who can write to the entity. Has `name`,
  `description`, `icon`, `image`, `color`, `visibility`
  (`PUBLIC`/`STORYTELLER`/`PRIVATE`), soft delete (`deletedAt`), and a
  `(campaignId, name)` uniqueness constraint. `color` (nullable, validated
  as a 6-digit hex `#rrggbb` by `Entity.changeColor`) lets a
  `LOCATION`/`ORGANIZATION` entity override the type-derived colour Markers
  and Territories otherwise fall back to on the map (`MapCanvas`'s
  `resolveFeatureColor`); not restricted at the domain level to those two
  categories (a colour set before a category change isn't harmful, just
  unused until the entity becomes map-linkable) — the UI is what gates it
  (`EntityFormWindow`'s create-time picker, `EntityWindow`'s Overview-tab
  "Set/Change Map Color" control via the `updateEntity` mutation, both
  restricted to `MAP_LINKABLE_CATEGORIES = [LOCATION, ORGANIZATION]`).
  Fully wired domain → service → Prisma repository → GraphQL: `createEntity`/
  `updateEntity`/`deleteEntity`/`uploadEntityImage` mutations,
  `entity`/`entities` queries (see apps/api notes above for image
  upload details).
- **Tags** (KAN-37) — campaign-scoped `Tag` aggregate, reusable across
  entities in the same campaign via the `EntityTag` join. Fully wired
  domain → service → Prisma repository → GraphQL: `addTagToEntity`/
  `removeTagFromEntity` mutations, `campaignTags` query, `Entity.tags`
  field.
- **Relationships** (KAN-40/41), **Notes** incl. nesting, wiki-style
  links, visibility (shared/private/targeted-handout, KAN-63), and
  attachments (KAN-43/44/45/46), **Sessions** (KAN-47), and **Events**
  incl. participants (KAN-48) and visibility (public/storyteller, KAN-49)
  — all follow the same domain → service →
  Prisma repository → GraphQL shape; per-module detail in the apps/api
  notes above and `docs/FEATURES.md`.
- **Campaign-wide search** (KAN-279/280/281) — one `searchCampaign` query
  over Postgres full text, returning ranked, visibility-filtered hits across
  entities, notes, timeline events, session summaries and chat. Every hit is
  checked with the same domain predicate the content's own read path uses,
  and both the counts and `hasMore` describe only what the viewer may read,
  so neither can be used to measure what was withheld. Two surfaces: results
  inside the ⌘K palette, and Explorer's toolbar search for the longer look. Also
  exposed as the MCP `search_campaign` tool. See `apps/api/src/modules/search`
  above for the pagination and redaction decisions.
- **Maps** (KAN-50/51/52) — `Marker`/`Territory` domain aggregates
  (`packages/domain/src/map/`, referencing an `Entity` by nullable
  `entityId`, constrained to `LOCATION`/`ORGANIZATION`-category entities
  per KAN-121/122) plus an optional per-campaign custom map image, rendered
  by `apps/web`'s Leaflet-based `MapCanvas`. See the apps/web "Real-time"
  subsection above for the Storyteller live-viewport force-sync feature
  built on top.

Not yet implemented, despite being referenced elsewhere in this
document as target scope: Worlds, and dedicated
Character/Location/Item/Note models. Until those exist (or a decision
is made to keep the generic `Entity` model permanently), treat any
guidance elsewhere in this file that assumes separate entity types as
aspirational, and prefer extending the generic `Entity`/`type` pattern
for consistency unless the user directs otherwise.

---

# Canonical Plugin Scope

Plugins are currently limited to RPG systems.

Examples:

- Lanternfall

Infrastructure concerns such as logging, search indexing, analytics, notifications, and authentication remain part of the core application and are not implemented as plugins.

---

# Long-Term Goals

The architecture should prioritize:

- Maintainability over short-term speed.
- Explicit dependencies over magic.
- Compile-time validation over runtime failures.
- Strong typing over dynamic behavior.
- Stable extension points over unrestricted customization.
- Domain correctness over ORM convenience.

When in doubt, preserve these principles rather than introducing shortcuts.
