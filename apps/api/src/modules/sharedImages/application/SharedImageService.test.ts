import { describe, expect, it, vi } from "vitest";

import { SharedImageService } from "./SharedImageService";
import type { ImageSharer, UploadOwnerLookup } from "./SharedImageService";
import type { UploadGate } from "./uploadGate";
import { verifySharedImageToken } from "./sharedImageToken";

function makeLookup(
  campaignId: string | null,
  gate?: UploadGate,
): UploadOwnerLookup {
  return {
    campaignIdForUpload: vi.fn().mockResolvedValue(campaignId),
    findOwner: vi
      .fn()
      .mockResolvedValue(
        campaignId ? { kind: "campaign", campaignId, gate } : null,
      ),
  };
}

const storyteller: ImageSharer = { userId: "user-st", role: "STORYTELLER" };

describe("SharedImageService.share", () => {
  const path = "/uploads/entity-1/portrait.png";

  it("mints a /shared-images URL carrying the path in a signed grant", async () => {
    const service = new SharedImageService(makeLookup("campaign-1"));

    const image = await service.share("campaign-1", path, storyteller);

    expect(image.url.startsWith("/shared-images/")).toBe(true);
    expect(
      verifySharedImageToken(image.url.slice("/shared-images/".length)),
    ).toEqual({ path, campaignId: "campaign-1" });
  });

  // The whole point of the feature: nothing a player receives names the
  // record the picture hangs off.
  it("puts neither the path nor the owning record's id in what it returns", async () => {
    const service = new SharedImageService(makeLookup("campaign-1"));

    const image = await service.share("campaign-1", path, storyteller);

    expect(image.url).not.toContain("entity-1");
    expect(image.url).not.toContain("/uploads/");
    expect(image.id).not.toContain("entity-1");
  });

  it("gives the same image the same id every time, so a re-push focuses one window", async () => {
    const service = new SharedImageService(makeLookup("campaign-1"));

    const first = await service.share("campaign-1", path, storyteller);
    const second = await service.share("campaign-1", path, storyteller);

    expect(second.id).toBe(first.id);
    expect(
      (
        await service.share(
          "campaign-1",
          "/uploads/entity-1/other.png",
          storyteller,
        )
      ).id,
    ).not.toBe(first.id);
  });

  it("refuses a file owned by another campaign", async () => {
    const service = new SharedImageService(makeLookup("campaign-2"));

    await expect(
      service.share("campaign-1", path, storyteller),
    ).rejects.toThrow(/does not belong to this campaign/);
  });

  // Same message as the wrong-campaign case above, deliberately: telling the
  // two apart would answer whether an id exists.
  it("refuses a path that owns nothing, indistinguishably", async () => {
    const service = new SharedImageService(makeLookup(null));

    await expect(
      service.share("campaign-1", path, storyteller),
    ).rejects.toThrow(/does not belong to this campaign/);
  });

  it.each([
    ["an absolute URL", "https://attacker.example/pixel.png"],
    ["another route on this API", "/shared-images/whatever"],
    ["a traversal", "/uploads/entity-1/../../etc/passwd"],
    ["a nested path", "/uploads/entity-1/nested/portrait.png"],
    ["a bare directory", "/uploads/entity-1"],
    ["an empty string", ""],
  ])("rejects %s before it ever looks up an owner", async (_label, input) => {
    const lookup = makeLookup("campaign-1");
    const service = new SharedImageService(lookup);

    await expect(
      service.share("campaign-1", input, storyteller),
    ).rejects.toThrow(/not an uploaded image path/);
    expect(lookup.findOwner).not.toHaveBeenCalled();
  });

  // A share skips the record's visibility for its recipients, but never for
  // the sharer: a broadcaster can't pass on a file its own record hides from
  // them, such as an attachment on a handout addressed to other people.
  it("refuses a file the sharer cannot read themselves, indistinguishably", async () => {
    const service = new SharedImageService(
      makeLookup("campaign-1", {
        kind: "note",
        authorId: "user-other",
        visibility: "TARGETED",
        recipientIds: ["user-player"],
      }),
    );

    await expect(
      service.share("campaign-1", "/uploads/note-1/handout.png", storyteller),
    ).rejects.toThrow(/does not belong to this campaign/);
  });

  it("shares a gated file the sharer can read, whatever its visibility to players", async () => {
    const service = new SharedImageService(
      makeLookup("campaign-1", {
        kind: "entity",
        visibility: "STORYTELLER",
        ownerUserId: null,
      }),
    );

    await expect(
      service.share("campaign-1", path, storyteller),
    ).resolves.toMatchObject({
      url: expect.stringMatching(/^\/shared-images\//),
    });
  });

  it("passes the full path so a legacy campaign-directory map image is matched", async () => {
    const lookup = makeLookup("campaign-1");
    const service = new SharedImageService(lookup);

    await service.share(
      "campaign-1",
      "/uploads/campaign-1/map.png",
      storyteller,
    );

    expect(lookup.findOwner).toHaveBeenCalledWith(
      "campaign-1",
      "/uploads/campaign-1/map.png",
    );
  });
});
