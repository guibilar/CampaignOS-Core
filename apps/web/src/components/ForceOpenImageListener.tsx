import { OnImageWindowForceOpenedDocument } from "../gql/graphql";
import { useBroadcastListener } from "../hooks/useBroadcastListener";
import { useOpenImageWindow } from "../hooks/useOpenImageWindow";

export interface ForceOpenImageListenerProps {
  campaignId: string;
}

// Receiving half of the Storyteller's "Show to players" push: opens a bare
// image window on this client, through the same useOpenImageWindow the
// entity portrait and the event illustration go through. Mounted once per
// campaign inside DesktopWindowsContext.Provider (CampaignDesktopPage,
// alongside its two force-open siblings) so it's always active regardless of
// which window currently has focus.
//
// No role gate: the server's subscription resolver only ever delivers to a
// client the Storyteller actually targeted, so every campaign member
// subscribes unconditionally.
//
// The difference from the other two listeners is what the window is *not*
// told. There is no record id, no name and no path — the payload is a signed
// URL, an opaque id to key the window on, and whatever caption the Storyteller
// typed. A player who opens dev tools finds a token, not the id of the NPC
// whose portrait they are looking at, which is the entire point of the
// feature. `campaignId` is deliberately not passed through to the window: a
// recipient has nothing to re-share and gets no share action.
export function ForceOpenImageListener({
  campaignId,
}: ForceOpenImageListenerProps) {
  const openImageWindow = useOpenImageWindow();

  useBroadcastListener({
    query: OnImageWindowForceOpenedDocument,
    variables: { campaignId },
    pause: !campaignId,
    select: (data) => data.imageWindowForceOpened,
    onBroadcast: (image) =>
      openImageWindow({
        key: `shared-${image.id}`,
        title: image.caption ?? "Shared image",
        path: image.url,
        alt: image.caption ?? "Shared image",
        // A push must not take the player's keyboard focus with it.
        focus: "if-idle",
      }),
  });

  return null;
}
