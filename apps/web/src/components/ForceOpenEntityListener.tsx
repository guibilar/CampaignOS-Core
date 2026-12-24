import { OnEntityWindowForceOpenedDocument } from "../gql/graphql";
import { useBroadcastListener } from "../hooks/useBroadcastListener";
import { useOpenEntityWindow } from "../hooks/useOpenEntityWindow";

export interface ForceOpenEntityListenerProps {
  campaignId: string;
}

// KAN-133 side A: listens for a Storyteller's forceOpenEntityWindow
// broadcast (KAN-132) and opens the entity's window on this client, using
// the same useOpenEntityWindow every other entity-opening callsite goes
// through (the start menu, EntityWindow's Relationships tab,
// RelationshipGraphWindow). Mounted once per campaign inside
// DesktopWindowsContext.Provider (CampaignDesktopPage, alongside
// AppCommandPalette) so it's always active regardless of which window
// currently has focus — same "always mounted" placement as
// useWorkspaceStateSync.
//
// No role gate: the server-side subscription resolver only ever delivers a
// payload to a client the Storyteller actually targeted (allPlayers or a
// specific userId, KAN-132), so every campaign member subscribes
// unconditionally and renders whatever arrives without re-checking
// visibility client-side, per KAN-132/KAN-131's documented exception.
export function ForceOpenEntityListener({
  campaignId,
}: ForceOpenEntityListenerProps) {
  const openEntityWindow = useOpenEntityWindow(campaignId);

  useBroadcastListener({
    query: OnEntityWindowForceOpenedDocument,
    variables: { campaignId },
    pause: !campaignId,
    select: (data) => data.entityWindowForceOpened,
    // A push arrives while the player is doing something else; it must not
    // take their keyboard focus with it.
    onBroadcast: (entity) =>
      openEntityWindow(entity, { focus: "if-idle", revealed: true }),
  });

  return null;
}
