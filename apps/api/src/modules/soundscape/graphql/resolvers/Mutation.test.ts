import { beforeEach, describe, expect, it, vi } from "vitest";
import { Mutation } from "./Mutation";
import type { AudioTrackService } from "../../application/AudioTrackService";
import {
  makeAudioTrackService,
  makeContext,
  makeTrack,
} from "./soundscapeTestContext";

let audioTrackService: AudioTrackService;

function makeUpload() {
  return {
    campaignId: "campaign-1",
    file: {
      name: "tavern.mp3",
      type: "audio/mpeg",
      size: 4096,
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as File,
    durationSeconds: 128,
  };
}

beforeEach(() => {
  audioTrackService = makeAudioTrackService();
});

describe("soundscape Mutation.uploadAudioTrack", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext(audioTrackService, {}, null);

    await expect(
      Mutation.uploadAudioTrack(undefined, makeUpload(), context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(audioTrackService.uploadTrack).not.toHaveBeenCalled();
  });

  it.each(["PLAYER", "OBSERVER"] as const)("rejects %s", async (role) => {
    const context = makeContext(audioTrackService, { "campaign-1": role });

    await expect(
      Mutation.uploadAudioTrack(undefined, makeUpload(), context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(audioTrackService.uploadTrack).not.toHaveBeenCalled();
  });

  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] as const)(
    "allows %s",
    async (role) => {
      const context = makeContext(audioTrackService, { "campaign-1": role });

      await Mutation.uploadAudioTrack(undefined, makeUpload(), context);

      expect(audioTrackService.uploadTrack).toHaveBeenCalledWith(
        expect.objectContaining({
          campaignId: "campaign-1",
          durationSeconds: 128,
        }),
      );
    },
  );
});

describe("soundscape id-addressed mutations", () => {
  // The trap counters/guards.ts calls out: these mutations take an id and no
  // campaignId, so the guard has to resolve the campaign from the loaded row.
  // A caller who manages campaign-2 must not reach a track in campaign-1.
  it.each([
    ["renameAudioTrack", () => Mutation.renameAudioTrack],
    ["deleteAudioTrack", () => Mutation.deleteAudioTrack],
  ])(
    "%s guards on the track's own campaign, not the caller's",
    async (_name, get) => {
      const track = makeTrack("campaign-1");
      vi.mocked(audioTrackService.getTrack).mockResolvedValue(track);
      const context = makeContext(audioTrackService, { "campaign-2": "OWNER" });

      await expect(
        get()(
          undefined,
          { id: track.Id.toString(), name: "Renamed" } as never,
          context,
        ),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });

      expect(audioTrackService.renameTrack).not.toHaveBeenCalled();
      expect(audioTrackService.deleteTrack).not.toHaveBeenCalled();
    },
  );

  it("renames when the caller manages the track's own campaign", async () => {
    const track = makeTrack("campaign-1");
    vi.mocked(audioTrackService.getTrack).mockResolvedValue(track);
    const context = makeContext(audioTrackService, {
      "campaign-1": "STORYTELLER",
    });

    await Mutation.renameAudioTrack(
      undefined,
      { id: track.Id.toString(), name: "Tavern — quiet" },
      context,
    );

    expect(audioTrackService.renameTrack).toHaveBeenCalledWith(
      track.Id.toString(),
      "Tavern — quiet",
    );
  });

  it("deletes when the caller manages the track's own campaign", async () => {
    const track = makeTrack("campaign-1");
    vi.mocked(audioTrackService.getTrack).mockResolvedValue(track);
    const context = makeContext(audioTrackService, { "campaign-1": "OWNER" });

    await expect(
      Mutation.deleteAudioTrack(
        undefined,
        { id: track.Id.toString() },
        context,
      ),
    ).resolves.toBe(true);
    expect(audioTrackService.deleteTrack).toHaveBeenCalledWith(
      track.Id.toString(),
    );
  });

  // An add racing the delete can insert a channel after the purge, which the
  // FK cascade then removes inside the database. Publishing only when the
  // purge found something left every listener holding that dead channel.
  it("publishes the mix after a delete even when no channel was purged", async () => {
    const track = makeTrack("campaign-1");
    vi.mocked(audioTrackService.getTrack).mockResolvedValue(track);
    const context = makeContext(audioTrackService, { "campaign-1": "OWNER" });

    await Mutation.deleteAudioTrack(
      undefined,
      { id: track.Id.toString() },
      context,
    );

    expect(context.pubSub.publish).toHaveBeenCalled();
  });
});
