import { describe, expect, it } from "vitest";
import { ValidationError } from "../shared";
import {
  AudioTrack,
  MAX_AUDIO_TRACK_DURATION_SECONDS,
  MAX_AUDIO_TRACK_NAME_LENGTH,
} from "./AudioTrack";
import { AudioTrackId } from "./AudioTrackId";

const validProps = {
  campaignId: "campaign-1",
  name: "Tavern — busy",
  url: "/uploads/campaign-1/abc.mp3",
  fileName: "tavern_busy.mp3",
  mimeType: "audio/mpeg",
  sizeBytes: 2_048_000,
  durationSeconds: 128.5,
};

describe("AudioTrack", () => {
  it("creates a track with the given props", () => {
    const track = AudioTrack.create(validProps);

    expect(track.CampaignId).toBe(validProps.campaignId);
    expect(track.Name).toBe(validProps.name);
    expect(track.Url).toBe(validProps.url);
    expect(track.FileName).toBe(validProps.fileName);
    expect(track.MimeType).toBe(validProps.mimeType);
    expect(track.SizeBytes).toBe(validProps.sizeBytes);
    expect(track.DurationSeconds).toBe(validProps.durationSeconds);
    expect(track.CreatedAt).toBeInstanceOf(Date);
  });

  it("trims surrounding whitespace from the name", () => {
    const track = AudioTrack.create({ ...validProps, name: "  Rain  " });

    expect(track.Name).toBe("Rain");
  });

  it("rehydrates preserving id, createdAt and updatedAt", () => {
    const id = AudioTrackId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const track = AudioTrack.rehydrate({
      ...validProps,
      id,
      createdAt,
      updatedAt,
    });

    expect(track.Id.equals(id)).toBe(true);
    expect(track.CreatedAt).toBe(createdAt);
    expect(track.UpdatedAt).toBe(updatedAt);
  });

  describe("name", () => {
    it("rejects an empty name", () => {
      expect(() => AudioTrack.create({ ...validProps, name: "   " })).toThrow(
        ValidationError,
      );
    });

    it(`rejects a name longer than ${MAX_AUDIO_TRACK_NAME_LENGTH} characters`, () => {
      expect(() =>
        AudioTrack.create({
          ...validProps,
          name: "a".repeat(MAX_AUDIO_TRACK_NAME_LENGTH + 1),
        }),
      ).toThrow(ValidationError);
    });
  });

  describe("rename", () => {
    it("changes the display name and advances updatedAt", () => {
      const track = AudioTrack.rehydrate({
        ...validProps,
        id: AudioTrackId.create(),
        createdAt: new Date("2024-01-01T00:00:00Z"),
        updatedAt: new Date("2024-01-01T00:00:00Z"),
      });

      track.rename("  Tavern — quiet  ");

      expect(track.Name).toBe("Tavern — quiet");
      expect(track.UpdatedAt.getTime()).toBeGreaterThan(
        new Date("2024-01-01T00:00:00Z").getTime(),
      );
    });

    it("leaves the stored file untouched", () => {
      const track = AudioTrack.create(validProps);

      track.rename("Something else");

      expect(track.Url).toBe(validProps.url);
      expect(track.FileName).toBe(validProps.fileName);
    });

    it("rejects an empty name without mutating the track", () => {
      const track = AudioTrack.create(validProps);

      expect(() => track.rename("  ")).toThrow(ValidationError);
      expect(track.Name).toBe(validProps.name);
    });
  });

  describe("url", () => {
    // The same threat model as Entity/Event images: an off-origin URL here
    // would make every member who loads the mix beacon to a host the writer
    // controls. See shared/uploadedFileUrl.
    it("rejects an off-origin URL", () => {
      expect(() =>
        AudioTrack.create({
          ...validProps,
          url: "https://attacker.tld/ping.mp3",
        }),
      ).toThrow(ValidationError);
    });

    it("rejects a traversing uploads path", () => {
      expect(() =>
        AudioTrack.create({ ...validProps, url: "/uploads/../../etc/passwd" }),
      ).toThrow(ValidationError);
    });

    it("rejects an empty URL", () => {
      expect(() => AudioTrack.create({ ...validProps, url: "" })).toThrow(
        ValidationError,
      );
    });

    // Deleting a track unlinks the file its url names, so a url pointing into
    // another campaign's directory would be an arbitrary-delete primitive —
    // the same shape as the avatarUrl hole that introduced isUploadOwnedBy.
    it("rejects a well-formed path in another campaign's directory", () => {
      expect(() =>
        AudioTrack.create({
          ...validProps,
          url: "/uploads/campaign-2/abc.mp3",
        }),
      ).toThrow(ValidationError);
    });

    // Without the separator check, "campaign-1-evil" would read as owned.
    it("rejects a directory that merely starts with the campaign id", () => {
      expect(() =>
        AudioTrack.create({
          ...validProps,
          url: "/uploads/campaign-1-evil/abc.mp3",
        }),
      ).toThrow(ValidationError);
    });
  });

  describe("mimeType", () => {
    it.each([
      "audio/mpeg",
      "audio/mp4",
      "audio/ogg",
      "audio/wav",
      "audio/webm",
    ])("accepts %s", (mimeType) => {
      expect(() =>
        AudioTrack.create({ ...validProps, mimeType }),
      ).not.toThrow();
    });

    it.each(["image/png", "application/pdf", "audio/flac", "text/html"])(
      "rejects %s",
      (mimeType) => {
        expect(() => AudioTrack.create({ ...validProps, mimeType })).toThrow(
          ValidationError,
        );
      },
    );
  });

  describe("sizeBytes", () => {
    it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
      "rejects %s",
      (sizeBytes) => {
        expect(() => AudioTrack.create({ ...validProps, sizeBytes })).toThrow(
          ValidationError,
        );
      },
    );
  });

  describe("durationSeconds", () => {
    // Duration is supplied by the client, so it is a claim rather than a
    // measurement — an unbounded one would let a caller park a channel's
    // derived position arbitrarily far ahead.
    it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
      "rejects %s",
      (durationSeconds) => {
        expect(() =>
          AudioTrack.create({ ...validProps, durationSeconds }),
        ).toThrow(ValidationError);
      },
    );

    it("rejects a duration beyond the cap", () => {
      expect(() =>
        AudioTrack.create({
          ...validProps,
          durationSeconds: MAX_AUDIO_TRACK_DURATION_SECONDS + 1,
        }),
      ).toThrow(ValidationError);
    });

    it("accepts a duration exactly at the cap", () => {
      expect(() =>
        AudioTrack.create({
          ...validProps,
          durationSeconds: MAX_AUDIO_TRACK_DURATION_SECONDS,
        }),
      ).not.toThrow();
    });
  });
});
