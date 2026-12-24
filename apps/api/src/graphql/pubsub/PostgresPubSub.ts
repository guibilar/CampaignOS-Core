import { Client, Pool } from "pg";
import { createBoundedStream, deliverToAll } from "./boundedStream";

import { CHANNEL_CODECS } from "./channelCodecs";
import type { PubSubChannels } from "../pubsub";

/**
 * Postgres `NOTIFY` caps a payload at 8000 bytes, and exceeding it fails the
 * *transaction*, not just the notification. Every channel's envelope is a
 * handful of ids or small plain data and comfortably under — the one that
 * used to carry an unbounded value, `pluginStateChanged`, now travels by
 * reference (see channelCodecs).
 *
 * Checked before publishing, and an oversize payload is logged and dropped
 * rather than thrown. `publish` runs after its mutation has committed, so
 * throwing reported a successful write as a failure — and only under
 * `PUBSUB_DRIVER=postgres`, which broke the property that the driver is a
 * config swap. The real ceiling belongs where the payload is produced, so a
 * payload should never reach this check. The one shape that grows with the
 * table is a list of user ids (`targetUserIds` on the push channels, recipient
 * ids on a targeted ping); those are capped where they are produced — note,
 * relationship and whisper recipients at 100 — which keeps a worst-case
 * envelope well under the limit.
 */
const MAX_NOTIFY_BYTES = 7500;

/**
 * One Postgres channel for all of them. The alternative — a channel per
 * `(channel, scopeId)` — would mean an `UNLISTEN`/`LISTEN` round trip every
 * time anyone opened or closed a subscription, and a LISTEN count that grows
 * with campaigns. Scope filtering costs one string comparison in-process.
 */
const PG_CHANNEL = "campaignos_pubsub";

/**
 * A control envelope on the same Postgres channel: "an instance dropped
 * publishes; everyone catch up". Sent by the instance that failed to publish,
 * once it can publish again, and acted on by every instance listening —
 * including itself. Without it only the instance whose listener broke ever
 * resynced, while the clients on the others went on missing what this one
 * never managed to send.
 */
const RESYNC_ENVELOPE_CHANNEL = "__resync__";

/**
 * Serializes an envelope into one or more NOTIFY bodies, or null when it
 * cannot be made to fit.
 *
 * The Storyteller pushes (force-open entity/event/image, viewport sync)
 * carry their resolved recipient list, which grows with the campaign's
 * roster: an "all players" push in a campaign of a couple of hundred members
 * no longer fits one NOTIFY. Every subscriber filters such an event on its own
 * user id being in `targetUserIds`, so the list can be split across several
 * envelopes carrying the same payload — each recipient appears in exactly one
 * of them, and so receives the push exactly once.
 */
export function envelopeBodies(envelope: Envelope): string[] | null {
  const body = JSON.stringify(envelope);

  if (Buffer.byteLength(body, "utf8") <= MAX_NOTIFY_BYTES) {
    return [body];
  }

  const payload = envelope.payload as { targetUserIds?: unknown } | null;
  const targets =
    payload && Array.isArray(payload.targetUserIds)
      ? (payload.targetUserIds as unknown[])
      : null;

  if (!targets || targets.length < 2) {
    return null;
  }

  const middle = Math.ceil(targets.length / 2);
  const halves = [targets.slice(0, middle), targets.slice(middle)].map((part) =>
    envelopeBodies({
      ...envelope,
      payload: { ...payload, targetUserIds: part },
    }),
  );

  if (halves.some((half) => half === null)) {
    return null;
  }

  return halves.flatMap((half) => half!);
}

interface Envelope {
  channel: string;
  scopeId: string;
  payload: unknown;
}

type Listener = (payload: unknown) => void;

/**
 * Per-stream cap on events queued for a consumer that is not pulling. Events
 * here are small pings or references, so this is generous for a healthy
 * client and a hard memory bound for a stalled one.
 */
const MAX_QUEUED_EVENTS = 1000;

