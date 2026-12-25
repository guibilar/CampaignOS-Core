import {
  AudioTrack,
  CampaignMember,
  SoundscapeChannel,
} from "@campaignos/domain";
import type { GraphQLContext } from "../../../graphql/context";
import { requireCurrentUser } from "../../auth/graphql/guards";
import { requireCampaignSoundscapeManager } from "../../campaignMembers/graphql/guards";

/**
 * The write tier and the read tier differ here, as with timers rather than
 * counters: managing the library needs MANAGE_SOUNDSCAPE
 * (Owner/Storyteller/Co-Storyteller), but *listing* it needs only campaign
 * membership. A player has to be able to see what the track they are hearing
 * is called.
 *
 * Always guard on the track's OWN campaignId, never one supplied by the
 * caller. Every mutation past the upload is id-addressed, so without that a
 * Storyteller in campaign A could rename or delete a track in campaign B by
 * naming their own campaign — the same trap counters/guards.ts calls out.
 */
export async function requireAudioTrackManager(
  context: GraphQLContext,
  track: AudioTrack,
): Promise<CampaignMember> {
  return requireCampaignSoundscapeManager(context, track.CampaignId);
}

/**
 * Loads a channel and authorizes against ITS campaign.
 *
 * Every mix mutation past `addSoundscapeChannel` is id-addressed and takes no
 * campaignId, precisely so there is no caller-supplied campaign to guard on:
 * accepting one would let a Storyteller in campaign A pause, re-level or
 * delete a channel in campaign B by naming their own. Same trap
 * counters/guards.ts documents, and the reason this resolves the campaign
 * from the loaded row instead.
 */
export async function requireSoundscapeChannelManager(
  context: GraphQLContext,
  channelId: string,
): Promise<SoundscapeChannel> {
  // Before the lookup: an anonymous caller must not learn which ids exist.
  requireCurrentUser(context);
  const channel = await context.soundscapeService.getChannel(channelId);

  await requireCampaignSoundscapeManager(context, channel.CampaignId);

  return channel;
}
