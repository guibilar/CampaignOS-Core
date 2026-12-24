import { existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";

import { streamFile } from "./fileStream";

import { verifySharedImageToken } from "../modules/sharedImages/application/sharedImageToken";
import {
  contentTypeFor,
  getRequester,
  isCampaignMember,
  ownerIdFor,
  resolveUploadPath,
  uploadOwners,
} from "./uploadsStaticHandler";

const SHARED_IMAGES_PREFIX = "/shared-images/";

export function isSharedImageRequest(url: string): boolean {
  return url.startsWith(SHARED_IMAGES_PREFIX);
}

/**
 * Serves a file a Storyteller pushed to players through
 * `forceOpenImageWindow`, addressed by a signed grant instead of by its real
 * path.
 *
 * The sibling of `serveUpload`, and the differences are the point:
 *
 * - **The path is not in the URL.** That is the whole reason this route
 *   exists. `/uploads/<entityId>/<uuid>.png` names the record in the `src`
 *   attribute and in the network panel, so a player told nothing about where
 *   an image came from could read the id off the DOM. Here the URL is a
 *   token; the path comes out of it after the signature is checked.
 * - **The owner's visibility is not consulted.** Sharing is how a
 *   Storyteller shows players a file whose record they cannot read, so the
 *   record's own gate (a hidden NPC, a hidden map) deliberately does not
 *   apply. The owner is still re-derived, though, and has to belong to the
 *   campaign the grant names: a grant outlives the record it was minted
 *   from by up to its expiry, and the record being deleted — or the file
 *   ending up under some other owner — is exactly when it must stop working.
 *
 * What does NOT change is who may read it. The token proves which file, not
 * who the reader is: authentication and campaign membership are re-checked
 * here exactly as they are for `/uploads`, so a player removed from the table
 * loses the image immediately rather than when the token expires. A token is
 * therefore never a capability on its own — pasting one somewhere public
 * shares nothing with anyone outside the campaign.
 *
 * Images only: no Range handling, no ETag, no cache. `serveUpload` grew all
 * three for audio, and none of it applies to a portrait held open on a
 * desktop.
 */
export async function serveSharedImage(
  req: IncomingMessage,
  res: ServerResponse,
  uploadsDir: string,
): Promise<void> {
  const url = req.url ?? "";

  // Authenticate before touching the filesystem or the token, same order and
  // same reason as serveUpload: an unauthenticated caller must not be able to
  // tell a real token from a forged one, and must not be able to drive a
  // synchronous stat from the request listener.
  const requester = await getRequester(req);

  if (!requester) {
    res.writeHead(401);
    res.end("Unauthorized");
    return;
  }

  const token = url
    .split("?", 1)[0]
    .slice(SHARED_IMAGES_PREFIX.length)
    .split("/")[0];
  const grant = token ? verifySharedImageToken(token) : null;

  if (!grant) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  if (
    !requester.allowsCampaign(grant.campaignId) ||
    !(await isCampaignMember(grant.campaignId, requester.userId))
  ) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  // Re-resolved through the same escape check the uploads route uses. The
  // path was written by us and validated before signing, so this should never
  // reject — which is precisely why it is cheap to keep: it is the assertion
  // that would catch a future caller minting a grant from somewhere else.
  const path = resolveUploadPath(grant.path, uploadsDir);
  const ownerId = path ? ownerIdFor(path, uploadsDir) : null;
  const ownerCampaignId = ownerId
    ? await uploadOwners.campaignIdForUpload(ownerId)
    : null;

  if (!path || ownerCampaignId !== grant.campaignId) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  const stats = existsSync(path) ? statSync(path) : null;

  if (!stats?.isFile()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  res.writeHead(200, {
    "Content-Type": contentTypeFor(path),
    "X-Content-Type-Options": "nosniff",
    // Campaign content behind a membership check, so never a shared cache;
    // and no-store like every image /uploads serves, so the check runs again
    // on every view rather than at most once per expiry.
    "Cache-Control": "private, no-store",
  });
  streamFile(res, path);
}
