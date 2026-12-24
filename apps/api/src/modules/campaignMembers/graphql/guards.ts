import {
  CampaignMember,
  ForbiddenError,
  hasPermission,
  PermissionAction,
} from "@campaignos/domain";
import { GraphQLContext } from "../../../graphql/context";
import { requireCurrentUser } from "../../auth/graphql/guards";
import { requireCampaignWritable } from "./archivedCampaign";

/**
 * Whether the credential this request presented is allowed to touch this
 * campaign at all, before membership is even considered.
 *
 * A campaign-restricted API token narrows its owner's reach; it can never
 * widen it. A password-backed session has no tokenScope and is unrestricted
 * by definition.
 *
 * This lives inside requireCampaignMember rather than at each call site
 * because every campaign-scoped resolver in every module already funnels
 * through here — which makes this the one place the check cannot be
 * forgotten. It deliberately raises the same "not a member" error as a real
 * membership failure: a restricted token learning which campaigns exist
 * outside its scope is exactly what restricting it was meant to prevent.
 */
export function requireCampaignInTokenScope(
  context: GraphQLContext,
  campaignId: string,
): void {
  const allowed = context.tokenScope?.campaignIds;

  if (allowed && allowed.length > 0 && !allowed.includes(campaignId)) {
    throw new ForbiddenError("You are not a member of this campaign.");
  }
}

export async function requireCampaignMember(
  context: GraphQLContext,
  campaignId: string,
): Promise<CampaignMember> {
  const currentUser = requireCurrentUser(context);

  requireCampaignInTokenScope(context, campaignId);

  const membership = await context.requestCache.getMembership(
    campaignId,
    currentUser.Id.toString(),
  );

  if (!membership) {
    throw new ForbiddenError("You are not a member of this campaign.");
  }

  // After the membership check, so a non-member learns nothing about the
  // campaign's state. See archivedCampaign.ts.
  await requireCampaignWritable(context, campaignId);

  return membership;
}

export async function requireCampaignRole(
  context: GraphQLContext,
  campaignId: string,
  action: PermissionAction,
): Promise<CampaignMember> {
  const membership = await requireCampaignMember(context, campaignId);

  if (!hasPermission(membership.Role, action)) {
    throw new ForbiddenError(
      "Your role does not allow you to perform this action.",
    );
  }

  return membership;
}

export async function requireCampaignWriter(
  context: GraphQLContext,
  campaignId: string,
): Promise<CampaignMember> {
  return requireCampaignRole(context, campaignId, "EDIT_ENTITY");
}

export async function requireCampaignBroadcaster(
  context: GraphQLContext,
  campaignId: string,
): Promise<CampaignMember> {
  return requireCampaignRole(context, campaignId, "BROADCAST_TO_PLAYERS");
}

// Gates every write in the timers module — creating and editing a timer, and
// starting/pausing/resetting/advancing one mid-session. Reads are NOT gated
// on this: any member may see the campaign's player-visible timers, which is
// the whole point of a clock at the table (see the timers module's own
// guards.ts for the visibility half).
export async function requireCampaignTimerManager(
  context: GraphQLContext,
  campaignId: string,
): Promise<CampaignMember> {
  return requireCampaignRole(context, campaignId, "MANAGE_TIMERS");
}

// Gates every write in the soundscape module — uploading, renaming and
// deleting library tracks, and driving the mix. Reads are NOT gated on this:
// any member may list the library and hear the mix, which is the whole point
// of shared ambience.
export async function requireCampaignSoundscapeManager(
  context: GraphQLContext,
  campaignId: string,
): Promise<CampaignMember> {
  return requireCampaignRole(context, campaignId, "MANAGE_SOUNDSCAPE");
}

// Scenario workspaces (Campaign.kind = SCENARIO) are single-owner prep
// surfaces: anything that presumes players at the table — invites, sessions,
// player characters, targeted visibility, media broadcast — is rejected
// there, server-side, so hiding the UI is never the only defense. A missing
// campaign passes through: the caller's own not-found handling owns that.
export async function requirePlayableCampaign(
  context: GraphQLContext,
  campaignId: string,
): Promise<void> {
  const campaign = await context.campaignService.getCampaignById(campaignId);

  if (campaign?.IsScenario) {
    throw new ForbiddenError(
      "This action isn't available in a scenario workspace.",
    );
  }
}
