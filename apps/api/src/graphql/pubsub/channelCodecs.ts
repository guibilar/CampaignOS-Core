import {
  CampaignTimerId,
  ChatMessageId,
  DiceRollId,
  EntityId,
  EventId,
} from "@campaignos/domain";
import { PrismaEntityRepository } from "@campaignos/database";

import { PrismaChatMessageRepository } from "../../modules/chat/infrastructure/PrismaChatMessageRepository";
import { PrismaDiceRollRepository } from "../../modules/diceRolls/infrastructure/PrismaDiceRollRepository";
import { PrismaEventRepository } from "../../modules/events/infrastructure/PrismaEventRepository";
import { PrismaCampaignTimerRepository } from "../../modules/timers/infrastructure/PrismaCampaignTimerRepository";
import { PrismaSoundscapeChannelRepository } from "../../modules/soundscape/infrastructure/PrismaSoundscapeChannelRepository";
import type { PubSubChannels } from "../pubsub";

/**
 * How a channel's payload crosses a process boundary.
 *
 * The in-memory driver hands the payload object straight to the subscriber,
 * so domain aggregates travel by reference and nothing needs encoding. Once
 * the event goes through Postgres it has to survive JSON, and a domain
 * aggregate does not: TypeScript's `private` is compile-time only, so
 * `JSON.stringify` emits the backing fields (`idValue`, `campaignIdValue`, …)
 * and there is no constructor that takes them back.
 *
 * So **persisted** payloads travel by reference: the envelope carries ids, and
 * the receiving process re-loads the aggregate through the same repository the
 * resolvers use. That also sidesteps `NOTIFY`'s 8000-byte payload limit, which
 * an `Entity` with a long description would otherwise blow through.
 *
 * **Ephemeral** payloads (`forceSyncViewport` and a shared image's sealed
 * grant, neither of which is written anywhere) are plain data already and
 * travel as themselves.
 *
 * `decode` returns null when the referenced row is gone — deleted between the
 * publish and the receive. Dropping the event is correct: every subscription
 * resolver already treats null as "not for you" without erroring the stream.
 */
export interface ChannelCodec<Channel extends keyof PubSubChannels> {
  encode(payload: PubSubChannels[Channel][1]): unknown;
  decode(raw: unknown): Promise<PubSubChannels[Channel][1] | null>;
}

// Module-level like `prisma` itself: these are stateless wrappers, and a
// codec is called on the receiving side where no GraphQL context exists.
const entities = new PrismaEntityRepository();
const events = new PrismaEventRepository();
const diceRolls = new PrismaDiceRollRepository();
const timers = new PrismaCampaignTimerRepository();
const chatMessages = new PrismaChatMessageRepository();
const soundscapeChannels = new PrismaSoundscapeChannelRepository();

/** Passes plain-data payloads through untouched. */
function passthrough<
  Channel extends keyof PubSubChannels,
>(): ChannelCodec<Channel> {
  return {
    encode: (payload) => payload,
    decode: async (raw) => raw as PubSubChannels[Channel][1],
  };
}

