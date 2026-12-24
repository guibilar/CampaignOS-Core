import { useMutation } from "urql";
import { AlertTriangle } from "lucide-react";
import { Icon } from "@campaignos/ui";

import { ForceOpenEventWindowDocument } from "../gql/graphql";
import type { EventVisibility } from "../gql/graphql";
import { formatGraphQLError } from "../lib/graphqlError";
import type {
  BroadcastableMember,
  BroadcastTarget,
} from "../lib/broadcastTarget";
import { BroadcastAction } from "./BroadcastAction";

export interface ForceOpenEventActionProps {
  campaignId: string;
  eventId: string;
  visibility: EventVisibility;
  members: BroadcastableMember[];
  // Distinguishes this instance's picker id when several are rendered at once
  // (one per open event window).
  idPrefix: string;
}

// Storyteller-tier "push this event's window onto a player's screen" trigger,
// the timeline twin of ForceOpenEntityAction. Lives in the window's titlebar
// (registered via useWindowTitleBarAction from EventWindow) so it doesn't move
// around as the body scrolls. Callers are responsible for only rendering this
// for a Storyteller-tier role (OWNER/STORYTELLER/CO_STORYTELLER) — it does not
// gate itself.
//
// What distinguishes this one from its two siblings is the warning: unlike
// them it has a persisted side effect, and the Storyteller needs to read that
// before sending, not after.
export function ForceOpenEventAction({
  campaignId,
  eventId,
  visibility,
  members,
  idPrefix,
}: ForceOpenEventActionProps) {
  const [state, forceOpenEventWindow] = useMutation(
    ForceOpenEventWindowDocument,
  );

  async function handleSend(target: BroadcastTarget) {
    const result = await forceOpenEventWindow({
      input: { campaignId, eventId, target },
    });

    return Boolean(result.data?.forceOpenEventWindow);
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
      // Warned rather than blocked, and warned here rather than in a second
      // confirmation step. The middle sentence is the load-bearing one: the
      // picker directly below this says "one player" while the reveal says
      // "everyone", and that mismatch is the thing a Storyteller will
      // otherwise get wrong.
      warning={
        visibility === "STORYTELLER" ? (
          <>
            <Icon icon={AlertTriangle} size={14} aria-hidden="true" />
            <span>
              <strong>This event is Storyteller only.</strong> Sending it makes
              it public — every Player and Observer will see it on the timeline,
              not just the one you pick here. This can&rsquo;t be undone from
              here; you&rsquo;d have to hide it again from the event&rsquo;s
              edit form.
            </span>
          </>
        ) : undefined
      }
    />
  );
}
