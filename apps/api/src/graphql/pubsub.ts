import { createBoundedStream, deliverToAll } from "./pubsub/boundedStream";

import { PUBSUB_DRIVER } from "../config/env";
import { PostgresPubSub } from "./pubsub/PostgresPubSub";
import type {
  CampaignTimer,
  ChatMessage,
  DiceRoll,
  Entity,
  // Aliased because a bare `Event` in this file would read as the DOM global
  // to anyone skimming — the events module's own resolvers alias it the same
  // way for the same reason.
  Event as CampaignEvent,
  SoundscapeChannel,
} from "@campaignos/domain";

/**
 * Payload emitted on the `entityWindowForceOpened` channel (KAN-132 —
 * Storyteller force-opens an entity window on targeted players' screens).
 *
 * `entity` is the fully resolved domain `Entity`, published as-is by the
 * `forceOpenEntityWindow` mutation resolver — the same object the normal
 * `entity`/`entities` queries return, deliberately WITHOUT running it
 * through `canViewVisibility`/`filterByVisibility` first (see the mutation
 * resolver for why: a Storyteller force-revealing a PRIVATE/STORYTELLER
 * entity to a player is the entire point of this feature). Carrying the
 * resolved entity directly on the payload — rather than just an
 * `entityId` — is what makes that bypass actually reach the client: a
 * subscriber re-fetching via the normal `entity(id)` query would be
 * correctly rejected by the visibility filter, silently defeating the
 * feature.
 *
 * `targetUserIds` is the fully-resolved set of recipient user ids (already
 * expanded from `allPlayers`/`userIds` at publish time) — the subscription
 * resolver filters delivery per-subscriber against this list so the
 * channel never broadcasts entity data to a non-targeted player.
 */
export interface EntityWindowForceOpenedPayload {
  entity: Entity;
  targetUserIds: string[];
}

/**
 * Payload emitted on the `eventWindowForceOpened` channel (a Storyteller
 * force-opens a timeline event's window on targeted players' screens).
 *
 * Read this against `EntityWindowForceOpenedPayload` above, because it is the
 * exact inverse on the one point that matters: this channel carries NO
 * visibility bypass. The entity version has to publish the resolved entity
 * because `EntityWindow` renders from a prop, so the payload itself is the
 * only way a STORYTELLER/PRIVATE entity can reach a player. `EventWindow`
 * takes only an `eventId` and re-fetches through the normal `event(id)`
 * query, which would correctly reject a Player on a STORYTELLER event — so a
 * bypass here would just open a window reading "you can no longer view this".
 * The `forceOpenEventWindow` mutation therefore *persists* the event as
 * PUBLIC before publishing (publish-then-push), and the subscription
 * resolver still runs `canViewEventVisibility` as an assertion that the
 * ordering held.
 *
 * `event` is carried on the payload only to save every subscriber a lookup
 * for the title the window opens under — not to smuggle anything past a
 * filter.
 *
 * `targetUserIds` is the resolved recipient set, filtered per-subscriber by
 * the subscription resolver. Note what it does and does not mean here: it
 * chooses who gets a *window opened*, not who may *read* the event. By the
 * time this is published every campaign member can read it.
 */
export interface EventWindowForceOpenedPayload {
  event: CampaignEvent;
  targetUserIds: string[];
}

/**
 * Payload emitted on the `imageWindowForceOpened` channel (a Storyteller
 * shows the party a picture without saying whose it is).
 *
 * The third force-open channel and the only ephemeral one — nothing is
 * written, so unlike the entity and event channels there is no aggregate to
 * carry and no repository to re-load it from. It travels as plain data, which
 * is also what lets its Postgres codec be a passthrough.
 *
 * `image.url` is a `/shared-images/<token>` path, deliberately not the
 * `/uploads/<ownerId>/…` one. Read that against
 * `EntityWindowForceOpenedPayload`, because it is a different kind of
 * withholding: the entity channel bypasses a *read filter* to show a player
 * something they could not otherwise fetch, while this one hides a *path* to
 * a file they always could. Nothing here is a visibility bypass — the source
 * record's visibility is untouched and unconsulted.
 *
 * `targetUserIds` is the resolved recipient set, filtered per-subscriber by
 * the subscription resolver.
 */
export interface SharedImagePayload {
  campaignId: string;
  image: { id: string; url: string; caption: string | null };
  targetUserIds: string[];
}

