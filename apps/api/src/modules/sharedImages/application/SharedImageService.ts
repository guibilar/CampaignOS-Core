import { createHash } from "node:crypto";

import {
  ForbiddenError,
  ValidationError,
  type CampaignRole,
} from "@campaignos/domain";

import { signSharedImageToken } from "./sharedImageToken";
import { mayReadUploadGate, type UploadGate } from "./uploadGate";

/**
 * Where a stored upload lives, campaign-wise.
 *
 * A port rather than a Prisma call, for the usual reason — but note the
 * second one specific to this module: the same question is asked by the HTTP
 * route that serves `/uploads`, and the answer is a list of every record type
 * that can own a file. Two copies of that list would drift, and the copy that
 * drifted would be an access-control check.
 */
export interface UploadOwnerLookup {
  /** The campaign an upload directory belongs to, or null for anything else
   * (an avatar, or an id that owns nothing). */
  campaignIdForUpload(ownerId: string): Promise<string | null>;
  /**
   * The owner of one stored file, with its owning record's read rule. The
   * full url is passed so a legacy map image stored under the campaign's own
   * directory is matched to its map, exactly as the uploads route does.
   */
  findOwner(
    ownerId: string,
    uploadUrl?: string,
  ): Promise<
    | { kind: "campaign"; campaignId: string; gate?: UploadGate }
    | { kind: "avatar" }
    | null
  >;
}

/** Who is sharing, as their membership of the campaign being shared into. */
export interface ImageSharer {
  userId: string;
  role: CampaignRole;
}

/**
 * An image handed to players with nothing attached that names where it came
 * from.
 *
 * `url` is a `/shared-images/<token>` path, not the `/uploads/<ownerId>/…`
 * one the file really lives at — see `share` below for why the difference is
 * the entire feature.
 */
export interface SharedImage {
  id: string;
  url: string;
}

/**
 * The shape every path this API mints has: `/uploads/<ownerId>/<file>` (see
 * LocalImageStore.save). Anything else is rejected outright rather than
 * normalized — a caller passing something of another shape is either
 * confused or probing, and neither deserves a best effort.
 */
const UPLOAD_PATH = /^\/uploads\/([A-Za-z0-9_-]+)\/([A-Za-z0-9._-]+)$/;

/**
 * A stable, opaque handle for one stored image.
 *
 * Stable so that pushing the same image twice focuses the window a player
 * already has open instead of stacking a second copy — a signed token cannot
 * do that job, since every mint produces a different string. Hashed rather
 * than the path itself because the path is the thing this feature exists to
 * withhold.
 */
function sharedImageId(path: string): string {
  return createHash("sha256").update(path).digest("hex").slice(0, 32);
}

/**
 * Turns a stored image into something a Storyteller can put on a player's
 * screen without also telling them whose picture it is.
 *
 * Two things stand in the way of just handing players the `/uploads` path.
 * That route gates a file on its owning record, so a hidden NPC's portrait or
 * a hidden map's image is refused to a Player outright (see
 * uploadsStaticHandler's `mayReadOwner`). And even where it would serve the
 * bytes, it would put `/uploads/<entityId>/<uuid>.png` in the DOM and the
 * network panel, and that first path segment is the id of the very NPC, note,
 * event or map the Storyteller chose not to name. Hiding the window's title while leaving the
 * id in the `src` is a curtain with the label still stitched to the outside.
 *
 * So the broadcast carries a signed grant instead, and the file is served
 * back through a route that reads the real path out of it. What reaches the
 * client is a token; what the token authorizes is one file, for members of
 * one campaign, for a bounded time.
 */
export class SharedImageService {
  constructor(private readonly uploadOwners: UploadOwnerLookup) {}

  /**
   * Validates that `imagePath` is a file this campaign owns and mints a
   * shareable handle for it.
   *
   * The ownership check is not a formality. Without it a Storyteller of one
   * campaign could name a path under another campaign's directory and mint a
   * grant reading "campaignId: mine" over it. The serving route re-checks
   * the same thing on every read (a grant outlives the record it came from),
   * but this is the only point where the caller's authority over
   * `campaignId` has just been established, so a grant that could never be
   * honoured is refused here rather than minted.
   */
  async share(
    campaignId: string,
    imagePath: string,
    sharer: ImageSharer,
  ): Promise<SharedImage> {
    await this.requireReadableUpload(campaignId, imagePath, sharer);

    return {
      id: sharedImageId(imagePath),
      url: `/shared-images/${signSharedImageToken({ path: imagePath, campaignId })}`,
    };
  }

  /**
   * Refuses a path the caller could not pass on: one that is not this
   * campaign's, or whose record is hidden from them. Also asked before an
   * entity's `image` is pointed at a stored file, since a reveal of that
   * entity serves its image to people who cannot read the entity.
   */
  async requireReadableUpload(
    campaignId: string,
    imagePath: string,
    reader: ImageSharer,
  ): Promise<void> {
    const match = UPLOAD_PATH.exec(imagePath);

    if (!match) {
      throw new ValidationError("That is not an uploaded image path.");
    }

    const owner = await this.uploadOwners.findOwner(match[1], imagePath);

    // One message for "belongs to another campaign", for "belongs to
    // nothing" and for "you may not read it", deliberately: distinguishing
    // them would answer whether an id exists, which is the existence oracle
    // the uploads route goes out of its way to avoid being.
    //
    // The sharer must be able to read the file themselves. A share
    // deliberately skips the record's visibility for its recipients — that is
    // the feature — but it is not a way for a broadcaster to pass on a file
    // its own record hides from them, such as an attachment on a handout
    // addressed to other people.
    if (
      owner?.kind !== "campaign" ||
      owner.campaignId !== campaignId ||
      (owner.gate !== undefined &&
        !mayReadUploadGate(owner.gate, reader.role, reader.userId))
    ) {
      throw new ForbiddenError("That image does not belong to this campaign.");
    }
  }
}
