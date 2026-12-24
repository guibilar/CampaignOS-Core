import { Campaign as DomainCampaign } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";

export const Campaign = {
  id: (campaign: DomainCampaign) => campaign.Id.toString(),
  name: (campaign: DomainCampaign) => campaign.Name,
  description: (campaign: DomainCampaign) => campaign.Description,
  createdAt: (campaign: DomainCampaign) => campaign.CreatedAt.toISOString(),
  updatedAt: (campaign: DomainCampaign) => campaign.UpdatedAt.toISOString(),
  archivedAt: (campaign: DomainCampaign) =>
    campaign.ArchivedAt?.toISOString() ?? null,
  disabledWindows: (campaign: DomainCampaign) => campaign.DisabledWindows,
  combatMode: (campaign: DomainCampaign) => campaign.CombatMode,
  combatTurnSeconds: (campaign: DomainCampaign) => campaign.CombatTurnSeconds,
  requireSheetApproval: (campaign: DomainCampaign) =>
    campaign.RequireSheetApproval,
  systemId: (campaign: DomainCampaign) => campaign.SystemId,
  kind: (campaign: DomainCampaign) => campaign.Kind,
  members: (
    campaign: DomainCampaign,
    _args: unknown,
    context: GraphQLContext,
  ) => context.campaignMemberService.listMembers(campaign.Id.toString()),
  theme: (campaign: DomainCampaign, _args: unknown, context: GraphQLContext) =>
    context.campaignThemeService.getTheme(campaign.Id.toString()),
  // Campaign-card summary of "when did we last play". It has to range over the
  // same *filtered* sessions `Query.sessions` returns (canViewSession, applied
  // in the aggregate's where-clause): an unfiltered max would date a PRIVATE session (SessionAccess:
  // Storyteller-tier or attendee only) for a player who was never at that
  // table — the session row stays hidden, but its date shows up here, which is
  // enough to tell a player the group met without them. Storyteller-tier roles
  // pass every session through the filter, so nothing changes for them.
  //
  // Fails closed to null rather than throwing when the viewer has no
  // membership: this is a field resolver on an object the caller already
  // holds, and the same null-instead-of-error shape DiceRoll.entity uses for a
  // hidden link keeps one unreadable field from taking down the whole query.
  lastSessionAt: async (
    campaign: DomainCampaign,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    const campaignId = campaign.Id.toString();
    const currentUser = context.currentUser;

    if (!currentUser) {
      return null;
    }

    const membership = await context.requestCache.getMembership(
      campaignId,
      currentUser.Id.toString(),
    );

    if (!membership) {
      return null;
    }

    // One aggregate over the sessions this viewer may see, rather than every
    // session plus every attendee list reduced in memory.
    const latest = await context.sessionService.findLatestViewableSessionDate(
      campaignId,
      { userId: membership.UserId, role: membership.Role },
    );

    return latest?.toISOString() ?? null;
  },
};