/**
 * Position portion of a `forceSyncViewport` payload — mirrors
 * `apps/web`'s `MapPosition`/`MapViewport` shape (KAN-130) so the frontend
 * hook this feeds (KAN-131) can pass the payload straight through.
 */
export interface ForceSyncViewportPosition {
  lat: number;
  lng: number;
}

/**
 * Payload emitted on the `forceSyncViewport` channel (KAN-129) whenever a
 * Storyteller force-syncs their live map viewport to one or more players.
 * `targetUserIds` is the resolved set of userIds this event is addressed to
 * — it never reaches the GraphQL client (see the `Subscription.ts`
 * resolver's `resolve`), it exists purely so the subscription resolver can
 * filter delivery per-subscriber: the pub/sub channel itself is scoped only
 * to `campaignId`, so without this the DM's live coordinates would reach
 * every campaign member's subscription, not just the intended targets.
 */
export interface ForceSyncViewportPayload {
  campaignId: string;
  mapId: string;
  center: ForceSyncViewportPosition;
  zoom: number;
  broadcasterId: string;
  targetUserIds: string[];
}

/**
 * Payload emitted on the `campaignDiceRolled` channel (KAN-134/KAN-138)
 * whenever any roll is logged in a campaign — tied to a session or not.
 * Scoped by campaignId rather than sessionId: `DiceRollsWindow` shows one
 * continuous aggregated feed across every session (KAN-142), so delivery
 * needs to reach every campaign member watching that feed, not just the
 * subscribers to one session. A `PRIVATE` session's rolls still need to stay
 * hidden from non-attendees, so the `campaignDiceRolled` resolver's
 * `resolve` (not `subscribe`) re-checks `SessionAccess.canViewSession` per
 * event per subscriber and returns null to filter it out — same pattern as
 * `ForceSyncViewportPayload`'s `targetUserIds` filtering, just computed
 * on the fly instead of carried on the payload, since it depends on each
 * subscriber's own role/attendee status rather than a fixed recipient list.
 */
export interface DiceRolledPayload {
  diceRoll: DiceRoll;
}

/**
 * Payload emitted on the `pluginStateChanged` channel (KAN-197) whenever
 * ANY plugin's shared per-campaign state slot changes — e.g. Lanternfall's combat
 * encounter started, acted on, or ended, but genuinely generic: apps/api
 * never inspects `state`, it's an opaque JSON string (or null, meaning the
 * slot was just cleared) a plugin's own PluginStateHandler produced. Scoped
 * by `${campaignId}:${pluginId}:${key}` (see the Subscription resolver) so
 * a future second plugin's own state slot doesn't cross-deliver into this
 * one's subscribers. Every campaign member watching gets every change to a
 * slot they're subscribed to — deliberately public table-state, not a
 * targeted broadcast like forceSyncViewport.
 */
export interface PluginStateChangedPayload {
  campaignId: string;
  pluginId: string;
  key: string;
  state: string | null;
  /**
   * Set when the payload arrived by reference (the Postgres driver's codec
   * carries only the slot's scope): `state` is then not the published value,
   * and the subscription resolver re-loads it from the handler. A plugin's
   * state has no fixed size — a 20-combatant fight is past NOTIFY's 8000
   * bytes — so it cannot travel by value through a bus with a ceiling.
   */
  stateByReference?: true;
}

/**
 * Payload emitted on the `campaignTimerChanged` channel whenever a campaign
 * timer is created, retargeted, started, paused, reset, advanced or deleted.
 *
 * State transitions only — a *running* timer publishes nothing. That's the
 * whole point of the feature's time model: a timer persists when its current
 * run started, not how far along it is, so every subscriber derives the live
 * reading locally and the channel stays silent between actions.
 *
 * `timer` is the resolved domain object, or null for a deletion. Unlike
 * `forceSyncViewport`, there is no `targetUserIds` here: who may
 * receive a timer depends on the *receiver's* role against the timer's own
 * `visibleToPlayers`, not on a recipient list the publisher chose — so the
 * filter is computed per subscriber in the Subscription resolver, the way
 * `campaignDiceRolled` handles session visibility.
 */
export interface CampaignTimerChangedPayload {
  campaignId: string;
  timerId: string;
  timer: CampaignTimer | null;
  /**
   * Whether players could see this timer BEFORE the change (false for a
   * create). The resolver tells a player a timer is gone only if they could
   * see it; otherwise every touch of a hidden timer reached them as a
   * DELETED event — its id, and a record of when the Storyteller used it.
   */
  wasVisibleToPlayers: boolean;
}

