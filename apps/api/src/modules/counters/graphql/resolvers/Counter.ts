import { canViewCounterConsequences } from "@campaignos/domain";
import type { Counter as DomainCounter } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";

/**
 * Whether this viewer reads the counter's prep as well as its face.
 *
 * The same shape as `Entity.extensionValues`' sheet gate, and fails closed for
 * the same reason: no authenticated user, or no membership, reads as "prep is
 * not for you" rather than throwing, so one redacted field never breaks the
 * query around it.
 *
 * This is the single check the whole reveal feature turns on. A revealed
 * counter reaches every member, so if this were derived from "can you see the
 * counter" the reveal would hand the table the plot the clock was built to
 * build toward.
 */
async function viewerCanSeeConsequences(
  counter: DomainCounter,
  context: GraphQLContext,
): Promise<boolean> {
  const currentUser = context.currentUser;

  if (!currentUser) {
    return false;
  }

  const membership = await context.requestCache.getMembership(
    counter.CampaignId,
    currentUser.Id.toString(),
  );

  if (!membership) {
    return false;
  }

  return canViewCounterConsequences(membership.Role);
}

export const Counter = {
  id: (counter: DomainCounter) => counter.Id.toString(),
  campaignId: (counter: DomainCounter) => counter.CampaignId,
  // The face of the clock: its name and how full it is. Unredacted, because
  // this is exactly what revealing a counter is *for* — the table watching four
  // of six segments fill and not knowing what the sixth does.
  name: (counter: DomainCounter) => counter.Name,
  stepCount: (counter: DomainCounter) => counter.StepCount,
  filled: (counter: DomainCounter) => counter.Filled,
  isComplete: (counter: DomainCounter) => counter.IsComplete,
  visibleToPlayers: (counter: DomainCounter) => counter.VisibleToPlayers,

  // Everything below is prep, and is redacted per viewer. Null rather than an
  // empty string so a hidden consequence and a step nobody wrote anything on
  // are indistinguishable to a player — which they should be, since the
  // difference is itself information about where the Storyteller's attention
  // is.
  description: async (
    counter: DomainCounter,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    (await viewerCanSeeConsequences(counter, context))
      ? counter.Description
      : null,
  currentStepDescription: async (
    counter: DomainCounter,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    (await viewerCanSeeConsequences(counter, context))
      ? counter.CurrentStepDescription
      : null,
  // The step list itself is not redacted away — a player needs the segments to
  // render the clock at all, and their count is already public via `stepCount`.
  // Only the text on each step is dropped.
  steps: async (
    counter: DomainCounter,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    const canSeeConsequences = await viewerCanSeeConsequences(counter, context);

    return counter.Steps.map((step) => ({
      index: step.Index,
      description: canSeeConsequences ? step.Description : null,
    }));
  },

  createdAt: (counter: DomainCounter) => counter.CreatedAt.toISOString(),
  updatedAt: (counter: DomainCounter) => counter.UpdatedAt.toISOString(),
};
