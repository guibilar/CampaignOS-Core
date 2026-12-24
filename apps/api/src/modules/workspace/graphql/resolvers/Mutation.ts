import { ValidationError } from "@campaignos/domain";

import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";

export interface SaveWorkspaceStateInput {
  campaignId: string;
  layout: string;
  removedWindowIds?: string[] | null;
  recentEntityIds?: string | null;
  theme?: string | null;
  presets?: string | null;
  preferences?: string | null;
}

function parseJsonField(fieldName: string, value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    throw new ValidationError(`"${fieldName}" is not valid JSON.`);
  }
}

// theme, presets and preferences are all "optional JSON object": absent
// keeps what is stored, null clears it. graphql-js leaves an omitted input
// field out of the coerced object entirely, so the two arrive distinguishable.
function parseOptionalJsonObject(
  fieldName: string,
  value: string | null | undefined,
): Record<string, unknown> | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  const parsed = parseJsonField(fieldName, value);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ValidationError(`"${fieldName}" must be a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}

export const Mutation = {
  saveWorkspaceState: async (
    _parent: unknown,
    args: { input: SaveWorkspaceStateInput },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);
      await requireCampaignMember(context, args.input.campaignId);

      const layout = parseJsonField("layout", args.input.layout);
      // Absent (or null — there is no "clear" for a list that is simply
      // empty) keeps the stored list.
      const recentEntityIds =
        args.input.recentEntityIds == null
          ? undefined
          : parseJsonField("recentEntityIds", args.input.recentEntityIds);

      if (
        typeof layout !== "object" ||
        layout === null ||
        Array.isArray(layout)
      ) {
        throw new ValidationError('"layout" must be a JSON object.');
      }
      if (
        recentEntityIds !== undefined &&
        (!Array.isArray(recentEntityIds) ||
          !recentEntityIds.every((id) => typeof id === "string"))
      ) {
        throw new ValidationError(
          '"recentEntityIds" must be a JSON array of strings.',
        );
      }

      const theme = parseOptionalJsonObject("theme", args.input.theme);
      const presets = parseOptionalJsonObject("presets", args.input.presets);
      const preferences = parseOptionalJsonObject(
        "preferences",
        args.input.preferences,
      );

      return await context.workspaceService.saveWorkspaceState(
        currentUser.Id.toString(),
        {
          campaignId: args.input.campaignId,
          layoutPatch: layout as Record<string, unknown>,
          removedWindowIds: args.input.removedWindowIds ?? [],
          recentEntityIds: recentEntityIds as string[] | undefined,
          theme,
          presets,
          preferences,
        },
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
