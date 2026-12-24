import { beforeEach, describe, expect, it } from "vitest";
import { Query } from "./Query";
import type { AudioTrackService } from "../../application/AudioTrackService";
import {
  MAX_LIBRARY_BYTES,
  MAX_TRACKS_PER_CAMPAIGN,
} from "../../application/AudioTrackService";
import { makeAudioTrackService, makeContext } from "./soundscapeTestContext";

let audioTrackService: AudioTrackService;

beforeEach(() => {
  audioTrackService = makeAudioTrackService();
});

describe("soundscape Query.campaignAudioTracks", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext(audioTrackService, {}, null);

    await expect(
      Query.campaignAudioTracks(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(audioTrackService.listByCampaign).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member", async () => {
    const context = makeContext(audioTrackService, {});

    await expect(
      Query.campaignAudioTracks(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(audioTrackService.listByCampaign).not.toHaveBeenCalled();
  });

  // Membership is the whole bar here, unlike counters: a player has to be able
  // to see what the track they are hearing is called.
  it.each([
    "OWNER",
    "STORYTELLER",
    "CO_STORYTELLER",
    "PLAYER",
    "OBSERVER",
  ] as const)("allows %s to list the library", async (role) => {
    const context = makeContext(audioTrackService, { "campaign-1": role });

    await Query.campaignAudioTracks(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(audioTrackService.listByCampaign).toHaveBeenCalledWith("campaign-1");
  });
});

describe("soundscape Query.campaignAudioLibraryUsage", () => {
  it.each(["PLAYER", "OBSERVER"] as const)(
    "rejects %s, who has no MANAGE_SOUNDSCAPE",
    async (role) => {
      const context = makeContext(audioTrackService, { "campaign-1": role });

      await expect(
        Query.campaignAudioLibraryUsage(
          undefined,
          { campaignId: "campaign-1" },
          context,
        ),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
      expect(audioTrackService.usageForCampaign).not.toHaveBeenCalled();
    },
  );

  it("returns usage alongside the caps it is measured against", async () => {
    const context = makeContext(audioTrackService, {
      "campaign-1": "STORYTELLER",
    });

    const usage = await Query.campaignAudioLibraryUsage(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    // The caps travel with the figures so a client never hardcodes a number
    // that only the server actually enforces.
    expect(usage).toEqual({
      trackCount: 2,
      totalBytes: 4096,
      maxTracks: MAX_TRACKS_PER_CAMPAIGN,
      maxBytes: MAX_LIBRARY_BYTES,
    });
  });

  it("does not answer for a campaign the caller manages elsewhere", async () => {
    const context = makeContext(audioTrackService, { "campaign-2": "OWNER" });

    await expect(
      Query.campaignAudioLibraryUsage(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });
});
