import { join } from "path";

import { isProductionMode } from "./runtimeMode";

/**
 * Values that .env.example ships as placeholders. Refused outright, for every
 * required variable, because a length floor does not catch them: the
 * `JWT_SECRET` in .env.example was written to *satisfy* the 32-character
 * check, so `cp .env.example .env && docker compose up` — the documented
 * setup — booted cleanly on a signing key that is a public string in this
 * repository. Anyone who has read the repo could then mint an HS256 token for
 * any user id, including the bootstrapped SysAdmin.
 *
 * Listed exactly as well as matched by pattern below: the pattern happens to
 * cover today's placeholders, but a future .env.example value that doesn't
 * contain the words "change me" would slip past it, and this list is the
 * thing that gets updated alongside the file.
 */
const PLACEHOLDER_VALUES = new Set([
  "change-me",
  "change-me-to-something-at-least-32-chars",
]);

/**
 * Catches the variations an operator produces by hand while editing a copied
 * .env — `changeme`, `change_me`, `change-me-later`, `CHANGEME` — none of
 * which are in the list above.
 */
const PLACEHOLDER_PATTERN = /change[-_]?me/i;

function isPlaceholder(value: string): boolean {
  return PLACEHOLDER_VALUES.has(value) || PLACEHOLDER_PATTERN.test(value);
}

function required(name: string, minLength = 1): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  if (value.length < minLength) {
    throw new Error(
      `Environment variable ${name} must be at least ${minLength} characters.`,
    );
  }

  if (isPlaceholder(value)) {
    throw new Error(
      `Environment variable ${name} is still set to a placeholder value. ` +
        `Set a real value (for JWT_SECRET: openssl rand -base64 48).`,
    );
  }

  return value;
}

/**
 * 32 characters is not a strength test — "aaaa..." passes — but together with
 * the placeholder check in required() it refuses the failure that actually
 * happens, which is shipping with whatever .env.example contains still in
 * place. Every session in the system is only as good as this value.
 */
export const JWT_SECRET = required("JWT_SECRET", 32);
// `||`, not `??`: node's --env-file (what `pnpm dev` uses) turns the empty
// `UPLOADS_DIR=` line .env.example ships into an empty string, and resolving
// "" lands on the working directory itself — apps/api/, where uploads were
// then written next to the source and outside the gitignored uploads/ folder.
export const UPLOADS_DIR =
  process.env.UPLOADS_DIR || join(process.cwd(), "uploads");

/**
 * Validated here purely for the fail-fast boot property every other secret
 * in this file gets — the actual encrypt/decrypt/hash calls live in
 * packages/database's emailCrypto.ts and read process.env directly rather
 * than importing these constants, so that package (used by scripts that
 * never load this file, like the backfill and bootstrap scripts) doesn't
 * pick up a dependency on apps/api's config. Without this, a missing key
 * would surface as a decrypt failure on the first request that needed it —
 * a login, a registration — rather than at startup.
 */
export const EMAIL_ENCRYPTION_KEY = required("EMAIL_ENCRYPTION_KEY", 40);
export const EMAIL_HASH_KEY = required("EMAIL_HASH_KEY", 32);

/**
 * A bare origin — scheme, host and (only if non-default) port, nothing else.
 *
 * Validated rather than taken on trust because the CORS layer downstream
 * branches on the *content* of this string. @whatwg-node/server's useCORS
 * does `corsOptions.origin.includes('*')` — `String.prototype.includes` when
 * the option is a string — and on a match it stops emitting an allowlist and
 * instead reflects whatever Origin the caller sent, while still sending
 * `Access-Control-Allow-Credentials: true`. So `WEB_ORIGIN=*`, or the
 * equally natural `WEB_ORIGIN=https://*.example.com`, quietly converts the
 * allowlist into "any site may make credentialed cross-origin calls to this
 * API on a logged-in user's behalf" — with no error and nothing in the logs.
 *
 * `new URL()` plus a round-trip against `.origin` rejects trailing slashes,
 * paths, comma-joined lists, non-http(s) schemes and redundant default ports
 * (all of which would silently never match a browser's Origin header, since
 * that header is exactly the serialised origin). It does NOT reject wildcards
 * — `new URL("https://*.example.com").origin` round-trips cleanly, `*` being
 * a legal host character — so that case is checked explicitly.
 */
