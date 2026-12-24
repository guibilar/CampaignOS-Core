import { OnEventWindowForceOpenedDocument } from "../gql/graphql";
import { useBroadcastListener } from "../hooks/useBroadcastListener";
import { useOpenEventWindow } from "../hooks/useOpenEventWindow";

export interface ForceOpenEventListenerProps {
  campaignId: string;
}

// Receiving half of the Storyteller's forceOpenEventWindow push: opens the
// event's window on this client, through the same useOpenEventWindow the
// Timeline window and the entity Timeline tab go through. Mounted once per
// campaign inside DesktopWindowsContext.Provider (CampaignDesktopPage,
// alongside ForceOpenEntityListener) so it's always active regardless of
// which window currently has focus.
//
// No role gate: the server's subscription resolver only ever delivers to a
// client the Storyteller actually targeted, so every campaign member
// subscribes unconditionally.
//
// The difference from ForceOpenEntityListener, which is the whole point of
// the event design: no payload is seeded into the window. The subscription
// carries id and title only — the id to open under, the title for the
// titlebar — and EventWindow then fetches the body through the normal
// event(id) query like any other reader, because the server persisted the
// event as PUBLIC before publishing. The entity twin has to hand its window
// the whole entity precisely because it *didn't* do that.
export function ForceOpenEventListener({
  campaignId,
}: ForceOpenEventListenerProps) {
  const openEventWindow = useOpenEventWindow(campaignId);

  useBroadcastListener({
    query: OnEventWindowForceOpenedDocument,
    variables: { campaignId },
    pause: !campaignId,
    select: (data) => data.eventWindowForceOpened,
    // A push must not take the player's keyboard focus with it.
    onBroadcast: (event) =>
      openEventWindow(event.id, event.title, { focus: "if-idle" }),
  });

  return null;
}
