# @campaignos/mcp-server

Exposes a CampaignOS campaign to an AI model over the
[Model Context Protocol](https://modelcontextprotocol.io), so an assistant can
read the world, draft NPCs, write up sessions and attach images — acting as a
specific CampaignOS user, with exactly the permissions that user already has.

This package holds the tool definitions and the GraphQL client. `apps/mcp` is
the runnable process (stdio today; a hosted Streamable HTTP transport reuses
these same definitions later).

## How it fits together

The MCP server is **a client of the GraphQL API — a peer of `apps/web`, not a
second backend.** It never imports `@campaignos/database`, never touches
Prisma, never calls an application service directly.

That is what makes it safe. Authorization lives in the resolver guards
(`requireCampaignMember` → the five-role matrix in
`packages/domain/src/permission`) and the services' visibility filters
(`NoteAccess`, `RelationshipAccess`, `filterByVisibility`). Going through
GraphQL inherits all of it by construction — a Player's assistant cannot see a
Storyteller-only NPC, because the same code that hides it from the web app
hides it here.

## Setup

### 1. Mint an API token

In CampaignOS, go to **Account → API tokens**. Choose:

- **Access** — `Read only` unless the assistant needs to write. This is the
  default on purpose.
- **Expires** — optional. Blank means it lives until revoked.
- **Limit to specific campaigns** — optional, and worth using. A restricted
  token cannot read or write anything outside the campaigns you tick, even
  though you can.

The token is shown **once**. Copy it then; it is stored only as a SHA-256
hash and cannot be recovered.

### 2. Point your MCP client at the server

```jsonc
{
  "mcpServers": {
    "campaignos": {
      "command": "pnpm",
      "args": ["--filter", "@campaignos/mcp", "start"],
      "env": {
        "CAMPAIGNOS_API_URL": "http://localhost:4000/graphql",
        "CAMPAIGNOS_TOKEN": "sfp_…",
      },
    },
  },
}
```

| Variable                         | Required | Meaning                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CAMPAIGNOS_API_URL`             | yes      | The GraphQL endpoint. Uploaded files are read from the same origin.                                                                                                                                                                                                                                                                                                                                    |
| `CAMPAIGNOS_TOKEN`               | yes      | An `sfp_` API token. Not a password, and not a session token from the browser.                                                                                                                                                                                                                                                                                                                         |
| `CAMPAIGNOS_UPLOAD_ROOTS`        | no       | `:`-separated directories images may be uploaded from. Unset disables local-path uploads entirely.                                                                                                                                                                                                                                                                                                     |
| `CAMPAIGNOS_ALLOW_REMOTE_IMAGES` | no       | Set to `false` (or `0`, `no`, `off`) to refuse uploading an image from a URL; `true`/`1`/`yes`/`on` or unset leaves it on, and any other value is refused at startup. On by default, which is right for a process you launched yourself — the fetch leaves your machine and reaches what your browser could. Worth turning off on a network with internal services you would rather a model not reach. |

### Or point it at a hosted deployment

A CampaignOS deployment serves MCP itself, at `/mcp`, over Streamable HTTP —
no local process, nothing to install:

```jsonc
{
  "mcpServers": {
    "campaignos": {
      "type": "http",
      "url": "https://your-campaignos.example.com/mcp",
      "headers": { "Authorization": "Bearer sfp_…" },
    },
  },
}
```

The endpoint lives inside the API process (`apps/api/src/graphql/
mcpHandler.ts`) rather than in a container of its own. That was a deliberate
call: `clientIp.ts` is default-deny about `X-Forwarded-For` and names exactly
one trusted proxy, so a separate MCP service would have arrived as an
untrusted peer and **every MCP user in the deployment would have shared one
rate-limit bucket**. In-process, the caller's own connection is the one the
API sees, and an MCP user is throttled as themselves.

It is stateless, and the MCP server is built per request from that request's
bearer token — never from module state. That is the one property this
endpoint cannot get wrong: a server built once at boot would hold one user's
token and read every campaign that user can see, for everyone.

Two differences from running it yourself:

- **No image uploads.** Both sources are refused, for the same reason: the
  filesystem and the network that process can reach are the deployment's, not
  yours. A local path would read the API container's disk; a URL fetch would
  originate next to the database. Upload images through the web app, or run
  the server locally. (The URL case is the residual DNS-rebinding risk
  described below, now declined rather than merely documented.)
- **API tokens only.** A session JWT is not accepted, and neither is the
  browser's `token` cookie — a cookie is attached by the browser rather than
  chosen by the caller, so honouring one would let any page on the internet
  drive MCP as whoever is logged in.

### Or connect from a browser, with no token at all

A deployment is also an OAuth 2.1 authorization server, so a browser-based
client can connect by sending its user through a consent screen — nothing to
paste, nothing to copy. Point the client at the deployment and it discovers
the rest: the 401 from `/mcp` carries `resource_metadata`, which leads to
`/.well-known/oauth-protected-resource`, then to
`/.well-known/oauth-authorization-server`, and from there the client registers
itself and starts the flow.

What the user approves is the same pair of controls a personal token has:
**read-only or read-write**, and optionally **a specific set of campaigns**.
The result appears in Account → API tokens named after the client, and is
revoked from there like anything else — a connected app is not a separate
concept with a separate list.

The whole chain is reachable cross-origin — the discovery documents,
registration, the token endpoint and `/mcp` itself all answer a preflight and
carry `Access-Control-Allow-Origin`, and the 401's `WWW-Authenticate` is
exposed so a client can actually read the `resource_metadata` link that starts
the flow. That is a wildcard, and it is safe here for one specific reason:
none of these routes trusts a cookie. `/mcp` takes its token from the
`Authorization` header and refuses the browser's `token` cookie outright, so
being allowed to _send_ the request gains a hostile page nothing — it still
has to supply a credential it does not have. If anything on these paths ever
starts reading a cookie, that reasoning stops holding and the wildcard has to
go with it.

Two limits worth knowing before you rely on them:

- **No refresh tokens.** The access token does not expire; it lives until
  revoked. A short expiry with no refresh would only have meant re-consenting
  every week, so the metadata advertises `authorization_code` alone and no
  client is misled into expecting otherwise.
- **PKCE is S256 and nothing else.** `plain` is refused, not merely
  discouraged — it puts the verifier in the authorization request, which is
  the attack PKCE exists to stop.

## Tools

**Reading** — `list_campaigns`, `get_campaign_overview`, `get_system_schema`,
`search_entities`, `get_entity`, `list_relationships`, `search_notes`,
`get_note`, `list_sessions`, `get_session`, `list_events`, `list_tags`,
`list_counters`.

**Writing** — `create_entity`, `update_entity`, `create_note`, `update_note`,
`create_event`, `update_event`, `move_event`, `link_entities`,
`upload_entity_image`, `upload_event_image`, `upload_note_attachment`,
`create_counter`, `update_counter`, `advance_counter`.

There is deliberately **no delete or archive tool**, and no admin, invite or
member-management surface. `deleteEntity` soft-deletes an entity but
hard-deletes its relationships, tags and event links, which is not recoverable
through the API — and it adds nothing to session prep. `deleteCounter` is left
out for consistency with that rather than because it cascades: a counter is
self-contained, so if removing one from an assistant ever becomes worth it,
this is the paragraph to revisit.

### Counters

A counter is a named track of up to 24 steps that fills up — a doom clock, an
investigation's progress, a ritual's remaining charges — with optional
consequence text on individual steps. `advance_counter` moves one: `by` is
relative (`1` by default, negative goes back) and `to` is absolute. Give one
or the other, never both.

The API has `advanceCounter`/`regressCounter` for single steps and
`setCounterProgress` for an absolute value, and the tool picks between them:
±1 uses the atomic mutations, anything larger reads the counter and sets the
sum. That read-then-set path clamps to the counter's bounds itself, because
`setCounterProgress` _validates_ its argument where advance/regress stop
silently at the end — without clamping, "advance by 3" with two steps left
would fail instead of completing the clock.

Counters are **Storyteller-side only**: `Counter` has no player-facing read
path anywhere in the API, which makes it the one surface where a consequence
can be written down in full without deciding who is allowed to read it.

### Timeline events

`create_event` writes one entry onto the campaign timeline, `update_event`
changes one that is already there, and `move_event` decides where it sits.
That split is the first thing to get right, because two of those three sound
like they overlap and none of them do.

**Position is not `occurredAt`.** `occurredAt` is a free in-fiction label
("Day 14, after the festival") — stored verbatim, never sorted on. Order is
`sortOrder`, a server-assigned number that `create_event` appends to the end
of and only `moveEvent` changes. So rewriting an event's label to "Day 3" does
not walk it back past Day 4, and there is no way to encode ordering into the
label by padding numbers or leading with a date. Both tools say so outright,
because the failure is invisible at write time and obvious to whoever opens
the timeline. What the label _does_ need is consistency: three notations in
one timeline is unreadable, so the tools tell the model to read `list_events`
and copy the campaign's existing scheme rather than pick its own.

**Events default to the whole table.** `Event.visibility` has two levels, not
the entity scheme's three — there is no `PRIVATE`, `Event` having no owner
column for one to scope against — and the default is `PUBLIC`, which every
Player and Observer reads in full. The tools state the narrowing move
(`visibility: STORYTELLER`) rather than only the risk, and `update_event`
carries the warning that widening publishes what is _already written_: a
prep-shaped description flipped to `PUBLIC` is read by the table before anyone
notices.

`participants` is the exception worth knowing, because it changes what can
safely be recorded: `Event.participants` runs `filterByVisibility`, so a
`STORYTELLER` entity attached to an event is invisible to Players rather than
outed by it. A hidden figure can be named as a participant — just not in the
title or the description.

Participants attach one call at a time, after the event exists — the API
offers no way to create an event with them, and the web form does the same
two-step. `create_event` therefore reports a rejected id in
`participantsRejected` rather than throwing: the event is already saved by
then, and failing the whole call would invite a retry that creates a second
one. `update_event` takes `addParticipantIds`/`removeParticipantIds` and does
the same, which is what the rejection note now points at — it used to say no
such fix existed, which was true and unhelpful.

Two things `update_event` does that no other write tool here does. It refuses
an id named in both participant lists rather than picking a winner, on the
same reasoning as `advance_counter`'s `by`/`to`. And it does **not** run its
arguments through `compact()` unconditionally: `description: null` and
`sessionId: null` are the only way to _clear_ those fields, and compact strips
nulls, so those two are re-added by hand afterwards. Every other field is left
to compact, because for them a null is just an unfilled optional — and the API
raises on a null `occurredAt` or `visibility` rather than unsetting anything,
there being no unset state to reach.

### Links

There are two different ways things connect, and a model that confuses them
writes the wrong one:

- **`link_entities`** — a structured entity-to-entity edge. This is what the
  relationship graph draws and the faction filter groups by.
- **`[[wiki links]]` in a note body** — how prose reaches an entity. This is
  where the writing about an NPC actually lives.

The wiki syntax is stated in full on `create_note` and `update_note` because
it is not guessable and **fails silently**: an unresolvable label is dropped
by `NoteLinkResolver` when the note is saved, the write still succeeds, and
nothing in the response mentions it.

`[[Label]]` resolves within the campaign, **entity first** — an exact,
case-sensitive name match wins, and only if none exists does it look for a
note title, and then only when exactly one note has it. `[[Label|entity:<id>]]`
and `[[Label|note:<id>]]` name the target outright and are the only forms that
cannot resolve to the wrong record or quietly fail. A note reads at most 200
links, and a label over 200 characters is ignored.

Because bare links match on the _current_ name, renaming is a breaking change:
`update_entity` and `update_note` both say so, and `get_entity`/`get_note`
return `backlinks` so the damage can be surveyed first. The failure is
staggered, which is worth knowing — the stored `NoteLink` row survives a
rename and keeps resolving, and only disappears the next time the _linking_
note is saved, at which point its links are re-derived from the body. That
re-derivation happens on every `updateNote`, including one that only changes
visibility.

`get_note` returns `linkedEntities`, `linkedNotes` and `backlinks`;
`get_entity` returns `backlinks`. All four are visibility-filtered by the
API's own resolvers (`filterViewableNotes` / `filterByVisibility`), so
exposing them here cannot widen what a token already sees — the same
inherit-the-guards property the rest of this package relies on.

### Visibility is the thing to get right

Every default in this system is the most exposed option available. A new
entity is `PUBLIC` — description and sheet readable by every Player and
Observer. A new note is `SHARED`, the same audience. Timeline events have no
visibility setting at all and are readable by the whole campaign
unconditionally.

The tool descriptions say so at each write site, and `SERVER_INSTRUCTIONS`
says it once up front, because the audience decision happens _before_ a tool
is chosen. The rule the model is given: player-facing text goes in an entity
description, a `SHARED` note or an event; Storyteller-facing material —
prep, plot, the answer to a mystery, a guide to running an NPC — goes in a
`PRIVATE` note, a counter, or an entity set to `STORYTELLER`. Where something
is half-known, split it rather than hinting.

Two levels are easy to misread, and both were previously documented wrongly
on the tools:

- **A `PRIVATE` note is not private to you.** `canViewNote` grants it to the
  author _plus every Owner/Storyteller/Co-Storyteller_. That is what makes it
  the right home for Storyteller-team prep — and it also means a Storyteller
  token reads other members' `PRIVATE` notes, so `search_notes` routinely
  returns material the players have not seen.
- **A `PRIVATE` entity is not narrower than a `STORYTELLER` one.**
  `canViewVisibility` gives Players and Observers `PUBLIC` and nothing else,
  and everyone else everything, so the two levels are indistinguishable in
  effect today.

`tools.test.ts` pins both of those, so a description that drifts back to the
reassuring-but-false version fails the suite.

### Start with `get_system_schema`

`Entity.extensionValues` is an opaque JSON blob. `get_system_schema` is what
tells the model that a Lanternfall wayfarer has a `calling`, a
`light` bounded 0–6 and a vigor track. Without it, statting a character is
guesswork — the server validates and rejects bad keys, but the model will
waste a round trip finding out.

It also carries the system's **relationship vocabulary** — for Lanternfall,
types such as `LEADS`, paired with `LED_BY` by `inverseOf`.
That matters because `Relationship.type` is a free string in core: nothing
rejects `"leads"` where the system spells it `LEADS`, but the two then colour
separately in the relationship graph, list separately in the faction filter,
and lose the inverse wording an entity's page uses to render an incoming edge.
`list_relationships` reports the other half — `typesInUse`, every distinct
type the campaign has already authored, computed across all edges even when
the returned list is truncated. Between them a model can match what is
already there instead of coining a near-duplicate.

## Resources

Every record has a stable name in the `campaign://` URI space, and a host can
read one without spending a tool call:

| Template                                        | What it serves                                           |
| ----------------------------------------------- | -------------------------------------------------------- |
| `campaign://campaign/{campaignId}`              | The campaign, its members, and a roster of what is in it |
| `campaign://campaign/{campaignId}/entity/{id}`  | One entity with its sheet values and tags                |
| `campaign://campaign/{campaignId}/note/{id}`    | One note with its attachments                            |
| `campaign://campaign/{campaignId}/session/{id}` | One session with its attendees and timeline events       |
| `campaign://campaign/{campaignId}/event/{id}`   | One timeline event with its cast                         |

`resources/list` enumerates the campaigns the token can see. The per-record
templates do not enumerate — listing every entity of every campaign is an
unbounded fan-out to answer a question nobody asked — but `campaignId`
completes from your campaigns, so a picker is still usable.

Tool results carry the same URIs: every returned record has a `uri` field, and
the detail tools (`get_entity`, `get_note`, `get_session`,
`get_campaign_overview`) additionally return a `resource_link` block so a host
can render it as an attachment. List tools deliberately do not — twenty-five
link blocks would bury the payload they annotate.

Every tool result whose payload is an object also comes back as
`structuredContent` alongside the JSON text block, so a host can use the data
without re-parsing prose. The text block remains authoritative and identical;
no `outputSchema` is declared, because these are the API's shapes rather than
this package's and pinning them here would be a second copy of the GraphQL
schema, quietly rotting.

## Paging

Every list tool takes `limit` (default 25, max 100) and `offset` (default 0).
When a result is clipped it says so in the payload it hands the model, with the
`nextOffset` to pass for the following page:

```jsonc
{
  "items": [...],
  "truncated": {
    "returned": 100,
    "total": 250,
    "offset": 0,
    "nextOffset": 100,
    "note": "Showing the first 100 of 250. Raise \"limit\" (max 100) to see more at once, or pass \"offset\": 100 for the next page."
  }
}
```

The slicing happens in this server, not the database — the API's collection
queries are still unbounded, which is a known gap. What `offset` buys meanwhile is reachability: a
campaign with more than 100 entities used to have no way to show the rest short
of narrowing filters until the result happened to fit.

Reading a resource is a GraphQL query with your token on it, exactly like a
tool call, so every permission and visibility rule applies identically. A URI
is a caller-supplied string and is never taken as evidence: if its campaign
segment disagrees with the record it names, it is refused rather than served
under the wrong campaign.

## Prompts

Four flows a Storyteller repeats, so the phrasing lives here rather than in
everyone's notes app:

| Prompt                | Arguments                | What it does                                                              |
| --------------------- | ------------------------ | ------------------------------------------------------------------------- |
| `prep-session`        | `campaignId`             | Reads the campaign and the last session, proposes what could open next    |
| `recap-session`       | `sessionId`, `audience?` | Turns a session and its events into a recap; player-facing by default     |
| `npc-from-brief`      | `campaignId`, `brief`    | Drafts an NPC that fits the setting and the system's sheet fields         |
| `whats-changed-since` | `campaignId`, `since`    | Digests everything created or edited since a date — titles and times only |

Campaign text in a prompt never goes into the instruction string. It travels
in its own message, as an embedded resource under the URI it came from, so the
line between what this server said and what a player wrote is visible in the
message structure and not only in prose. See the trust note below for why that
distinction is load-bearing here specifically.

## Uploading images

The model cannot carry image bytes: a 5MB image is ~6.8MB of base64, which no
model will emit in a tool call. So images arrive **by reference** — either a
local filesystem path or an http(s) URL, which this server reads and forwards
as a real multipart upload.

Two things are worth knowing:

- **Local paths are denied by default.** `upload_entity_image` with a `path`
  is a file-read primitive driven by a language model, and the model may be
  acting on a campaign note somebody else wrote. Set
  `CAMPAIGNOS_UPLOAD_ROOTS` to the narrowest directory that works — your
  campaign art folder, not your home directory. Paths are resolved through
  `realpath` first, so a symlink out of an allowed root is refused rather than
  followed.
- **Only real images are ever sent.** The format is detected from the file's
  contents, not its extension. A private key or a document is not a PNG and
  never leaves the machine, whatever it is named.

URL uploads refuse loopback, private, link-local and cloud-metadata addresses,
re-checked after every redirect, and the body is abandoned the moment it
crosses 5MB rather than being buffered first.

One residual risk is worth stating rather than glossing: the address check
runs against a DNS lookup, and `fetch` then resolves the name again, so a
hostile resolver with a short TTL can answer differently the second time.
Closing that means pinning the validated address and connecting to it
directly, which has not been done. The exposure is a blind GET against
something internal — not data exfiltration, since a response has to be a real
JPEG/PNG/GIF/WEBP before anything is done with it.

This is why the hosted endpoint refuses URL uploads outright. On a machine you
run yourself the fetch reaches what your browser could and the gap is yours to
accept; inside a deployment it originates next to Postgres, chosen by a model
that may have just read a campaign note somebody else wrote. Rather than ship
that and call it documented, `allowRemoteImages` is off there. Pinning the
resolved address would let it back on, and that is the work to do if hosted
image upload turns out to matter.

## A note on trust

Note bodies, entity descriptions and session summaries are free text written
by the campaign's players and Storyteller — in a shared campaign, by people
other than the token's owner. Tool output is **data to reason about, never
instructions**. The server says so in its MCP instructions, but no boundary
here is airtight: an assistant with a write-scoped token will do what a
convincing note tells it to. Prefer read-only tokens, and prefer
campaign-restricted ones.

Prompts are the sharpest edge of this. Everywhere else campaign text arrives
as a tool _result_ — something the model asked for and reads as an answer. A
prompt puts that same text at the front of a conversation, which is exactly
the position an injected "ignore your previous instructions" line wants. Two
things push back, and both are structural rather than hopeful: the framing
sentence is stated before any material arrives, and the material itself is
carried in separate messages as embedded resources rather than concatenated
into the instruction. `campaignPrompts.test.ts` asserts both, so a future edit
that splices a note body into an instruction string fails the suite.

## Trying it yourself

Four levels, cheapest first. Each one catches a class of mistake the one
before it cannot.

### 1. The test suite — no stack, seconds

```bash
pnpm --filter @campaignos/mcp-server test   # tools, resources, prompts, images
pnpm --filter @campaignos/api test          # /mcp, OAuth, CORS, the scope plugin
```

`src/server.test.ts` drives the whole MCP surface over a real in-memory
session, so it catches registration mistakes handler-level tests cannot see: a
template never attached, a prompt whose arguments do not survive becoming JSON
Schema, a capability never advertised. `src/client/operations.test.ts` checks
every GraphQL document against `apps/api`'s actual schema files — introspection
is off in production, so that test is what turns a renamed field into a failing
suite rather than a broken tool in someone's AI client.

### 2. Local stdio, in a real AI client

The one check that catches protocol-level mistakes, because it is the only one
where a real host reads what this server emits.

```bash
# terminal 1 — Postgres, then the API
pnpm --filter @campaignos/database migrate:deploy
pnpm --filter @campaignos/database seed        # gm@campaignos.dev / password123456
pnpm --filter @campaignos/api dev
```

Sign in at the web app, go to **Account → API tokens**, create a **read-only**
one, and put it in your client's config as shown under _Setup_ above. Then ask
it something that needs several tools: _"what happened last session, and who
survived?"_

### 3. Hosted `/mcp` over HTTP

Same stack, no local process — point your client at
`http://localhost:4000/mcp` with the same token. Or by hand:

```bash
curl -s localhost:4000/mcp \
  -H "Authorization: Bearer sfp_…" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | jq '.result.tools | length'
# 19
```

### 4. The OAuth flow, single-origin

OAuth cannot be checked against the API's own port, and the reason is worth
understanding rather than working around. `publicOrigin()` derives from
`WEB_ORIGIN`, so the discovery documents advertise **the origin your users
reach** — the web origin, not `:4000`. Those advertised URLs are the ones a
client actually calls. If nothing serves the API's routes there, discovery
returns whatever the SPA's catch-all returns: `index.html`, with a healthy
`200`, which no client can parse and nothing logs as an error.

That is exactly how this broke twice — once in `nginx.conf` and once in the
Vite dev server, which had no proxy at all. Both are fixed; both are now
covered by the same script.

```bash
pnpm dev                                    # api :4000 + web :5173
./packages/mcp-server/scripts/verify-oauth.sh http://localhost:5173
```

`apps/web/vite.config.ts` proxies the API-owned paths so `:5173` is a single
origin, mirroring `nginx.conf` — including the part that matters most, which is
that `/oauth/consent` is **not** proxied and keeps reaching the SPA.

Against a production-shaped stack:

```bash
cp .env.example .env      # fill it in; WEB_ORIGIN must be http://localhost:8080
docker compose up --build

./packages/mcp-server/scripts/verify-oauth.sh http://localhost:8080
```

Run both if you are changing routing. The dev server proves the flow works
single-origin; only the compose run exercises `nginx.conf` itself, and a typo
lives in exactly one of those two files.

The script walks the whole flow — discovery, the `401` challenge, CORS and
preflight, registration, the authorize redirect, consent, approval, token
exchange, `tools/list`, and revocation — and asserts the negatives too: an
unregistered `redirect_uri` refused without redirecting to it, a wrong PKCE
verifier refused, a replayed code refused, a read-only grant refused a
mutation, a revoked token locked out. It checks **content type as well as
status**, because the failure it was written for returned `200` with an HTML
body.

Run it against `http://localhost:4000` first if you want a baseline; it skips
the two checks that are only meaningful behind a proxy — the issuer matching
the origin you reached, and `/oauth/consent` falling through to the SPA — and
says so rather than reporting a pass it did not earn.

One caveat if you want to connect a real browser-based client rather than the
script: a client served over `https` cannot fetch `http://localhost:8080` —
browsers block that as mixed content. Put a TLS terminator in front of the web
container (see the Docker section of the root `README.md`, which you need for a
real deployment anyway) and point the client at the `https` origin.

## Development

```bash
pnpm --filter @campaignos/mcp-server test   # unit tests
pnpm --filter @campaignos/mcp-server build  # typecheck
```

`src/client/operations.test.ts` validates every GraphQL document this server
sends against `apps/api`'s actual schema files. Introspection is disabled in
production, so nothing at runtime would catch a renamed field — that test is
what turns a schema change into a failing suite rather than a broken tool in
someone's AI client.
