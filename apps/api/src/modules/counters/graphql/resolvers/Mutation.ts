import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requireCampaignWriter } from "../../../campaignMembers/graphql/guards";
import { requireCounterManager } from "../guards";

export interface CounterStepInput {
  index: number;
  description?: string | null;
}

export interface CreateCounterInput {
  campaignId: string;
  name: string;
  description?: string | null;
  stepCount: number;
  steps?: CounterStepInput[] | null;
  visibleToPlayers?: boolean | null;
}

export interface UpdateCounterInput {
  id: string;
  name?: string | null;
  description?: string | null;
  stepCount?: number | null;
  steps?: CounterStepInput[] | null;
  visibleToPlayers?: boolean | null;
}

export const Mutation = {
  createCounter: async (
    _parent: unknown,
    args: { input: CreateCounterInput },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignWriter(context, args.input.campaignId);
      return await context.counterService.createCounter({
        campaignId: args.input.campaignId,
        name: args.input.name,
        description: args.input.description,
        stepCount: args.input.stepCount,
        steps: args.input.steps ?? undefined,
        visibleToPlayers: args.input.visibleToPlayers ?? undefined,
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  updateCounter: async (
    _parent: unknown,
    args: { input: UpdateCounterInput },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const counter = await context.counterService.getCounter(args.input.id);
      await requireCounterManager(context, counter);
      return await context.counterService.updateCounter({
        id: args.input.id,
        name: args.input.name ?? undefined,
        description: args.input.description,
        stepCount: args.input.stepCount ?? undefined,
        steps: args.input.steps ?? undefined,
        visibleToPlayers: args.input.visibleToPlayers ?? undefined,
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteCounter: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const counter = await context.counterService.getCounter(args.id);
      await requireCounterManager(context, counter);
      await context.counterService.deleteCounter(args.id);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  setCounterProgress: async (
    _parent: unknown,
    args: { id: string; filled: number },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const counter = await context.counterService.getCounter(args.id);
      await requireCounterManager(context, counter);
      return await context.counterService.setProgress(args.id, args.filled);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  advanceCounter: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const counter = await context.counterService.getCounter(args.id);
      await requireCounterManager(context, counter);
      return await context.counterService.advanceCounter(args.id);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  regressCounter: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const counter = await context.counterService.getCounter(args.id);
      await requireCounterManager(context, counter);
      return await context.counterService.regressCounter(args.id);
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
