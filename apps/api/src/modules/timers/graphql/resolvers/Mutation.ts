import type { CampaignTimer, TimerMode } from "@campaignos/domain";

import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { parseRequiredDate } from "../../../../graphql/dateInput";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import {
  requireCampaignTimerManager,
  requirePlayableCampaign,
} from "../../../campaignMembers/graphql/guards";
import { requireTimerManager } from "../guards";
import type { TimerChange } from "../../application/CampaignTimerService";

export interface CreateCampaignTimerInput {
  campaignId: string;
  label: string;
  mode: TimerMode;
  durationSeconds?: number | null;
  visibleToPlayers?: boolean | null;
  autoAdvanceTurn?: boolean | null;
}

export interface UpdateCampaignTimerInput {
  id: string;
  label?: string | null;
  mode?: TimerMode | null;
  durationSeconds?: number | null;
  visibleToPlayers?: boolean | null;
  autoAdvanceTurn?: boolean | null;
}

function publishChange(
  context: GraphQLContext,
  timer: CampaignTimer,
  wasVisibleToPlayers: boolean,
): void {
  context.pubSub.publish("campaignTimerChanged", timer.CampaignId, {
    campaignId: timer.CampaignId,
    timerId: timer.Id.toString(),
    timer,
    wasVisibleToPlayers,
  });
}

/**
 * Loads a timer, checks the caller may run *that* timer's campaign, applies
 * the change, and broadcasts the result.
 *
 * Every id-addressed mutation below routes through here so the guard can
 * never be skipped and the publish can never be forgotten — a mutation that
 * silently didn't publish would leave every other client at the table frozen
 * on a stale reading, which is the one failure this feature can't tolerate.
 */
async function mutateTimer(
  context: GraphQLContext,
  id: string,
  apply: (timer: CampaignTimer) => Promise<TimerChange>,
): Promise<CampaignTimer> {
  requireCurrentUser(context);

  const existing = await context.campaignTimerService.getTimer(id);
  await requireTimerManager(context, existing);

  // The before-state comes back from the change itself, read under its row
  // lock — never off `existing`, which predates any write this one queued
  // behind (a concurrent unhide, say) and would misreport who could see it.
  const { timer, wasVisibleToPlayers } = await apply(existing);
  publishChange(context, timer, wasVisibleToPlayers);

  return timer;
}

export const Mutation = {
  createCampaignTimer: async (
    _parent: unknown,
    args: { input: CreateCampaignTimerInput },
    context: GraphQLContext,
  ) => {
    try {
      // The only mutation guarded on a caller-supplied campaignId, because
      // there is no timer to read one off yet.
      await requireCampaignTimerManager(context, args.input.campaignId);
      // A timer presumes players at the table, so a scenario prep workspace
      // rejects it — same call as sessions, invites and media sync.
      await requirePlayableCampaign(context, args.input.campaignId);

      const timer = await context.campaignTimerService.createTimer({
        campaignId: args.input.campaignId,
        label: args.input.label,
        mode: args.input.mode,
        durationSeconds: args.input.durationSeconds,
        visibleToPlayers: args.input.visibleToPlayers ?? undefined,
        autoAdvanceTurn: args.input.autoAdvanceTurn ?? undefined,
      });

      // A new timer was visible to nobody before.
      publishChange(context, timer, false);

      return timer;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  updateCampaignTimer: async (
    _parent: unknown,
    args: { input: UpdateCampaignTimerInput },
    context: GraphQLContext,
  ) => {
    try {
      return await mutateTimer(context, args.input.id, (timer) =>
        context.campaignTimerService.updateTimer({
          id: timer.Id.toString(),
          label: args.input.label ?? undefined,
          mode: args.input.mode ?? undefined,
          durationSeconds: args.input.durationSeconds,
          visibleToPlayers: args.input.visibleToPlayers ?? undefined,
          autoAdvanceTurn: args.input.autoAdvanceTurn ?? undefined,
        }),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteCampaignTimer: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);

      const existing = await context.campaignTimerService.getTimer(args.id);
      await requireTimerManager(context, existing);
      const deleted = await context.campaignTimerService.deleteTimer(args.id);

      // Not routed through mutateTimer: a deletion publishes a null timer,
      // which is what tells every client to drop the row rather than keep
      // rendering a clock that no longer exists.
      context.pubSub.publish("campaignTimerChanged", existing.CampaignId, {
        campaignId: existing.CampaignId,
        timerId: existing.Id.toString(),
        timer: null,
        wasVisibleToPlayers: deleted.VisibleToPlayers,
      });

      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  startCampaignTimer: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      // A clock, not an instant: read inside the row lock, so the start is
      // stamped after any write it waited behind.
      return await mutateTimer(context, args.id, (timer) =>
        context.campaignTimerService.startTimer(
          timer.Id.toString(),
          () => new Date(),
        ),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  pauseCampaignTimer: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      return await mutateTimer(context, args.id, (timer) =>
        context.campaignTimerService.pauseTimer(
          timer.Id.toString(),
          () => new Date(),
        ),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  resetCampaignTimer: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      return await mutateTimer(context, args.id, (timer) =>
        context.campaignTimerService.resetTimer(timer.Id.toString()),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  advanceCampaignTimerRound: async (
    _parent: unknown,
    args: {
      id: string;
      round?: number | null;
      expectedStartedAt?: string | null;
    },
    context: GraphQLContext,
  ) => {
    try {
      // Absent means "advance unconditionally"; an explicit null means "only
      // if the clock is still stopped" — both are meaningful, so they stay
      // distinct rather than collapsing through `??`.
      const expectedStartedAt =
        args.expectedStartedAt === undefined
          ? undefined
          : args.expectedStartedAt === null
            ? null
            : parseRequiredDate(args.expectedStartedAt, "expectedStartedAt");

      return await mutateTimer(context, args.id, (timer) =>
        context.campaignTimerService.advanceRound(
          timer.Id.toString(),
          () => new Date(),
          args.round ?? undefined,
          expectedStartedAt,
        ),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