function requiredOrigin(name: string): string {
  const value = required(name);

  if (value.includes("*")) {
    throw new Error(
      `Environment variable ${name} must be a single exact origin; ` +
        `wildcards are not supported and would disable CORS enforcement.`,
    );
  }

  let parsed: URL;

  try {
    parsed = new URL(value);
  } catch {
    throw new Error(
      `Environment variable ${name} must be an absolute origin ` +
        `(e.g. https://app.example.com), got: ${value}`,
    );
  }

  if (parsed.origin !== value) {
    throw new Error(
      `Environment variable ${name} must be a bare origin with no path or ` +
        `trailing slash (e.g. https://app.example.com), got: ${value}`,
    );
  }

  return value;
}

/**
 * Required rather than defaulted, unlike most things here, because its blast
 * radius does not match how quietly it used to fail. It is both the CORS
 * allowlist and the base of every link in every invite, password-reset and
 * email-change message — so a deploy that forgot to set it did not break
 * visibly, it mailed real users links pointing at localhost.
 */
export const WEB_ORIGIN = requiredOrigin("WEB_ORIGIN");

export const RESEND_API_KEY = required("RESEND_API_KEY");
export const RESEND_FROM_EMAIL =
  process.env.RESEND_FROM_EMAIL ?? "no-reply@example.com";