export const CHANNEL_CODECS: {
  [Channel in keyof PubSubChannels]: ChannelCodec<Channel>;
} = {
  // Carries the entity by reference, not by value — and note this does NOT
  // weaken the deliberate visibility bypass documented on the payload type.
  // The bypass is about skipping the *filter*, not about the row being
  // unreachable: the receiving process loads it through the repository, which
  // applies no filter at all, exactly as the publisher did.
  entityWindowForceOpened: {
    encode: (payload) => ({
      entityId: payload.entity.Id.toString(),
      targetUserIds: payload.targetUserIds,
    }),
    decode: async (raw) => {
      const { entityId, targetUserIds } = raw as {
        entityId: string;
        targetUserIds: string[];
      };
      const entity = await entities.findById(EntityId.fromString(entityId));

      return entity ? { entity, targetUserIds } : null;
    },
  },

  eventWindowForceOpened: {
    encode: (payload) => ({
      eventId: payload.event.Id.toString(),
      targetUserIds: payload.targetUserIds,
    }),
    decode: async (raw) => {
      const { eventId, targetUserIds } = raw as {
        eventId: string;
        targetUserIds: string[];
      };
      const event = await events.findById(EventId.fromString(eventId));

      return event ? { event, targetUserIds } : null;
    },
  },

  // Persisted, so it travels by reference like the entity/event channels
  // above rather than as data. The envelope is just the campaign id and the
  // receiving process re-reads the mix — which also means a NOTIFY payload
  // stays a few dozen bytes no matter how many channels are playing.
  soundscapeChanged: {
    encode: (payload) => ({ campaignId: payload.campaignId }),
    decode: async (raw) => {
      const { campaignId } = raw as { campaignId: string };

      return {
        campaignId,
        // An empty mix is a real state, not a missing one: clearing the last
        // channel is exactly the event a client most needs to hear, so this
        // never returns null the way a single-row lookup would.
        channels: await soundscapeChannels.findByCampaign(campaignId),
      };
    },
  },
  // The ephemeral group: never written anywhere, so there is nothing to
  // re-load and the payload is already plain data. A shared image belongs
  // here because what travels is a signed grant and a caption, not a row.
  imageWindowForceOpened: passthrough<"imageWindowForceOpened">(),

  // Ids only, re-checked against the database by the receiver.
  accessRevoked: passthrough<"accessRevoked">(),

  forceSyncViewport: passthrough<"forceSyncViewport">(),

  // A ping, not a row — see the payload's own comment. It carries ids and an
  // audience tag and nothing else, so there is nothing to re-load on the far
  // side and nothing that could approach NOTIFY's 8000-byte limit. The
  // *receiver* re-reads through the ordinary queries, which is the same
  // by-reference discipline the persisted channels above use, just moved one
  // step further out: to the client.
  campaignDataChanged: passthrough<"campaignDataChanged">(),
  // By reference, like soundscapeChanged: `state` is an opaque blob with no
  // size bound of its own (a large fight runs past NOTIFY's 8000 bytes), so
  // the envelope carries the slot's scope and the subscription resolver
  // re-loads the state through the plugin's own handler — which it has to
  // consult anyway, to redact it per viewer.
  pluginStateChanged: {
    encode: (payload) => ({
      campaignId: payload.campaignId,
      pluginId: payload.pluginId,
      key: payload.key,
    }),
    decode: async (raw) => {
      const { campaignId, pluginId, key } = raw as {
        campaignId: string;
        pluginId: string;
        key: string;
      };

      return { campaignId, pluginId, key, state: null, stateByReference: true };
    },
  },

  campaignDiceRolled: {
    encode: (payload) => ({ diceRollId: payload.diceRoll.Id.toString() }),
    decode: async (raw) => {
      const { diceRollId } = raw as { diceRollId: string };
      const diceRoll = await diceRolls.findById(
        DiceRollId.fromString(diceRollId),
      );

      return diceRoll ? { diceRoll } : null;
    },
  },

  // A deletion has no row to load, so the envelope says so explicitly rather
  // than letting a failed lookup stand in for it — those are different events
  // and a subscriber acts on them differently.
  campaignTimerChanged: {
    encode: (payload) => ({
      campaignId: payload.campaignId,
      timerId: payload.timerId,
      deleted: payload.timer === null,
      wasVisibleToPlayers: payload.wasVisibleToPlayers,
    }),
    decode: async (raw) => {
      const { campaignId, timerId, deleted, wasVisibleToPlayers } = raw as {
        campaignId: string;
        timerId: string;
        deleted: boolean;
        wasVisibleToPlayers?: boolean;
      };
      // An envelope without the flag (published before it existed) keeps
      // the old, disclosing behaviour rather than freezing a visible timer.
      const was = wasVisibleToPlayers ?? true;

      if (deleted) {
        return { campaignId, timerId, timer: null, wasVisibleToPlayers: was };
      }

      const timer = await timers.findById(CampaignTimerId.fromString(timerId));

      return timer
        ? { campaignId, timerId, timer, wasVisibleToPlayers: was }
        : null;
    },
  },

  campaignChatMessage: {
    encode: (payload) => ({
      chatMessageId: payload.chatMessage.Id.toString(),
    }),
    decode: async (raw) => {
      const { chatMessageId } = raw as { chatMessageId: string };
      const chatMessage = await chatMessages.findById(
        ChatMessageId.fromString(chatMessageId),
      );

      return chatMessage ? { chatMessage } : null;
    },
  },

  // By reference like the channel above, and note that a retraction needs no
  // `deleted` flag the way `campaignTimerChanged` does: a chat delete is a
  // tombstone, so the row is still there to re-load and arrives carrying its
  // own `deletedAt`. A null here means the message was genuinely removed —
  // the campaign or its author deleted, cascading it away — which is an event
  // there is nothing left to say anything about.
  campaignChatMessageChanged: {
    encode: (payload) => ({
      chatMessageId: payload.chatMessage.Id.toString(),
    }),
    decode: async (raw) => {
      const { chatMessageId } = raw as { chatMessageId: string };
      const chatMessage = await chatMessages.findById(
        ChatMessageId.fromString(chatMessageId),
      );

      return chatMessage ? { chatMessage } : null;
    },
  },
};