/**
 * A `PubSub` backed by Postgres `LISTEN`/`NOTIFY`, interchangeable with
 * graphql-yoga's in-memory one.
 *
 * The in-memory pub/sub is per process, which is a scaling footnote for
 * viewport sync and a correctness bound for chat: two API instances mean two
 * halves of a table that cannot hear each other. This closes that for *every*
 * channel at once, because nothing outside this directory knows which
 * implementation it is talking to.
 *
 * Postgres rather than Redis because the deployment already runs Postgres, and
 * a second stateful service in docker-compose and the ops docs is a real cost
 * against a workload that is human-paced and campaign-scoped.
 *
 * What this does NOT give you: replay. A listener that drops loses whatever
 * was published while it was down, exactly as the in-memory one does. Chat
 * covers that with `campaignChatMessagesSince`; the ephemeral channels
 * tolerate a missed push today and still do.
 */
function isEnvelope(value: unknown): value is Envelope {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.channel === "string" &&
    typeof candidate.scopeId === "string"
  );
}

export class PostgresPubSub {
  private readonly listeners = new Map<string, Set<Listener>>();
  private client: Client | null = null;
  private connecting: Promise<void> | null = null;
  // The client `connecting` is establishing, so a late event from a client
  // that has already been replaced can be told apart from the live one.
  private pendingClient: Client | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private closed = false;
  // Set whenever the LISTEN was lost (or never established) while it mattered,
  // cleared by the next successful connect, which is when resync listeners run.
  private missedNotifications = false;
  private readonly resyncListeners = new Set<() => void>();
  // Publishes go over their own small pool, not the LISTEN connection: a
  // publish must not wait on (or be dropped with) a listener that is
  // reconnecting. Created on the first publish.
  private publisher: Pool | null = null;
  // A publish failed since the last successful one, so some instance's
  // subscribers missed an event and the next successful publish announces it.
  private publishesDropped = false;

  constructor(private readonly connectionString: string) {}

  publish<Channel extends keyof PubSubChannels>(
    channel: Channel,
    scopeId: PubSubChannels[Channel][0],
    payload: PubSubChannels[Channel][1],
  ): void {
    const bodies = envelopeBodies({
      channel,
      scopeId,
      payload: CHANNEL_CODECS[channel].encode(payload),
    });

    if (bodies === null) {
      // Dropped rather than thrown, for the same reason the notify below is
      // fire-and-forget: publish is called after the mutation has committed,
      // so raising here reports a write that succeeded as a failure — and
      // only under PUBSUB_DRIVER=postgres, since the memory driver has no
      // such limit. The size ceiling belongs at the boundary that produces
      // the payload.
      console.error(
        `[pubsub] dropped an oversize payload for "${channel}" ` +
          `(limit ${MAX_NOTIFY_BYTES} bytes). Publish a reference and load it ` +
          `in the channel's codec instead of sending the whole object.`,
      );
      return;
    }

    // Fire-and-forget, matching graphql-yoga's synchronous `publish`. A
    // failure here must not fail the mutation that triggered it: the write is
    // already committed, and losing a push is the same class of event as a
    // subscriber being offline.
    //
    // `notify` never rejects: an unhandled rejection takes the process down
    // under Node's default --unhandled-rejections=throw.
    for (const body of bodies) {
      void this.notify(body);
    }
  }

  private publisherPool(): Pool {
    if (!this.publisher) {
      this.publisher = new Pool({
        connectionString: this.connectionString,
        // One connection, so publishes reach Postgres in the order they were
        // made: two pooled connections could commit back-to-back NOTIFYs out
        // of order, which the ephemeral viewport channel shows as the camera
        // jumping back to an older view. Queries on a pool of one queue FIFO.
        max: 1,
      });
      // An idle pooled connection that dies emits here; unhandled, it would
      // take the process down. The next publish simply gets a fresh one.
      this.publisher.on("error", (error: unknown) => {
        console.error("[pubsub] publisher connection error", error);
      });
    }

    return this.publisher;
  }

  private async notify(body: string): Promise<void> {
    if (this.closed) {
      return;
    }

    const pool = this.publisherPool();

    try {
      await pool.query("SELECT pg_notify($1, $2)", [PG_CHANNEL, body]);
    } catch (error: unknown) {
      console.error("[pubsub] notify failed", error);
      this.publishesDropped = true;
      return;
    }

    if (!this.publishesDropped) {
      return;
    }

    this.publishesDropped = false;
    const resync: Envelope = {
      channel: RESYNC_ENVELOPE_CHANNEL,
      scopeId: "*",
      payload: null,
    };

    try {
      await pool.query("SELECT pg_notify($1, $2)", [
        PG_CHANNEL,
        JSON.stringify(resync),
      ]);
    } catch (error: unknown) {
      console.error("[pubsub] resync notify failed", error);
      this.publishesDropped = true;
    }
  }

