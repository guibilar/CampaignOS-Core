import type { SessionVisibility } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import {
  parseOptionalDate,
  parseRequiredDate,
} from "../../../../graphql/dateInput";
import { toGraphQLError } from "../../../../graphql/errors";
import {
  requireCampaignWriter,
  requirePlayableCampaign,
} from "../../../campaignMembers/graphql/guards";
import { requireSessionWriter } from "../guards";

export interface CreateSessionInput {
  campaignId: string;
  date: string;
  summary?: string | null;
}

export interface UpdateSessionInput {
  id: string;
  date?: string | null;
  summary?: string | null;
}

export const Mutation = {
  createSession: async (
    _parent: unknown,
    args: { input: CreateSessionInput },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignWriter(context, args.input.campaignId);
      // Sessions are play history; scenario workspaces never play. Guarding
      // creation is enough — the rest of the session mutations operate on
      // sessions that therefore can't exist there.
      await requirePlayableCampaign(context, args.input.campaignId);
      return await context.sessionService.createSession({
        campaignId: args.input.campaignId,
        date: parseRequiredDate(args.input.date, "date"),
        summary: args.input.summary,
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  updateSession: async (
    _parent: unknown,
    args: { input: UpdateSessionInput },
    context: GraphQLContext,
  ) => {
    try {
      await requireSessionWriter(context, args.input.id);
      return await context.sessionService.updateSession({
        id: args.input.id,
        date: parseOptionalDate(args.input.date, "date"),
        summary: args.input.summary,
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteSession: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireSessionWriter(context, args.id);
      await context.sessionService.deleteSession(args.id);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  attachSessionAttendee: async (
    _parent: unknown,
    args: { sessionId: string; userId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireSessionWriter(context, args.sessionId);
      return await context.sessionService.attachAttendee(
        args.sessionId,
        args.userId,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  detachSessionAttendee: async (
    _parent: unknown,
    args: { sessionId: string; userId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireSessionWriter(context, args.sessionId);
      return await context.sessionService.detachAttendee(
        args.sessionId,
        args.userId,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  startSession: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireSessionWriter(context, args.id);
      return await context.sessionService.startSession(args.id);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  pauseSession: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireSessionWriter(context, args.id);
      return await context.sessionService.pauseSession(args.id);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  finalizeSession: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireSessionWriter(context, args.id);
      return await context.sessionService.finalizeSession(args.id);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  setSessionVisibility: async (
    _parent: unknown,
    args: { id: string; visibility: SessionVisibility },
    context: GraphQLContext,
  ) => {
    try {
      await requireSessionWriter(context, args.id);
      return await context.sessionService.setVisibility(
        args.id,
        args.visibility,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
