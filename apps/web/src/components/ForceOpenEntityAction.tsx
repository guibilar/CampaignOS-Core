import { useMutation } from "urql";

import { ForceOpenEntityWindowDocument } from "../gql/graphql";
import { formatGraphQLError } from "../lib/graphqlError";
import type {
  BroadcastableMember,
  BroadcastTarget,
} from "../lib/broadcastTarget";
import { BroadcastAction } from "./BroadcastAction";

export interface ForceOpenEntityActionProps {
  campaignId: string;
  entityId: string;
  members: BroadcastableMember[];
  // Distinguishes this instance's picker id when several are rendered at once
  // (one per open entity window).
  idPrefix: string;
}

// Storyteller-tier "push this entity's window onto a player's screen"
// trigger (KAN-133 side B). Lives in the window's titlebar (registered via
// useWindowTitleBarAction from EntityWindow) rather than the Overview tab — a
// window-level action shouldn't disappear when the Storyteller switches to
// Relationships or Notes. Callers are responsible for only rendering this for
// a Storyteller-tier role (OWNER/STORYTELLER/CO_STORYTELLER) — it does not
// gate itself.
//
// The panel itself is BroadcastAction now, shared with the event and image
// pushes; what stays here is the mutation and its copy.
export function ForceOpenEntityAction({
  campaignId,
  entityId,
  members,
  idPrefix,
}: ForceOpenEntityActionProps) {
  const [state, forceOpenEntityWindow] = useMutation(
    ForceOpenEntityWindowDocument,
  );

  async function handleSend(target: BroadcastTarget) {
    const result = await forceOpenEntityWindow({
      input: { campaignId, entityId, target },
    });

    return Boolean(result.data?.forceOpenEntityWindow);
  }

  return (
    <BroadcastAction
      label="Open for player(s)"
      idPrefix={`${idPrefix}-force-open`}
      members={members}
      fetching={state.fetching}
      error={formatGraphQLError(state.error)}
      successCopy="Opened."
      onSend={handleSend}
    />
  );
}