  private signalResync(): void {
    for (const listener of this.resyncListeners) {
      try {
        listener();
      } catch (error: unknown) {
        console.error("[pubsub] resync listener failed", error);
      }
    }
  }

  /**
   * A stream of one channel/scope's events.
   *
   * The listener is registered lazily, on the first `next()`, not here. A
   * stream that is created and never iterated (a resolver that throws between
   * `subscribe` and the pull, a pipeline that is torn down before it starts)
   * therefore holds nothing: no listener, no queue, and no connection opened
   * on its behalf.
   *
   * `return()` / `throw()` clean up immediately, including while a `next()` is
   * parked waiting for an event. (An `async *` generator cannot do that: its
   * `return()` queues behind the pending `next()`, which on a quiet channel
   * never settles - so a client that stopped its subscription leaked the
   * listener until the next event happened to arrive.)
   *
   * Backpressure policy: the per-stream queue holds at most
   * MAX_QUEUED_EVENTS. A consumer that falls further behind has its stream
   * ended with `SubscriberOverflowError` (see boundedStream.ts): the
   * WebSocket transport closes that socket with a retryable 1013, and the
   * client's reconnect is its cue to re-read what it missed. Dropping the
   * oldest events silently used to leave chat a sentence short with nothing
   * telling the client to catch up.
   */
  subscribe<Channel extends keyof PubSubChannels>(
    channel: Channel,
    scopeId: PubSubChannels[Channel][0],
  ): AsyncIterable<PubSubChannels[Channel][1]> {
    const key = `${channel}:${scopeId}`;
    const decode = CHANNEL_CODECS[channel].decode;
    // Bound rather than aliasing `this` into the iterator literal below,
    // whose own `this` is the literal.
    const register = (listener: Listener) => {
      this.addListener(key, listener);
      // Same reasoning as publish: a connect failure here must not become an
      // unhandled rejection. The subscriber stays registered and starts
      // receiving once a later withClient() reconnects.
      void this.withClient().catch((error: unknown) => {
        console.error("[pubsub] listen failed", error);
      });
    };
    const unregister = (listener: Listener) =>
      this.removeListener(key, listener);

    type Item = PubSubChannels[Channel][1];

    return {
      [Symbol.asyncIterator](): AsyncIterator<Item> {
        // Decoded per subscriber rather than once per notification. That is a
        // re-load per open stream on this process, which is the honest cost
        // of not shipping aggregates over the wire; the alternative is
        // caching, and a cache here would resurrect exactly the
        // stale-visibility bug the per-event request cache was introduced to
        // kill. A decode failure costs this one event, not the stream.
        return createBoundedStream<unknown, Item>({
          key,
          maxQueued: MAX_QUEUED_EVENTS,
          register,
          unregister,
          decode: (raw) => decode(raw) as Promise<Item | null>,
        });
      },
    };
  }

  onResync(listener: () => void): () => void {
    this.resyncListeners.add(listener);
    return () => {
      this.resyncListeners.delete(listener);
    };
  }

  /** Closes the listening connection. For tests and graceful shutdown. */
  async close(): Promise<void> {
    const client = this.client;
    // A connect still in flight is ended too, or it would finish after the
    // close, park a live LISTEN connection on `this.client` and keep the
    // process from exiting.
    const pending = this.pendingClient;
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.client = null;
    this.connecting = null;
    this.pendingClient = null;
    this.listeners.clear();
    const publisher = this.publisher;
    this.publisher = null;
    await Promise.all([
      client?.end(),
      pending?.end().catch(() => {}),
      publisher?.end().catch(() => {}),
    ]);
  }

  private addListener(key: string, listener: Listener): void {
    const existing = this.listeners.get(key);

    if (existing) {
      existing.add(listener);
      return;
    }

    this.listeners.set(key, new Set([listener]));
  }

  private removeListener(key: string, listener: Listener): void {
    const existing = this.listeners.get(key);

    if (!existing) {
      return;
    }

    existing.delete(listener);

    if (existing.size === 0) {
      this.listeners.delete(key);
    }
  }