/**
 * Who a change may be disclosed *by id* to, decided at publish time from the
 * changed row itself.
 *
 * This is not the authorization boundary — every client still re-reads through
 * the ordinary, visibility-filtered queries, so a subscriber learns nothing
 * from a ping it could not already have asked for. What it prevents is the one
 * thing the ping itself could give away: the *id* of a row a Player may not
 * read. See changeBroadcast.ts for how it is derived and
 * modules/liveUpdates for where it is applied.
 *
 * `EVERYONE` covers both "this row is party-visible" and "this kind of row has
 * no visibility concept at all" (a map, a membership) — the two are the same
 * decision here, and separating them would only invite a caller to treat one
 * as more secret than it is.
 */
export type ChangeAudience =
  | { kind: "EVERYONE" }
  | { kind: "STORYTELLERS" }
  | { kind: "TARGETED"; recipientIds: string[] };

/**
 * The kinds of campaign data a `campaignDataChanged` ping can be about. One
 * value per *surface a client re-reads*, not one per table: attachments travel
 * as `NOTE` and tags as `ENTITY`, because a window holding a note is what has
 * to notice the attachment.
 */
export type CampaignDataResource =
  | "ENTITY"
  | "NOTE"
  | "EVENT"
  | "COUNTER"
  | "RELATIONSHIP"
  | "SESSION"
  | "MEMBER"
  | "INVITE"
  | "MAP"
  | "SHEET_CHANGE_REQUEST"
  | "CAMPAIGN";

export type CampaignDataAction = "CREATED" | "UPDATED" | "DELETED";

/**
 * Payload emitted on the `campaignDataChanged` channel after any mutation that
 * changes a campaign's world data — an entity edited, a note filed, a clock
 * ticked, a member's role changed.
 *
 * Deliberately a *ping*, not the row. Every other channel in this file pushes
 * the thing that changed, because each one serves a single surface whose shape
 * is known: a timer, a mix, a message. This one serves eleven, and pushing
 * eleven shapes would mean eleven codecs, eleven per-subscriber visibility
 * filters, and eleven more of the browser's per-origin connection budget (the
 * cost `CountersWindow` weighed and declined). Carrying only "what kind of
 * thing changed, and which one" costs one channel for all of them, and the
 * re-read that follows goes through the ordinary queries — so the answer a
 * client renders is filtered by exactly the guards that would have filtered a
 * page load. Nothing here can leak what a query would refuse.
 *
 * That is also why `id` is nullable and why a null must never be read as "no
 * change": it means "something of this kind changed and you are not being told
 * which", either because the mutation touched a set rather than a row, or
 * because `audience` says this subscriber may not know the id. A client that
 * treats a null id as "refresh this kind" is correct in both cases.
 *
 * `actorUserId` is the member who caused the change, so a client can recognise
 * the echo of its own mutation. Advisory only — nothing depends on it.
 */
export interface CampaignDataChangedPayload {
  campaignId: string;
  resource: CampaignDataResource;
  action: CampaignDataAction;
  id: string | null;
  audience: ChangeAudience;
  actorUserId: string | null;
}

/**
 * Map of pub/sub channel name to a `[scopeId, payload]` tuple. Using the
 * `[scopeId, payload]` shape (rather than baking the scope into the channel
 * name as a string) lets both drivers filter delivery by
 * id natively: `pubSub.subscribe("soundscapeChanged", campaignId)` only
 * receives events published via `pubSub.publish("soundscapeChanged",
 * campaignId, payload)`
 * for that same campaign. This is how "scoped per campaign" is enforced for
 * every channel added here.
 *
 * Scoping is delivery, not authorization: it decides which subscribers a
 * payload reaches, not whether they are still allowed to receive it. A
 * subscription's context is a connect-time snapshot, so each channel's
 * `resolve` re-checks the subscriber per event — see
 * graphql/subscriptionAuth.ts.
 */
/**
 * Payload emitted on the `campaignChatMessage` channel whenever a message is
 * posted to a campaign's party chat.
 *
 * Scoped by campaignId, like `campaignDiceRolled`, and carrying no
 * `targetUserIds`: every message on this channel today is party-visible, so
 * who may receive one depends on whether the *subscriber* is still a member,
 * not on a recipient list the publisher chose. That check is therefore
 * computed per subscriber in the Subscription resolver rather than carried
 * here — the same shape `campaignTimerChanged` uses, and the shape a later
 * Storyteller-only/whisper visibility will extend rather than replace.
 *
 * Worth stating plainly because chat is the first channel where it matters:
 * this pub/sub is in-memory and per-process (see below), and it has no
 * replay. A dropped map viewport sync is invisible; a dropped message is not.
 * That is why `campaignChatMessagesSince` exists on the query side, and why
 * a second API instance needs a distributed event target before it can serve
 * chat correctly.
 */
