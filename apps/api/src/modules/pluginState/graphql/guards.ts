import { ValidationError, isStorytellerTier } from "@campaignos/domain";
import type { Campaign, CampaignMember } from "@campaignos/domain";
import { unrestrictedPluginStateViewer } from "@campaignos/plugin-sdk";
import type { PluginStateViewer } from "@campaignos/plugin-sdk";
import type { GraphQLContext } from "../../../graphql/context";

/**
 * The plugin-leak bug's write/read-capable sibling: a plugin's state
 * handler (e.g. Lanternfall's combat encounter engine) must only be reachable in a
 * campaign that declares that plugin as its system. Unlike findCombatPlugin's
 * permissive null fallback, there is no legacy behavior to preserve here —
 * pluginId is a raw client-supplied argument, and letting it through
 * unchecked is exactly the leak.
 */
export function assertPluginMatchesCampaignSystem(
  campaign: Campaign | null,
  pluginId: string,
): void {
  if (campaign?.SystemId !== pluginId) {
    throw new ValidationError(
      `Plugin '${pluginId}' isn't available in this campaign.`,
    );
  }
}

/**
 * The host half of plugin-sdk's PluginStateViewer seam.
 *
 * A plugin's shared state is one blob per campaign, readable by every member
 * — the Combat window is deliberately player-facing, so a role gate on
 * `pluginState` would be the wrong fix. But that blob names entities by id,
 * and the Lanternfall combat handler puts every participant's raw entityId in it,
 * including the STORYTELLER-only monsters the Storyteller just added. An
 * entity id is the key to every id-addressed lookup in the app (it is what
 * makes the dice-roll history oracle practical), so the answer is to make the
 * *contents* depend on the reader rather than to close the window.
 *
 * apps/api can't do that filtering itself — plugin state is opaque JSON here
 * by design — so it supplies the visibility answer and the handler applies it
 * to its own shape.
 */
function viewerFor(visible: ReadonlySet<string>): PluginStateViewer {
  // An id that isn't in the campaign roster at all (deleted, or never
  // existed) is not visible: a plugin holding a stale id must not get a
  // different answer than it would for a hidden one.
  return {
    canSeeEntity: (entityId: string) => visible.has(entityId),
    seesHiddenContent: false,
  };
}

/**
 * Viewer for the request-scoped read path (`Query.pluginState`). Goes through
 * the request cache: the roster is one query per request, shared with every
 * other resolver in the same query that needs it.
 */
export async function pluginStateViewer(
  context: GraphQLContext,
  campaignId: string,
  membership: CampaignMember,
): Promise<PluginStateViewer> {
  if (isStorytellerTier(membership.Role)) {
    return unrestrictedPluginStateViewer;
  }

  return viewerFor(
    await context.requestCache.visibleEntityIds(
      context.entityService,
      campaignId,
      { userId: membership.UserId.toString(), role: membership.Role },
    ),
  );
}

/**
 * Viewer for the subscription path (`pluginStateChanged`), which re-derives
 * per event.
 *
 * Deliberately reads through entityService rather than context.requestCache,
 * for the same reason subscriptionAuth re-reads membership: a subscription is
 * a single request for the whole life of the SSE connection, so a cached
 * roster would be a snapshot from whenever the first event arrived — an NPC
 * hidden mid-session would keep streaming, and one created mid-session would
 * never appear. Combat events are sparse (a turn, an action), so a roster read
 * per event per subscriber is affordable where it would not be on a paged
 * query.
 */
export async function livePluginStateViewer(
  context: GraphQLContext,
  campaignId: string,
  membership: CampaignMember,
): Promise<PluginStateViewer> {
  if (isStorytellerTier(membership.Role)) {
    return unrestrictedPluginStateViewer;
  }

  return viewerFor(
    await context.entityService.listVisibleEntityIds(campaignId, {
      userId: membership.UserId.toString(),
      role: membership.Role,
    }),
  );
}

/**
 * The pub/sub scope id for one plugin-state slot.
 *
 * Shared by the publisher and the subscriber rather than retyped at both
 * ends: the scope is typed as a bare `string` in `PubSubChannels`, so a drift
 * between the two produces total, silent non-delivery with no type error and
 * no test failure — the hardest pub/sub bug class to notice.
 *
 * The segments are length-prefixed rather than plain-joined so a `:` inside a
 * caller-supplied `key` cannot collide with another slot's channel.
 */
export function pluginStateScope(
  campaignId: string,
  pluginId: string,
  key: string,
): string {
  return [campaignId, pluginId, key]
    .map((segment) => `${segment.length}:${segment}`)
    .join("");
}