  /**
   * One dedicated connection per process, held open for the `LISTEN`.
   *
   * Deliberately not Prisma's pool: a pooled connection is handed back after
   * each query, and a `LISTEN` registered on it would stop delivering as soon
   * as that happened — silently, since the connection is still healthy.
   */
  private async withClient(): Promise<Client> {
    if (this.closed) {
      throw new Error("Pub/sub is closed.");
    }

    if (this.client) {
      return this.client;
    }

    this.connecting ??= (async () => {
      const client = new Client({ connectionString: this.connectionString });
      this.pendingClient = client;

      client.on("notification", (message) => {
        if (message.channel !== PG_CHANNEL || !message.payload) {
          return;
        }

        // Anything with a connection to this database can NOTIFY on this
        // channel, so the payload is untrusted input. A throw here would
        // escape inside an EventEmitter callback, where nothing can catch it.
        let parsed: unknown;
        try {
          parsed = JSON.parse(message.payload);
        } catch (error: unknown) {
          console.error("[pubsub] dropped a malformed notification", error);
          return;
        }

        // Valid JSON is not a valid envelope: `NOTIFY campaignos_pubsub,
        // 'null'` parses fine and then threw on `.channel`, uncaught, taking
        // down every listening instance.
        if (!isEnvelope(parsed)) {
          console.error("[pubsub] dropped a notification with no envelope");
          return;
        }
        const envelope = parsed;

        if (envelope.channel === RESYNC_ENVELOPE_CHANNEL) {
          this.signalResync();
          return;
        }

        const key = `${envelope.channel}:${envelope.scopeId}`;
        deliverToAll(this.listeners.get(key) ?? [], envelope.payload, key);
      });

      // A dropped listening connection means missed notifications, which is
      // the same "you were offline" outcome the transport already tolerates —
      // but only if something reconnects. Waiting for the next subscribe is
      // not enough: an instance that only holds subscribers
      // (players' sockets here, the Storyteller's mutations on another
      // instance) would go silently deaf, and those browsers' sockets never
      // drop, so nothing on the client side triggers a catch-up either.
      let live = true;
      const dropped = (error?: unknown) => {
        if (error !== undefined) {
          console.error("[pubsub] listener connection error", error);
        }
        if (!live) {
          return;
        }
        live = false;
        client.end().catch(() => {});

        if (this.client !== client && this.pendingClient !== client) {
          return;
        }
        this.client = null;
        this.connecting = null;
        this.pendingClient = null;
        this.missedNotifications = true;
        this.scheduleReconnect();
      };
      client.on("error", dropped);
      client.on("end", () => dropped());

      try {
        await client.connect();
        await client.query(`LISTEN ${PG_CHANNEL}`);
      } catch (error: unknown) {
        // Without this the rejected promise stays cached in `this.connecting`
        // and every later publish/subscribe awaits the same rejection — so one
        // failed connect kept pub/sub dead until restart, long after Postgres
        // recovered. The `client.on("error")` reset above only covers
        // failures *after* a connection was established.
        live = false;
        if (this.pendingClient === client) {
          this.connecting = null;
          this.pendingClient = null;
        }
        client.end().catch(() => {});
        this.missedNotifications = true;
        this.scheduleReconnect();
        throw error;
      }

      // Dropped between the LISTEN and here: `dropped` has already reset
      // the handles and scheduled a retry, so this attempt simply failed.
      if (!live) {
        throw new Error("Listener connection dropped while connecting.");
      }

      // Closed while this connect was in flight.
      if (this.closed) {
        live = false;
        client.end().catch(() => {});
        throw new Error("Pub/sub is closed.");
      }

      this.pendingClient = null;
      this.client = client;
      this.reconnectAttempt = 0;

      if (this.missedNotifications) {
        this.missedNotifications = false;
        this.signalResync();
      }
    })();

    await this.connecting;

    return this.client!;
  }

  /**
   * Re-establishes the `LISTEN` with capped exponential backoff, as long as
   * anyone on this process is still subscribed. A process with no subscribers
   * has nothing to listen for, so it does not retry.
   */
  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer || this.listeners.size === 0) {
      return;
    }

    const delayMs = Math.min(30_000, 500 * 2 ** this.reconnectAttempt);
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.withClient().catch((error: unknown) => {
        console.error("[pubsub] reconnect failed", error);
      });
    }, delayMs);
    this.reconnectTimer.unref?.();
  }
}
