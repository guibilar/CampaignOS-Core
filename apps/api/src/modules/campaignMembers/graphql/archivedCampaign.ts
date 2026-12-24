import {
  Kind,
  OperationTypeNode,
  getOperationAST,
  parse,
  type DocumentNode,
  type SelectionNode,
} from "graphql";
import { ValidationError } from "@campaignos/domain";
import type { GraphQLContext } from "../../../graphql/context";

export const ARCHIVED_CAMPAIGN_MESSAGE = "This campaign is archived.";

/**
 * Mutations that stay available on an archived campaign. None of them changes
 * the archived content itself:
 * - where this viewer's windows sit and how far they have read;
 * - who may still read it (leaving, removing a member, handing ownership on —
 *   without a transfer an owner of an archived campaign could never delete
 *   their account, since there is no unarchive);
 * - copying its prep into a new scenario, which only reads the source.
 */
const ALLOWED_ON_ARCHIVED = new Set([
  "saveWorkspaceState",
  "markChatRead",
  "leaveCampaign",
  "removeCampaignMember",
  "transferCampaignOwnership",
  "copyCampaignAsScenario",
  "__typename",
]);

interface OperationShape {
  // "query" also covers a request whose document could not be read here: the
  // guard only ever refuses on a positive identification of a write.
  kind: "query" | "mutation" | "subscription";
  /**
   * Whether every root selection is a plain field on the allow-list, with at
   * least one that is not __typename. Fails closed: an inline fragment or a
   * fragment spread at the root (`... on Mutation { createEntity }`,
   * `...F`) makes the whole operation not allowed rather than being looked
   * through — skipping them used to let any write ride in beside an allowed
   * field. Same rule as apiTokenScope.ts's isSelfRevocation.
   */
  allowedOnArchived: boolean;
}

function isAllowedOnArchived(selections: readonly SelectionNode[]): boolean {
  return (
    selections.every(
      (selection) =>
        selection.kind === Kind.FIELD &&
        ALLOWED_ON_ARCHIVED.has(selection.name.value),
    ) &&
    selections.some(
      (selection) =>
        selection.kind === Kind.FIELD && selection.name.value !== "__typename",
    )
  );
}

const shapes = new WeakMap<object, OperationShape>();

function readShape(context: GraphQLContext): OperationShape {
  const cached = shapes.get(context);
  if (cached) {
    return cached;
  }

  let shape: OperationShape = { kind: "query", allowedOnArchived: false };
  const params = (
    context as {
      params?: { query?: unknown; operationName?: unknown };
    }
  ).params;

  if (params && typeof params.query === "string") {
    try {
      const document: DocumentNode = parse(params.query);
      const operation = getOperationAST(
        document,
        typeof params.operationName === "string"
          ? params.operationName
          : undefined,
      );

      if (operation) {
        shape = {
          kind:
            operation.operation === OperationTypeNode.MUTATION
              ? "mutation"
              : operation.operation === OperationTypeNode.SUBSCRIPTION
                ? "subscription"
                : "query",
          allowedOnArchived: isAllowedOnArchived(
            operation.selectionSet.selections,
          ),
        };
      }
    } catch {
      // Yoga already parsed and validated this document before any resolver
      // ran; an unreadable one here means it is not ours to judge.
    }
  }

  shapes.set(context, shape);
  return shape;
}

const archivedLookups = new WeakMap<object, Map<string, Promise<boolean>>>();

function isArchived(
  context: GraphQLContext,
  campaignId: string,
): Promise<boolean> {
  // Keyed on the request cache rather than the context: a subscription's
  // context lives as long as the stream, while its request cache is replaced
  // per event, so the answer cannot outlive the event that read it.
  const scope: object = context.requestCache ?? context;
  let perContext = archivedLookups.get(scope);
  if (!perContext) {
    perContext = new Map();
    archivedLookups.set(scope, perContext);
  }

  let lookup = perContext.get(campaignId);
  if (!lookup) {
    lookup = context.campaignService
      .getCampaignById(campaignId)
      .then((campaign) => campaign?.ArchivedAt != null);
    perContext.set(campaignId, lookup);
  }

  return lookup;
}

/**
 * An archived campaign is read-only. Archiving used to only hide the
 * campaign from the dashboard: a member reloading its URL, or any API/MCP
 * token, got the whole desktop back and could keep writing to it.
 *
 * Decided per operation rather than per resolver, for the same reason the
 * read-only token check is (apiTokenScope.ts): every campaign-scoped write
 * already funnels through requireCampaignMember, and a list of the writes
 * would hold only until someone added one. Queries stay available — the
 * content is still the members' to read — and so do the handful of
 * per-viewer mutations above. A subscription is refused when it opens, which
 * is the only time requireCampaignMember sees it; one already open is ended
 * by publishCampaignArchived.
 */
export async function requireCampaignWritable(
  context: GraphQLContext,
  campaignId: string,
): Promise<void> {
  const shape = readShape(context);

  if (shape.kind === "query") {
    return;
  }

  if (shape.kind === "mutation" && shape.allowedOnArchived) {
    return;
  }

  if (await isArchived(context, campaignId)) {
    throw new ValidationError(ARCHIVED_CAMPAIGN_MESSAGE);
  }
}
