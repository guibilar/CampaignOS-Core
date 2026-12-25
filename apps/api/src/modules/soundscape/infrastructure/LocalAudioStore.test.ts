import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ValidationError } from "@campaignos/domain";

const mkdir = vi.fn();
const writeFile = vi.fn();
const unlink = vi.fn();

vi.mock("node:fs/promises", () => ({
  mkdir: (...args: unknown[]) => mkdir(...args),
  writeFile: (...args: unknown[]) => writeFile(...args),
  unlink: (...args: unknown[]) => unlink(...args),
}));

vi.mock("../../../config/env", () => ({
  UPLOADS_DIR: "/tmp/campaignos-uploads",
}));
// The same value as the mock above (a hoisted vi.mock factory cannot read a
// const). Expected paths are built from it with node:path, so they hold on
// Windows too.
const UPLOADS_DIR = "/tmp/campaignos-uploads";

import {
  detectAudioType,
  LocalAudioStore,
  MAX_AUDIO_BYTES,
} from "./LocalAudioStore";
import type { UploadableFile } from "../../entities/infrastructure/LocalImageStore";

/**
 * Header bytes only. The store sniffs the front of the file and never decodes
 * it, so a valid header followed by nothing is exactly as acceptable to it as
 * a real recording — and keeps the fixtures readable.
 */
function header(...bytes: number[]): Buffer {
  return Buffer.from(bytes);
}

const ID3_MP3 = header(0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00);
// 0xFB: MPEG-1 (version bits 0b11), Layer III (layer bits 0b01) — neither of
// the reserved encodings the sniffer rejects.
const BARE_MP3 = header(0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00);
const OGG = header(0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00);
const WAV = header(
  0x52,
  0x49,
  0x46,
  0x46,
  0x24,
  0x00,
  0x00,
  0x00,
  0x57,
  0x41,
  0x56,
  0x45,
);
const M4A = header(
  0x00,
  0x00,
  0x00,
  0x20,
  0x66,
  0x74,
  0x79,
  0x70,
  0x4d,
  0x34,
  0x41,
  0x20,
);
const WEBM = header(0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00);

function bytesOf(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
}

function makeFile(overrides: Partial<UploadableFile> = {}): UploadableFile {
  return {
    name: "ambience.mp3",
    type: "audio/mpeg",
    size: ID3_MP3.byteLength,
    arrayBuffer: async () => bytesOf(ID3_MP3),
    ...overrides,
  };
}

describe("type names", () => {
  // Chromium reports an ordinary .m4a as audio/x-m4a.
  it.each([
    ["audio/x-m4a", M4A, "audio/mp4", ".m4a"],
    ["audio/x-wav", WAV, "audio/wav", ".wav"],
    ["audio/mp3", ID3_MP3, "audio/mpeg", ".mp3"],
  ])(
    "stores %s under its standard type",
    async (type, bytes, mimeType, ext) => {
      const saved = await new LocalAudioStore().save(
        "campaign-1",
        makeFile({ type, arrayBuffer: async () => bytesOf(bytes) }),
      );
      expect(saved.mimeType).toBe(mimeType);
      expect(saved.url.endsWith(ext)).toBe(true);
    },
  );

  it("still refuses bytes that are not what an alias stands for", async () => {
    await expect(
      new LocalAudioStore().save(
        "campaign-1",
        makeFile({ type: "audio/x-m4a" }),
      ),
    ).rejects.toThrow("do not match");
  });
});