export interface ChatMessagePostedPayload {
  chatMessage: ChatMessage;
}

/**
 * Emitted on `campaignChatMessageChanged` when a message already sent is
 * corrected or retracted.
 *
 * Its own channel rather than a second kind of event on `campaignChatMessage`,
 * because a subscriber does something structurally different with it: that
 * channel appends, this one replaces a row the client already holds. Chat
 * cannot take `soundscapeChanged`'s route of re-sending the whole set — the
 * feed is unbounded — so the unit is one message, reconciled by id.
 *
 * A retraction travels as the tombstone rather than as an id plus a flag. That
 * keeps the payload identical in shape to an edit, and it is what lets the
 * per-subscriber `canViewChatMessage` filter run on this channel at all: the
 * tombstone still carries the visibility and recipients the original was
 * addressed with, so news that a whisper was deleted reaches exactly the
 * people who could read the whisper.
 */
export interface ChatMessageChangedPayload {
  chatMessage: ChatMessage;
}

/**
 * Emitted whenever a campaign's mix changes in any way — a channel added,
 * removed, played, paused, seeked, re-levelled, or the whole thing cleared.
 *
 * Deliberately carries the WHOLE mix rather than the one channel that
 * changed. A removal or a clear is a statement about the set, not about a
 * member of it, so a per-channel event would need a second shape for
 * "and this one is gone" and a client would have to reassemble the set from
 * a stream of deltas it might have joined halfway through. Sending the set
 * makes every event self-contained and the client's reconcile idempotent: a
 * duplicate or an out-of-order delivery converges on the same mix.
 */
export interface SoundscapeChangedPayload {
  campaignId: string;
  channels: SoundscapeChannel[];
}

/**
 * Emitted when someone's access to live updates ended *now*, rather than at
 * whatever moment their stream next has something to deliver: a credential
 * revoked (logout elsewhere, password change or reset, email change, ban,
 * account deletion, API token revocation), a membership removed, or a whole
 * campaign archived.
 *
 * Not a GraphQL subscription. The transport itself listens (websocket.ts and
 * liveOperations.ts) and acts on the sockets it holds for that user or
 * campaign, which is why it travels through the pub/sub at all: under the
 * Postgres driver the socket to close may belong to another instance.
 *
 * Carries ids and nothing else. The receiver re-checks the credential or the
 * membership against the database before it acts, so a stale or duplicated
 * event can at worst cost a query, never a wrongly-closed socket.
 */
export type AccessRevokedPayload =
  | { kind: "SESSION"; userId: string }
  | {
      kind: "MEMBERSHIP";
      userId: string;
      campaignId: string;
      /** Removed by a manager, or left of their own accord (another tab). */
      reason: "REMOVED" | "LEFT";
    }
  | { kind: "CAMPAIGN"; campaignId: string; reason: "ARCHIVED" };

export type PubSubChannels = {
  accessRevoked: [string, AccessRevokedPayload];
  entityWindowForceOpened: [string, EntityWindowForceOpenedPayload];
  eventWindowForceOpened: [string, EventWindowForceOpenedPayload];
  imageWindowForceOpened: [string, SharedImagePayload];
  forceSyncViewport: [string, ForceSyncViewportPayload];
  campaignDiceRolled: [string, DiceRolledPayload];
  campaignChatMessage: [string, ChatMessagePostedPayload];
  campaignChatMessageChanged: [string, ChatMessageChangedPayload];
  pluginStateChanged: [string, PluginStateChangedPayload];
  campaignTimerChanged: [string, CampaignTimerChangedPayload];
  soundscapeChanged: [string, SoundscapeChangedPayload];
  campaignDataChanged: [string, CampaignDataChangedPayload];
};

