import { OnForceSyncViewportDocument } from "../gql/graphql";
import { useBroadcastListener } from "../hooks/useBroadcastListener";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { useMapFocus } from "../lib/MapFocusContext";

export interface ForceSyncViewportListenerProps {
  campaignId: string;
  // False when the campaign has switched the Maps window off: nothing would
  // draw it, so there is nowhere for the view to land.
  mapsEnabled: boolean;
}

// Receiving half of a Storyteller's "sync view to players". It used to live
// inside MapsWindow, whose content unmounts while minimized or closed (and
// the mobile shell only mounts the app in front) — so a player who wasn't
// looking at the map got nothing while the Storyteller was told the view had
// synced. Mounted once per campaign beside the force-open listeners; it hands
// the view to MapsWindow through MapFocusContext and opens or raises the Maps
// window so there is a map for it to land on.
//
// No role gate: the server only delivers to members the Storyteller
// targeted.
export function ForceSyncViewportListener({
  campaignId,
  mapsEnabled,
}: ForceSyncViewportListenerProps) {
  const { pushSync } = useMapFocus();
  const { layout, toggle, restoreWindow, bringToFront } = useDesktopWindows();

  useBroadcastListener({
    query: OnForceSyncViewportDocument,
    variables: { campaignId },
    pause: !campaignId || !mapsEnabled,
    select: (data) => data.forceSyncViewport,
    onBroadcast: (event) => {
      pushSync({
        mapId: event.mapId,
        viewport: { center: event.center, zoom: event.zoom },
      });
      const maps = layout.maps;
      if (!maps || maps.hidden) {
        toggle("maps");
      } else if (maps.minimized) {
        restoreWindow("maps");
      } else {
        bringToFront("maps");
      }
    },
  });

  return null;
}