describe("detectAudioType", () => {
  it.each([
    ["ID3-tagged MP3", ID3_MP3, "audio/mpeg"],
    ["bare MP3 frame", BARE_MP3, "audio/mpeg"],
    ["OGG", OGG, "audio/ogg"],
    ["WAV", WAV, "audio/wav"],
    ["M4A", M4A, "audio/mp4"],
    ["WebM", WEBM, "audio/webm"],
  ])("identifies %s", (_label, bytes, expected) => {
    expect(detectAudioType(new Uint8Array(bytes))).toBe(expected);
  });

  // The property that actually matters for safety: a text payload declared as
  // audio matches no signature and never reaches disk.
  it.each([
    ["HTML", Buffer.from("<html><script>alert(1)</script></html>")],
    ["SVG", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ["a PNG", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    ["empty input", Buffer.alloc(0)],
    ["zeroes", Buffer.alloc(32)],
  ])("rejects %s", (_label, bytes) => {
    expect(detectAudioType(new Uint8Array(bytes))).toBeNull();
  });

  it("rejects an MP4 container whose brand is not an audio one", () => {
    // "qt  " — a QuickTime movie. ftyp alone is not enough.
    const quicktime = header(
      0x00,
      0x00,
      0x00,
      0x20,
      0x66,
      0x74,
      0x79,
      0x70,
      0x71,
      0x74,
      0x20,
      0x20,
    );

    expect(detectAudioType(new Uint8Array(quicktime))).toBeNull();
  });

  describe("MPEG frame sync", () => {
    // The reserved encodings are what keep a 2-byte sync from matching
    // arbitrary binary — see isMpegFrameHeader.
    it("rejects the reserved version encoding", () => {
      // 0xE9 -> version bits 0b01, reserved.
      expect(
        detectAudioType(new Uint8Array(header(0xff, 0xe9, 0x00, 0x00))),
      ).toBeNull();
    });

    it("rejects the reserved layer encoding", () => {
      // 0xF9 -> layer bits 0b00, reserved.
      expect(
        detectAudioType(new Uint8Array(header(0xff, 0xf9, 0x00, 0x00))),
      ).toBeNull();
    });
  });
});

describe("LocalAudioStore", () => {
  const store = new LocalAudioStore();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("writes the file under the campaign's directory and returns its path", async () => {
    const saved = await store.save("campaign-1", makeFile());

    expect(mkdir).toHaveBeenCalledWith(join(UPLOADS_DIR, "campaign-1"), {
      recursive: true,
    });
    expect(saved.url).toMatch(/^\/uploads\/campaign-1\/[0-9a-f-]+\.mp3$/);
    expect(writeFile).toHaveBeenCalledTimes(1);
  });

  // The store is the only thing here that has counted the bytes, and the
  // quota is charged against this rather than the caller's `size`.
  it("reports the measured length, not the declared one", async () => {
    const saved = await store.save(
      "campaign-1",
      makeFile({ size: 7, arrayBuffer: async () => bytesOf(ID3_MP3) }),
    );

    expect(saved.sizeBytes).toBe(ID3_MP3.byteLength);
  });

  it.each([
    ["audio/mpeg", ID3_MP3, "mp3"],
    ["audio/ogg", OGG, "ogg"],
    ["audio/wav", WAV, "wav"],
    ["audio/mp4", M4A, "m4a"],
    ["audio/webm", WEBM, "weba"],
  ])("stores %s under a .%s extension", async (type, bytes, ext) => {
    const saved = await store.save(
      "campaign-1",
      makeFile({
        type,
        size: bytes.byteLength,
        arrayBuffer: async () => bytesOf(bytes),
      }),
    );

    expect(saved.url.endsWith(`.${ext}`)).toBe(true);
  });

  it("rejects a type outside the whitelist", async () => {
    await expect(
      store.save("campaign-1", makeFile({ type: "audio/flac" })),
    ).rejects.toThrow(ValidationError);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("rejects contents that disagree with the declared type", async () => {
    // Declared as OGG, actually an MP3. The declared type is what decides the
    // stored extension and therefore the Content-Type it is served with, so
    // the two are not allowed to disagree.
    await expect(
      store.save("campaign-1", makeFile({ type: "audio/ogg" })),
    ).rejects.toThrow(ValidationError);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("rejects an oversize file before reading it into memory", async () => {
    const arrayBuffer = vi.fn();

    await expect(
      store.save(
        "campaign-1",
        makeFile({ size: MAX_AUDIO_BYTES + 1, arrayBuffer }),
      ),
    ).rejects.toThrow(ValidationError);
    // The point of the pre-read check: an oversize upload must never be
    // materialized in the heap just to be rejected afterwards.
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it("rejects a file whose real length exceeds the cap despite a small declared size", async () => {
    const oversize = Buffer.concat([
      ID3_MP3,
      Buffer.alloc(MAX_AUDIO_BYTES + 1 - ID3_MP3.byteLength),
    ]);

    await expect(
      store.save(
        "campaign-1",
        makeFile({ size: 10, arrayBuffer: async () => bytesOf(oversize) }),
      ),
    ).rejects.toThrow(ValidationError);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("rejects a file name longer than 255 characters", async () => {
    await expect(
      store.save("campaign-1", makeFile({ name: `${"a".repeat(256)}.mp3` })),
    ).rejects.toThrow(ValidationError);
  });

  describe("delete", () => {
    it("unlinks the file the url points at", async () => {
      await store.delete("/uploads/campaign-1/track.mp3");

      expect(unlink).toHaveBeenCalledWith(
        join(resolve(UPLOADS_DIR), "campaign-1", "track.mp3"),
      );
    });

    it("refuses to traverse outside the uploads root", async () => {
      await store.delete("/uploads/../../etc/passwd");

      expect(unlink).not.toHaveBeenCalled();
    });

    it("ignores a file that is already gone", async () => {
      unlink.mockRejectedValueOnce(
        Object.assign(new Error("missing"), { code: "ENOENT" }),
      );

      await expect(
        store.delete("/uploads/campaign-1/track.mp3"),
      ).resolves.toBeUndefined();
    });

    it("propagates any other filesystem error", async () => {
      unlink.mockRejectedValueOnce(
        Object.assign(new Error("denied"), { code: "EACCES" }),
      );

      await expect(
        store.delete("/uploads/campaign-1/track.mp3"),
      ).rejects.toThrow("denied");
    });
  });
});
