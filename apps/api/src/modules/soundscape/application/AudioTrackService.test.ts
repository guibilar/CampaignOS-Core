import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AudioTrack,
  AudioTrackId,
  MAX_AUDIO_TRACK_NAME_LENGTH,
  NotFoundError,
  ValidationError,
} from "@campaignos/domain";
import type { AudioTrackRepository } from "@campaignos/domain";
import type { UploadableFile } from "../../entities/infrastructure/LocalImageStore";
import {
  AudioTrackService,
  MAX_LIBRARY_BYTES,
  MAX_TRACKS_PER_CAMPAIGN,
} from "./AudioTrackService";
import type { AudioFileStore } from "./AudioTrackService";

function makeRepository(): AudioTrackRepository {
  const repository: AudioTrackRepository = {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    usageForCampaign: vi.fn().mockResolvedValue({
      trackCount: 0,
      totalBytes: 0,
    }),
    create: vi.fn(),
    // Behaves as the real one does — read usage, let the check refuse, then
    // insert — routed through the two mocks above so a test can steer usage
    // and observe the insert without caring which path took it.
    createWithinQuota: vi.fn(async (track, assertWithinQuota) => {
      assertWithinQuota(await repository.usageForCampaign(track.CampaignId));
      await repository.create(track);
    }),
    update: vi.fn(),
    delete: vi.fn(),
  };
  return repository;
}

function makeFileStore(): AudioFileStore {
  return {
    // The store reports what it measured, not what the caller declared —
    // that measurement is what the quota is charged and what the row records.
    save: vi.fn().mockResolvedValue({
      url: "/uploads/campaign-1/stored.mp3",
      sizeBytes: 1_000_000,
      mimeType: "audio/mpeg",
    }),
    // Resolved, not a bare vi.fn(): the upload path chains .catch() onto this
    // so a cleanup failure cannot mask the original error, and a stub
    // returning undefined would make that line throw for the wrong reason.
    delete: vi.fn().mockResolvedValue(undefined),
  };
}

function makeFile(overrides: Partial<UploadableFile> = {}): UploadableFile {
  return {
    name: "tavern_busy.mp3",
    type: "audio/mpeg",
    size: 1_000_000,
    arrayBuffer: async () => new ArrayBuffer(0),
    ...overrides,
  };
}

function makeTrack(overrides: Partial<{ name: string; url: string }> = {}) {
  return AudioTrack.rehydrate({
    id: AudioTrackId.create(),
    campaignId: "campaign-1",
    name: overrides.name ?? "Tavern",
    url: overrides.url ?? "/uploads/campaign-1/stored.mp3",
    fileName: "tavern_busy.mp3",
    mimeType: "audio/mpeg",
    sizeBytes: 1_000_000,
    durationSeconds: 120,
    createdAt: new Date("2024-01-01T00:00:00Z"),
    updatedAt: new Date("2024-01-01T00:00:00Z"),
  });
}