/**
 * The process's pub/sub, chosen by `PUBSUB_DRIVER`.
 *
 * `memory` is graphql-yoga's in-process implementation — what KAN-127 shipped,
 * and correct as long as exactly one API instance is running. `postgres`
 * routes the same channels through `LISTEN`/`NOTIFY` so several instances
 * share one bus; see graphql/pubsub/PostgresPubSub.ts, and note that the two
 * differ in one visible way beyond reach: the Postgres driver has to encode
 * payloads, so persisted aggregates travel as ids and are re-loaded by the
 * receiver (graphql/pubsub/channelCodecs.ts).
 *
 * Nothing outside this file names either implementation. Every publisher and
 * subscriber in the codebase is typed against `PubSub`, which is what makes
 * the swap a configuration change rather than a migration.
 */
/**
 * Per-stream cap on queued events for the in-process driver. Same bound and
 * same policy as the Postgres driver's: a subscriber that falls this far
 * behind has its stream ended (see pubsub/boundedStream.ts), which closes its
 * socket retryably so the client reconnects and re-reads.
 */
export const MEMORY_MAX_QUEUED_EVENTS = 1000;

/**
 * The in-process pub/sub: correct for exactly one API instance.
 *
 * It used to be graphql-yoga's `createPubSub`, and that is worth knowing
 * before reaching for it again. Yoga's subscribe is an unbuffered repeater
 * that allows 1024 pending pushes; the 1025th `publish` throws
 * `RepeaterOverflowError` from inside an EventTarget listener, which Node
 * re-throws as an uncaught exception — so one subscriber that stopped reading
 * (a half-open socket during a burst of mutations) took the whole API process
 * down for every user. Here a publish never throws: each subscriber has its
 * own bounded queue, and the one that overflows is ended on its own.
 */
export function createMemoryPubSub(
  maxQueued: number = MEMORY_MAX_QUEUED_EVENTS,
): PubSub {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();

  const add = (key: string, listener: (payload: unknown) => void) => {
    let set = listeners.get(key);
    if (!set) {
      set = new Set();
      listeners.set(key, set);
    }
    set.add(listener);
  };
  const remove = (key: string, listener: (payload: unknown) => void) => {
    const set = listeners.get(key);
    if (!set) {
      return;
    }
    set.delete(listener);
    if (set.size === 0) {
      listeners.delete(key);
    }
  };

  return {
    onResync: () => () => {},
    close: async () => {},
    publish: (channel, scopeId, payload) => {
      const key = `${channel}:${scopeId}`;
      const set = listeners.get(key);
      if (set) {
        deliverToAll(set, payload as unknown, key);
      }
    },
    subscribe: <Channel extends keyof PubSubChannels>(
      channel: Channel,
      scopeId: PubSubChannels[Channel][0],
    ): AsyncIterable<PubSubChannels[Channel][1]> => {
      const key = `${channel}:${scopeId}`;
      type Item = PubSubChannels[Channel][1];
      return {
        [Symbol.asyncIterator]: () =>
          createBoundedStream<unknown, Item>({
            key,
            maxQueued,
            register: (push) => add(key, push),
            unregister: (push) => remove(key, push),
            decode: (raw) => raw as Item,
          }),
      };
    },
  };
}

export const pubSub: PubSub =
  PUBSUB_DRIVER === "postgres"
    ? new PostgresPubSub(process.env.DATABASE_URL ?? "")
    : createMemoryPubSub();

/**
 * The contract both drivers satisfy. Deliberately narrower than
 * graphql-yoga's `createPubSub` return type, which also exposes
 * `subscribe(channel)` without a scope and an `EventTarget` — neither is used
 * here, and typing against them would tie every call site to that one
 * implementation.
 */
export interface PubSub {
  publish<Channel extends keyof PubSubChannels>(
    channel: Channel,
    scopeId: PubSubChannels[Channel][0],
    payload: PubSubChannels[Channel][1],
  ): void;
  subscribe<Channel extends keyof PubSubChannels>(
    channel: Channel,
    scopeId: PubSubChannels[Channel][0],
  ): AsyncIterable<PubSubChannels[Channel][1]>;
  /**
   * Called when this process may have missed publishes its subscribers
   * needed: the Postgres listener dropped and has just come back. There is no
   * replay, so the only honest response is to have every client catch up —
   * see websocket.ts, which closes the sockets so each browser reconnects and
   * runs the catch-up it already runs after its own reconnects. The memory
   * driver never calls it: one process cannot miss its own publishes.
   * Returns an unsubscribe function.
   */
  onResync(listener: () => void): () => void;
  /**
   * Releases whatever the driver holds open (the Postgres LISTEN client).
   * Called once, on shutdown; the memory driver has nothing to release.
   */
  close(): Promise<void>;
}