function numberWithDefault(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

// Optional with defaults, never required(): every required var here is a
// fail-fast boot dependency for the whole stack, and throttle tuning has no
// business being able to stop the API from starting.
export const AUTH_RATE_LIMIT = numberWithDefault("AUTH_RATE_LIMIT", 10);
export const AUTH_RATE_WINDOW_MS = numberWithDefault(
  "AUTH_RATE_WINDOW_MS",
  15 * 60 * 1000,
);

// The budget for login attempts against one email address across *all*
// sources, on the same window as AUTH_RATE_LIMIT. Much higher than it, and
// deliberately so: an address-keyed counter that any caller can spend is a
// denial-of-service handle on the account it names, so the tight limit is
// applied per (ip, email) pair and this one exists only to bound a
// distributed run — which no single-source bucket can see. It has to sit far
// above what honest traffic for one account behind several IPs (phone,
// laptop, office NAT) could produce, or it becomes the lockout it replaced.
export const AUTH_EMAIL_RATE_LIMIT = numberWithDefault(
  "AUTH_EMAIL_RATE_LIMIT",
  100,
);

// Short on purpose: a per-account lock lets anyone who knows an address deny
// its owner service, so it stays an inconvenience rather than a lockout. The
// IP-keyed limiter above is the primary control.
export const LOCKOUT_ATTEMPTS = numberWithDefault("LOGIN_LOCKOUT_ATTEMPTS", 10);
export const LOCKOUT_MS = numberWithDefault("LOGIN_LOCKOUT_MS", 15 * 60 * 1000);

// Anything that makes the API send mail on a caller's say-so. Tighter than
// AUTH_RATE_LIMIT and over a much longer window because the cost of each
// call lands on someone else: an arbitrary address gets the message, and the
// Resend bill grows either way. Nobody legitimately invites five people to
// the same campaign, or changes their own address, more than a handful of
// times an hour.
export const EMAIL_RATE_LIMIT = numberWithDefault("EMAIL_RATE_LIMIT", 5);
export const EMAIL_RATE_WINDOW_MS = numberWithDefault(
  "EMAIL_RATE_WINDOW_MS",
  60 * 60 * 1000,
);

// Minting an API token is silent — unlike an invite or a password reset,
// nothing lands in the owner's inbox to tell them it happened — and what it
// produces outlives the session that produced it. That combination is what a
// borrowed cookie wants: quietly leave behind a credential that survives the
// password change the real owner makes once they notice. Nobody legitimately
// sets up more than a handful of clients in an hour.
export const API_TOKEN_RATE_LIMIT = numberWithDefault(
  "API_TOKEN_RATE_LIMIT",
  10,
);
export const API_TOKEN_RATE_WINDOW_MS = numberWithDefault(
  "API_TOKEN_RATE_WINDOW_MS",
  60 * 60 * 1000,
);

// The /mcp endpoint, keyed on the caller's IP. Unlike every other limit here
// this one is not really about the authenticated flows behind it — those keep
// their own budgets — it is about what an unauthenticated caller can make the
// process do before it has proven anything: parse a JSON-RPC body, build a
// server, verify a token against the database. Generous enough that an
// assistant working through a session's prep never notices, which is a few
// hundred calls at most.
export const MCP_RATE_LIMIT = numberWithDefault("MCP_RATE_LIMIT", 600);
export const MCP_RATE_WINDOW_MS = numberWithDefault(
  "MCP_RATE_WINDOW_MS",
  15 * 60 * 1000,
);

// The OAuth endpoints, keyed on IP. Registration is open by design (RFC 7591
// self-registration is the whole point), so it needs a budget: without one,
// anyone can fill the client table for free. The token endpoint is here for
// the same reason — it is unauthenticated and does a database lookup per
// call. Metadata is exempt, being static and legitimately fetched on every
// connection.
export const OAUTH_RATE_LIMIT = numberWithDefault("OAUTH_RATE_LIMIT", 60);
export const OAUTH_RATE_WINDOW_MS = numberWithDefault(
  "OAUTH_RATE_WINDOW_MS",
  15 * 60 * 1000,
);

// Uploads are capped at 5MB each and land on a docker volume that nothing
// prunes, so the limit here is about disk rather than CPU.
export const UPLOAD_RATE_LIMIT = numberWithDefault("UPLOAD_RATE_LIMIT", 60);
export const UPLOAD_RATE_WINDOW_MS = numberWithDefault(
  "UPLOAD_RATE_WINDOW_MS",
  60 * 60 * 1000,
);

// Cloning a campaign/scenario duplicates every row and copies every file of
// the source in one call — far heavier than a single write, so it gets its
// own (much tighter) budget than ordinary mutations. Deliberately low: a
// human building campaigns from presets does this a handful of times an
// hour, not hundreds.
export const CLONE_RATE_LIMIT = numberWithDefault("CLONE_RATE_LIMIT", 20);
export const CLONE_RATE_WINDOW_MS = numberWithDefault(
  "CLONE_RATE_WINDOW_MS",
  60 * 60 * 1000,
);

// rollDice was the first pub/sub publisher an ordinary PLAYER could drive at
// will (sendChatMessage below is the other), and it was the only mutation of
// any weight with no bucket at all. Each call
// costs one small insert here but fans out to an execution *per subscriber* on
// the campaignDiceRolled channel, so its real cost is multiplied by however
// many streams are open — which is exactly the amplifier
// MAX_SUBSCRIPTION_EVENT_UNITS above caps the other half of. Throttling the
// source as well bounds the product rather than just one factor.
//
// 60 a minute is far above human play — a frantic combat round is a handful of
// rolls, and the UI needs a click per roll — while stopping a scripted loop
// from turning one account into a fan-out engine. Keyed on user and IP like
// uploads and clones, so neither a single account nor a shared NAT can spend
// the other's budget.
export const DICE_ROLL_RATE_LIMIT = numberWithDefault(
  "DICE_ROLL_RATE_LIMIT",
  60,
);
export const DICE_ROLL_RATE_WINDOW_MS = numberWithDefault(
  "DICE_ROLL_RATE_WINDOW_MS",
  60 * 1000,
);

// The second player-drivable publisher, and a worse amplifier than rollDice
// on the one axis that matters: a roll's payload is bounded by the dice
// expression, while a message carries up to 2000 characters of caller-chosen
// text to every open stream. Same user+IP keying and window as dice.
//
// 30 a minute is roughly a message every two seconds sustained, which is
// faster than anyone types at a table and still leaves a burst of table-talk
// unthrottled. A client hitting this is looping, not talking.
export const CHAT_MESSAGE_RATE_LIMIT = numberWithDefault(
  "CHAT_MESSAGE_RATE_LIMIT",
  30,
);
export const CHAT_MESSAGE_RATE_WINDOW_MS = numberWithDefault(
  "CHAT_MESSAGE_RATE_WINDOW_MS",
  60 * 1000,
);

// Every operation apps/web actually sends is 5 levels or shallower, so this
// leaves better than 2x headroom while still cutting off the cyclic
// amplification the schema allows (Entity -> relationships -> Entity, ...).
// Raise it if a legitimate query ever legitimately needs more.
export const MAX_QUERY_DEPTH = numberWithDefault("MAX_QUERY_DEPTH", 12);

// Depth is not the only axis of abuse. A query can stay shallow and still fan
// out without bound by spamming aliases — `{ a0: campaigns{id} a1:
// campaigns{id} ... }` never nests past two levels but issues one Prisma
// query per alias. This caps the total number of selected fields (fragments
// expanded, aliases counted, introspection exempt) so breadth is bounded the
// same way depth is. apps/web's largest real operation selects well under 200
// fields, so 500 leaves comfortable headroom. Raise it if one ever needs more.
export const MAX_QUERY_COST = numberWithDefault("MAX_QUERY_COST", 500);

// Depth and cost above both measure the *document*; neither measures the work
// executing it does, and the gap between the two is multiplicative. `Note`
// re-enters itself through `backlinks`/`linkedNotes` (and through
// `linkedEntities -> Entity.backlinks`), so `{ notes { backlinks { backlinks
// { ... } } } }` nested ten deep is depth 12 and cost 12 — inside both caps —
// while asking for one resolver call per *path* through a graph of
// mutually-linked notes. Twenty notes each linking the other twenty is 20^10
// calls from one request. Nothing above prices that, because both rules count
// syntax and the amplification only exists in the data.
//
// So this caps the execution itself: one unit per object-returning field
// resolved plus one per object it yields (see graphql/executionBudget.ts).
// Leaf fields are free — they materialize nothing to recurse from.
//
// 250k is far above anything apps/web sends. Its heaviest operation is Notes,
// which asks for three link lists per note; against a campaign sitting on the
// 500-row list cap with twenty links on every note that is ~32k units, and
// even at sixty links a note — beyond any real campaign — ~92k. Entities is
// ~11k at the same cap, Relationships ~2.5k, and against actual campaign data
// all of them are in the hundreds. The cyclic query above, by contrast,
// crosses 250k after four levels of fan-out — a few hundred milliseconds of
// work, refused, instead of an OOM. Raise it if a legitimate query ever
// legitimately needs more.
export const MAX_EXECUTION_UNITS = numberWithDefault(
  "MAX_EXECUTION_UNITS",
  250_000,
);

// The same ceiling for one *subscription event*, which is a separate and much
// smaller thing than a request.
//
// Every published event is its own execution against the connection's context,
// so the budget is reset per event (graphql/executionBudget.ts) — otherwise a
// stream that stayed open long enough would be killed for the crime of being
// long-lived. Resetting to MAX_EXECUTION_UNITS, though, makes that ceiling a
// *per-event* allowance with nothing bounding events: a PLAYER may hold
// MAX_SUBSCRIPTIONS_PER_USER streams open, each selecting a payload the depth
// and cost rules happily pass, and then drive the publisher himself — one
// rollDice call would buy 20 x 250,000 budgeted resolver invocations. The
// document caps cannot see that either, for the same reason they cannot see
// the cyclic query above: the amplification lives in the data.
//
// 1,000 is picked from what a real subscription payload costs. Priced against
// apps/web/src/graphql, the heaviest of the five subscription documents is
// OnCampaignDiceRolled: the root DiceRoll, plus `session`, `roller`,
// `roller.user`, `entity` and `groups` — one unit each, and one more per group,
// which DiceRoll.ts caps at 10. Seventeen units, worst case. The other four
// (OnEntityWindowForceOpened, OnPluginStateChanged, OnSoundscapeChanged,
// OnForceSyncViewport) are 1-2 units each. So this leaves ~60x headroom for the
// real payloads while cutting the amplifier down to at most
// MAX_SUBSCRIPTIONS_PER_USER x 1,000 units per event — comparable to one
// ordinary query, not a million of them. Raise it if a subscription payload
// ever legitimately needs more; do not raise it to MAX_EXECUTION_UNITS.
export const MAX_SUBSCRIPTION_EVENT_UNITS = numberWithDefault(
  "MAX_SUBSCRIPTION_EVENT_UNITS",
  1_000,
);

// A single account opening unbounded long-lived subscriptions can exhaust
// connection slots and memory regardless of any per-request rate limit:
// AUTH/EMAIL/UPLOAD limits above cap request *rate*, none of them caps
// concurrent *open streams*, which each hold a pub/sub listener and a
// subscription context for as long as the client stays connected. This caps how
// many subscriptions one user may hold open at once across all channels.
//
// 60, not the 20 this used to be, because 20 did not fit one user. The comment
// here claimed "only a handful per active campaign view" and named `media sync`,
// which no longer exists; counted properly, a campaign desktop opens **ten**
// always — campaignDataChanged, chat and its revisions channel, dice, timers,
// the soundscape, plugin state, and the three force-open channels — plus
// forceSyncViewport with Maps open. So two tabs, or a laptop and a phone, sat
// at or over the old cap in ordinary play.
//
// What made that worse than a round number being wrong: exceeding it is a
// per-operation TOO_MANY_REQUESTS, which graphql-ws delivers as an operation
// error and does not retry, so the channel is simply dead until the component
// remounts. The user's symptom is a window that never updates, with nothing
// said. And it bites hardest on reconnection — slots are freed by the socket's
// `close` (graphql/websocket.ts), so a half-open connection holds all ten of
// them until the server's keepalive reaps it, while the replacement connection
// is already asking for ten more.
//
// The ceiling this sets on subscription-event amplification (see
// MAX_SUBSCRIPTION_EVENT_UNITS above) moves with it, from 20 x 1,000 to
// 60 x 1,000 units per published event — still well under the 250,000 a single
// ordinary request may spend, so the argument that comment makes survives the
// change. Deliberately still counted per user rather than per connection:
// nothing caps sockets per user, so per-connection would weaken the guard
// rather than retune it.
export const MAX_SUBSCRIPTIONS_PER_USER = numberWithDefault(
  "MAX_SUBSCRIPTIONS_PER_USER",
  60,
);

/**
 * Which pub/sub implementation backs GraphQL subscriptions.
 *
 * `memory` is graphql-yoga's in-process pub/sub: zero setup, and correct for
 * exactly one API instance. `postgres` is `LISTEN`/`NOTIFY` over the database
 * this deployment already runs, which is what makes a second instance
 * possible — with `memory`, two instances are two halves of a table that
 * cannot hear each other, and for chat that is data loss rather than a
 * degraded experience.
 *
 * Defaults to `memory` so local dev and the test suite need no extra wiring,
 * and so the switch is reversible without a code change if the Postgres path
 * misbehaves under load.
 */
export const PUBSUB_DRIVER = parsePubSubDriver(
  process.env.PUBSUB_DRIVER,
  process.env.DATABASE_URL,
);

/**
 * Refuses a value it does not recognise rather than quietly falling back to
 * `memory`. The fallback was the dangerous half: `PUBSUB_DRIVER=postgress`, or
 * `Postgres`, booted two replicas on two private in-memory buses, and members
 * connected to different instances simply stopped hearing each other's chat
 * and live updates — with nothing in the logs. Unset or empty still means
 * `memory`.
 */
export function parsePubSubDriver(
  raw: string | undefined,
  databaseUrl: string | undefined,
): "memory" | "postgres" {
  const value = (raw ?? "").trim();

  if (value === "" || value === "memory") {
    return "memory";
  }

  if (value !== "postgres") {
    throw new Error(
      `Environment variable PUBSUB_DRIVER must be "memory" or "postgres", got: ${value}`,
    );
  }

  // pg falls back to localhost for an empty connection string, so a missing
  // URL would surface as a connection error far from its cause.
  if (!databaseUrl) {
    throw new Error("PUBSUB_DRIVER=postgres requires DATABASE_URL to be set.");
  }

  return "postgres";
}

/**
 * Production hardening switch. Read from NODE_ENV rather than its own
 * variable because cookies.ts keys the Secure cookie attribute off the same
 * thing — a second flag would let the two disagree about which mode the
 * process is in. On unless NODE_ENV is explicitly `development` or `test`;
 * see runtimeMode.ts.
 */
export const IS_PRODUCTION = isProductionMode();

/**
 * Whether a reverse proxy in front of the API is appending X-Forwarded-For.
 *
 * Off unless explicitly enabled, because the safe default is the one that
 * cannot be spoofed: with no proxy, the socket address is the truth, and
 * honouring a client-supplied header instead would hand every IP-keyed rate
 * limit a free bypass. docker-compose sets it for the api service, which
 * does sit behind nginx.
 */
export const TRUST_PROXY = process.env.TRUST_PROXY === "true";
