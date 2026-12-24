import { ValidationError } from "@campaignos/domain";

import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { resolveBroadcastTargets } from "../../../campaignMembers/application/BroadcastTargetResolver";
import type { BroadcastTarget } from "../../../campaignMembers/application/BroadcastTargetResolver";
import {
  requireCampaignBroadcaster,
  requirePlayableCampaign,
} from "../../../campaignMembers/graphql/guards";

/**
 * Matches the client's own `maxLength`, and enforced rather than trusted for a
 * reason that is not about abuse: the Postgres pub/sub driver drops any
 * payload over NOTIFY's 8000-byte limit, logging it and returning normally, so
 * an unbounded caption would fail as "the Storyteller saw 'Shown.' and nothing
 * appeared" rather than as an error anyone could act on.
 */
const MAX_CAPTION_LENGTH = 120;

/**
 * An empty caption is a client artefact (a field left blank), so it is
 * normalized away — the difference between "" and null is visible in the
 * window's title on the receiving side.
 */
function normalizeCaption(caption: string | null | undefined): string | null {
  const trimmed = caption?.trim() || null;

  if (trimmed && trimmed.length > MAX_CAPTION_LENGTH) {
    throw new ValidationError(
      `Caption cannot be longer than ${MAX_CAPTION_LENGTH} characters.`,
    );
  }

  return trimmed;
}

export interface ForceOpenImageWindowInput {
  campaignId: string;
  imagePath: string;
  caption?: string | null;
  target: BroadcastTarget;
}

export const Mutation = {
  // The third push trigger, and the simplest of them, because it is the only
  // one that shows something instead of opening something. There is no record
  // to authorize on the receiving side and nothing to persist: the payload is
  // a signed grant over a file, and the receiving client renders it in a
  // window with no source attached.
  //
  // Two guards, not three. BROADCAST_TO_PLAYERS covers the push;
  // requirePlayableCampaign keeps it out of a scenario workspace, which has
  // no players (the same call forceOpenEventWindow and forceSyncViewport
  // make). No writer guard, unlike forceOpenEventWindow — that one needed it
  // because it flips an event to PUBLIC, and this one writes nothing.
  forceOpenImageWindow: async (
    _parent: unknown,
    args: { input: ForceOpenImageWindowInput },
    context: GraphQLContext,
  ) => {
    try {
      const { campaignId, imagePath, target } = args.input;
      // Before the guards: a caption too long to travel is the caller's
      // mistake regardless of who they are, and validating it costs nothing.
      const caption = normalizeCaption(args.input.caption);

      const membership = await requireCampaignBroadcaster(context, campaignId);
      await requirePlayableCampaign(context, campaignId);

      // Before the roster read, and that order is deliberate: this is the
      // step that can reject (a path belonging to another campaign, or to
      // nothing), and it should reject without having listed the members.
      const image = await context.sharedImageService.share(
        campaignId,
        imagePath,
        { userId: membership.UserId.toString(), role: membership.Role },
      );

      const members =
        await context.campaignMemberService.listMembers(campaignId);

      context.pubSub.publish("imageWindowForceOpened", campaignId, {
        campaignId,
        image: { ...image, caption },
        targetUserIds: resolveBroadcastTargets(members, target),
      });

      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
