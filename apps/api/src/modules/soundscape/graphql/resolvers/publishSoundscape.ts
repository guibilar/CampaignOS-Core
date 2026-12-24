import { MAX_SOUNDSCAPE_CHANNELS } from "@campaignos/domain";
import type { SoundscapeChannel } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";

export interface SoundscapeView {
  campaignId: string;
  channels: SoundscapeChannel[];
  maxChannels: number;
}

export function toSoundscapeView(
  campaignId: string,
  channels: SoundscapeChannel[],
): SoundscapeView {
  return { campaignId, channels, maxChannels: MAX_SOUNDSCAPE_CHANNELS };
}

/**
 * Re-reads the campaign's mix, publishes it to every listening member, and
 * returns it for the mutation's own response.
 *
 * Every mutation goes through this, which is what keeps the mutation result
 * and the pushed event the same shape — the caller does not need a second
 * code path to apply its own change, and the broadcaster is not excluded from
 * its own broadcast the way mediaSync's target resolver excludes it.
 *
 * Re-reading rather than assembling the mix from the aggregate just mutated
 * costs one query and buys the guarantee that what is published is what is
 * actually stored, including any concurrent change from another Storyteller.
 */
export async function publishSoundscape(
  context: GraphQLContext,
  campaignId: string,
): Promise<SoundscapeView> {
  // One read-and-publish at a time per campaign. Two mutations committing
  // close together each re-read the mix; without this the first re-read
  // (taken before the second commit) could reach the pub/sub *after* the
  // second's, and every client would settle on the older snapshot — the
  // whole-mix payload carries no version, and `serverNow` is stamped at
  // delivery, so nothing downstream can tell which is newer. Serialized, the
  // last publish to run is also the last to read, so it carries every commit
  // before it. (Across API instances the postgres driver already re-loads the
  // mix at delivery, which converges on its own.)
  const run = (publishQueues.get(campaignId) ?? Promise.resolve()).then(
    async () => {
      const channels = await context.soundscapeService.listChannels(campaignId);

      context.pubSub.publish("soundscapeChanged", campaignId, {
        campaignId,
        channels,
      });

      return channels;
    },
  );
  const settled = run.catch(() => undefined);
  publishQueues.set(campaignId, settled);
  void settled.then(() => {
    if (publishQueues.get(campaignId) === settled) {
      publishQueues.delete(campaignId);
    }
  });

  return toSoundscapeView(campaignId, await run);
}

const publishQueues = new Map<string, Promise<unknown>>();