describe("AudioTrackService", () => {
  let repository: AudioTrackRepository;
  let fileStore: AudioFileStore;
  let service: AudioTrackService;

  beforeEach(() => {
    repository = makeRepository();
    fileStore = makeFileStore();
    service = new AudioTrackService(repository, fileStore);
  });

  describe("uploadTrack", () => {
    it("stores the file and persists a track pointing at it", async () => {
      const track = await service.uploadTrack({
        campaignId: "campaign-1",
        file: makeFile(),
        durationSeconds: 128.7,
      });

      expect(fileStore.save).toHaveBeenCalledWith(
        "campaign-1",
        expect.objectContaining({ name: "tavern_busy.mp3" }),
      );
      expect(repository.create).toHaveBeenCalledWith(track);
      expect(track.Url).toBe("/uploads/campaign-1/stored.mp3");
    });

    // A whole-second period drifts against the element's real loop, and a
    // sting under half a second used to round to 0 and fail validation.
    it("keeps a fractional duration, to the millisecond", async () => {
      const track = await service.uploadTrack({
        campaignId: "campaign-1",
        file: makeFile(),
        durationSeconds: 10.41234,
      });

      expect(track.DurationSeconds).toBe(10.412);
    });

    it("accepts a sting shorter than half a second", async () => {
      const track = await service.uploadTrack({
        campaignId: "campaign-1",
        file: makeFile(),
        durationSeconds: 0.3,
      });

      expect(track.DurationSeconds).toBe(0.3);
    });

    it("names the track after the file, without its extension", async () => {
      const track = await service.uploadTrack({
        campaignId: "campaign-1",
        file: makeFile(),
        durationSeconds: 120,
      });

      expect(track.Name).toBe("tavern_busy");
      // The original is still recoverable.
      expect(track.FileName).toBe("tavern_busy.mp3");
    });

    // The web client never sends a name, and a file name may be up to 255
    // characters while a track name is capped far lower.
    it("truncates a long file name to the track name limit", async () => {
      const track = await service.uploadTrack({
        campaignId: "campaign-1",
        file: makeFile({ name: `${"a".repeat(200)}.mp3` }),
        durationSeconds: 120,
      });

      expect(track.Name).toBe("a".repeat(MAX_AUDIO_TRACK_NAME_LENGTH));
    });

    it("never splits a surrogate pair when truncating", async () => {
      const name = `${"a".repeat(MAX_AUDIO_TRACK_NAME_LENGTH - 1)}🎵🎵.mp3`;
      const track = await service.uploadTrack({
        campaignId: "campaign-1",
        file: makeFile({ name }),
        durationSeconds: 120,
      });

      expect(track.Name).toBe("a".repeat(MAX_AUDIO_TRACK_NAME_LENGTH - 1));
    });

    it("prefers an explicitly supplied name", async () => {
      const track = await service.uploadTrack({
        campaignId: "campaign-1",
        file: makeFile(),
        durationSeconds: 120,
        name: "  Tavern — busy  ",
      });

      expect(track.Name).toBe("Tavern — busy");
    });

    it("deletes the stored file when the row cannot be created", async () => {
      vi.mocked(repository.create).mockRejectedValueOnce(new Error("db down"));

      await expect(
        service.uploadTrack({
          campaignId: "campaign-1",
          file: makeFile(),
          durationSeconds: 120,
        }),
      ).rejects.toThrow("db down");

      // Otherwise every failed upload is a permanent charge against the quota.
      expect(fileStore.delete).toHaveBeenCalledWith(
        "/uploads/campaign-1/stored.mp3",
      );
    });

    it("deletes the stored file when the domain rejects the upload", async () => {
      // durationSeconds is client-supplied, so this is a reachable path, not a
      // theoretical one.
      await expect(
        service.uploadTrack({
          campaignId: "campaign-1",
          file: makeFile(),
          durationSeconds: -5,
        }),
      ).rejects.toThrow(ValidationError);

      expect(fileStore.delete).toHaveBeenCalledWith(
        "/uploads/campaign-1/stored.mp3",
      );
    });

    it("surfaces the original failure even if cleanup also fails", async () => {
      vi.mocked(repository.create).mockRejectedValueOnce(new Error("db down"));
      vi.mocked(fileStore.delete).mockRejectedValueOnce(new Error("disk gone"));

      await expect(
        service.uploadTrack({
          campaignId: "campaign-1",
          file: makeFile(),
          durationSeconds: 120,
        }),
      ).rejects.toThrow("db down");
    });

    describe("quota", () => {
      it("rejects an upload once the track count is reached", async () => {
        vi.mocked(repository.usageForCampaign).mockResolvedValueOnce({
          trackCount: MAX_TRACKS_PER_CAMPAIGN,
          totalBytes: 0,
        });

        await expect(
          service.uploadTrack({
            campaignId: "campaign-1",
            file: makeFile(),
            durationSeconds: 120,
          }),
        ).rejects.toThrow(ValidationError);
        // Checked before the bytes are written, not after.
        expect(fileStore.save).not.toHaveBeenCalled();
      });

      it("rejects an upload that would exceed the byte budget", async () => {
        vi.mocked(repository.usageForCampaign).mockResolvedValueOnce({
          trackCount: 1,
          totalBytes: MAX_LIBRARY_BYTES - 10,
        });

        await expect(
          service.uploadTrack({
            campaignId: "campaign-1",
            file: makeFile({ size: 11 }),
            durationSeconds: 120,
          }),
        ).rejects.toThrow(ValidationError);
        expect(fileStore.save).not.toHaveBeenCalled();
      });

      it("admits an upload that exactly fills the byte budget", async () => {
        vi.mocked(repository.usageForCampaign).mockResolvedValueOnce({
          trackCount: 1,
          totalBytes: MAX_LIBRARY_BYTES - 10,
        });

        await expect(
          service.uploadTrack({
            campaignId: "campaign-1",
            file: makeFile({ size: 10 }),
            durationSeconds: 120,
          }),
        ).resolves.toBeDefined();
      });

      // `file.size` is a claim. It agrees with the body for a real multipart
      // upload, but the row written here is what every future quota check
      // sums, so it has to record what the store counted or the budget drifts
      // away from the bytes on disk one upload at a time.
      it("charges the quota what the store measured, not what was declared", async () => {
        vi.mocked(fileStore.save).mockResolvedValueOnce({
          url: "/uploads/campaign-1/stored.mp3",
          sizeBytes: 4_000_000,
          mimeType: "audio/mpeg",
        });

        await service.uploadTrack({
          campaignId: "campaign-1",
          file: makeFile({ size: 1 }),
          durationSeconds: 120,
        });

        expect(vi.mocked(repository.create).mock.calls[0][0].SizeBytes).toBe(
          4_000_000,
        );
      });

      it("refuses and cleans up when the measured size busts the budget", async () => {
        vi.mocked(repository.usageForCampaign).mockResolvedValue({
          trackCount: 1,
          totalBytes: MAX_LIBRARY_BYTES - 10,
        });
        vi.mocked(fileStore.save).mockResolvedValueOnce({
          url: "/uploads/campaign-1/stored.mp3",
          sizeBytes: 5_000_000,
          mimeType: "audio/mpeg",
        });

        await expect(
          service.uploadTrack({
            campaignId: "campaign-1",
            // Small enough to clear the pre-flight check, so the refusal can
            // only come from the measurement.
            file: makeFile({ size: 10 }),
            durationSeconds: 120,
          }),
        ).rejects.toThrow(ValidationError);

        expect(repository.create).not.toHaveBeenCalled();
        // The bytes are already on disk at this point; leaving them there
        // would be a leak charged against a quota with no row to explain it.
        expect(fileStore.delete).toHaveBeenCalledWith(
          "/uploads/campaign-1/stored.mp3",
        );
      });
    });
  });

  describe("getTrack", () => {
    it("throws NotFound for an unknown id", async () => {
      vi.mocked(repository.findById).mockResolvedValueOnce(null);

      await expect(
        service.getTrack(AudioTrackId.create().toString()),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("renameTrack", () => {
    it("renames and persists", async () => {
      const track = makeTrack();
      vi.mocked(repository.findById).mockResolvedValueOnce(track);

      const renamed = await service.renameTrack(
        track.Id.toString(),
        "Tavern — quiet",
      );

      expect(renamed.Name).toBe("Tavern — quiet");
      expect(repository.update).toHaveBeenCalledWith(track);
    });

    it("does not persist a rejected name", async () => {
      const track = makeTrack();
      vi.mocked(repository.findById).mockResolvedValueOnce(track);

      await expect(
        service.renameTrack(track.Id.toString(), "   "),
      ).rejects.toThrow(ValidationError);
      expect(repository.update).not.toHaveBeenCalled();
    });
  });

  describe("deleteTrack", () => {
    it("removes the row before the file", async () => {
      const track = makeTrack();
      vi.mocked(repository.findById).mockResolvedValueOnce(track);
      const order: string[] = [];
      vi.mocked(repository.delete).mockImplementationOnce(async () => {
        order.push("row");
      });
      vi.mocked(fileStore.delete).mockImplementationOnce(async () => {
        order.push("file");
      });

      await service.deleteTrack(track.Id.toString());

      // An orphaned file is a quota problem; a row pointing at a missing file
      // is a broken track in every client's library.
      expect(order).toEqual(["row", "file"]);
    });

    // The row is already gone, so a failed unlink must not report a failure
    // for a track that no longer exists (and stop the caller republishing).
    it("resolves when deleting the file fails", async () => {
      const track = makeTrack();
      vi.mocked(repository.findById).mockResolvedValueOnce(track);
      vi.mocked(fileStore.delete).mockRejectedValueOnce(new Error("EACCES"));
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      await expect(service.deleteTrack(track.Id.toString())).resolves.toBe(
        track,
      );
      expect(repository.delete).toHaveBeenCalledWith(track.Id);
      errorSpy.mockRestore();
    });

    it("throws NotFound rather than deleting anything for an unknown id", async () => {
      vi.mocked(repository.findById).mockResolvedValueOnce(null);

      await expect(
        service.deleteTrack(AudioTrackId.create().toString()),
      ).rejects.toThrow(NotFoundError);
      expect(repository.delete).not.toHaveBeenCalled();
      expect(fileStore.delete).not.toHaveBeenCalled();
    });
  });
});
