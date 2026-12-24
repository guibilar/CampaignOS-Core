import { useState } from "react";
import { useMutation } from "urql";
import { Input } from "@campaignos/ui";

import { ForceOpenImageWindowDocument } from "../gql/graphql";
import { formatGraphQLError } from "../lib/graphqlError";
import type {
  BroadcastableMember,
  BroadcastTarget,
} from "../lib/broadcastTarget";
import { BroadcastAction } from "./BroadcastAction";

export interface ShareImageActionProps {
  campaignId: string;
  // The `/uploads/<ownerId>/<file>` path the image is stored at — what every
  // `image` field in the schema returns. It goes to the server and no further:
  // what reaches the players is a signed grant that does not contain it.
  imagePath: string;
  members: BroadcastableMember[];
  // Distinguishes this instance's picker id when several image windows are
  // open at once.
  idPrefix: string;
}

// Storyteller-tier "show the party this picture" trigger, registered into an
// image window's titlebar by ImageWindow. Callers are responsible for only
// rendering this for a Storyteller-tier role — it does not gate itself.
//
// The third push trigger, and the one that pushes the least: its siblings open
// a record on a player's screen, and this opens an image with nothing attached
// that says whose it is. That is the whole reason it exists as its own action
// rather than as a mode of the other two — a Storyteller showing the party a
// portrait is very often doing it *because* they don't want to say who it is
// yet, and "Open for player(s)" on the entity would say so in the titlebar.
export function ShareImageAction({
  campaignId,
  imagePath,
  members,
  idPrefix,
}: ShareImageActionProps) {
  const [caption, setCaption] = useState("");
  const [state, forceOpenImageWindow] = useMutation(
    ForceOpenImageWindowDocument,
  );

  async function handleSend(target: BroadcastTarget) {
    const result = await forceOpenImageWindow({
      input: { campaignId, imagePath, caption, target },
    });

    return Boolean(result.data?.forceOpenImageWindow);
  }

  return (
    <BroadcastAction
      label="Show to players"
      idPrefix={`${idPrefix}-share-image`}
      members={members}
      fetching={state.fetching}
      error={formatGraphQLError(state.error)}
      successCopy="Shown."
      onSend={handleSend}
    >
      {/* The only push that takes an extra field, because it is the only one
          whose window has no title of its own to fall back on: the source is
          deliberately withheld, so either the Storyteller names the thing or
          it arrives as a bare "Shared image". Optional — a wordless reveal is
          a perfectly good reveal. */}
      <Input
        id={`${idPrefix}-share-image-caption`}
        aria-label="Caption (optional)"
        placeholder="Caption (optional)"
        value={caption}
        maxLength={120}
        disabled={state.fetching}
        onChange={(event) => setCaption(event.target.value)}
      />
    </BroadcastAction>
  );
}
