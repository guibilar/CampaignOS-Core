import { crc32 } from "node:zlib";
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

import { LocalImageStore, MAX_BYTES } from "./LocalImageStore";
import type { UploadableFile } from "./LocalImageStore";

// Smallest valid files of each format. The store sniffs magic bytes now, so
// an ArrayBuffer of zeroes is no longer an acceptable stand-in for an image.
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const GIF_1X1 = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

function bytesOf(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
}

function makeFile(overrides: Partial<UploadableFile> = {}): UploadableFile {
  return {
    name: "portrait.png",
    type: "image/png",
    size: PNG_1X1.byteLength,
    arrayBuffer: async () => bytesOf(PNG_1X1),
    ...overrides,
  };
}

/** PNG_1X1 with a tEXt chunk inserted right after IHDR (which ends at 33). */
function pngWithText(text: string): Buffer {
  const typed = Buffer.concat([
    Buffer.from("tEXt", "latin1"),
    Buffer.from(`Comment\0${text}`, "latin1"),
  ]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(typed.length - 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed) >>> 0);
  return Buffer.concat([
    PNG_1X1.subarray(0, 33),
    length,
    typed,
    crc,
    PNG_1X1.subarray(33),
  ]);
}

describe("LocalImageStore", () => {
  let store: LocalImageStore;

  beforeEach(() => {
    store = new LocalImageStore();
    mkdir.mockReset().mockResolvedValue(undefined);
    writeFile.mockReset().mockResolvedValue(undefined);
    unlink.mockReset().mockResolvedValue(undefined);
  });

  it("creates the entity's directory and writes the file", async () => {
    const { url: path } = await store.save("entity-1", makeFile());

    expect(mkdir).toHaveBeenCalledWith(join(UPLOADS_DIR, "entity-1"), {
      recursive: true,
    });
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(path).toMatch(/^\/uploads\/entity-1\/[0-9a-f-]+\.png$/);
  });

  it("rejects a disallowed mime type", async () => {
    await expect(
      store.save("entity-1", makeFile({ type: "application/pdf" })),
    ).rejects.toThrow(ValidationError);
    expect(writeFile).not.toHaveBeenCalled();
  });

  // The point is not just that it is rejected, but that it is rejected
  // without the contents ever being read: reading first would materialize
  // the whole upload in the heap and only then decide it was too big.
  it("rejects an oversize file without reading its contents", async () => {
    const arrayBuffer = vi.fn(async () => bytesOf(PNG_1X1));
    const oversized = makeFile({ size: MAX_BYTES + 1, arrayBuffer });

    await expect(store.save("entity-1", oversized)).rejects.toThrow(
      ValidationError,
    );
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
  });

  // `size` is only a claim for a caller building an UploadableFile by hand,
  // so the real length is re-checked once the bytes are in.
  it("rejects a file whose real length exceeds the limit", async () => {
    const oversized = makeFile({
      size: 1024,
      arrayBuffer: async () => new ArrayBuffer(MAX_BYTES + 1),
    });

    await expect(store.save("entity-1", oversized)).rejects.toThrow(
      ValidationError,
    );
    expect(writeFile).not.toHaveBeenCalled();
  });

  describe("content sniffing", () => {
    // Content-Type is a claim by the uploader, and it decides the extension
    // the file is stored under — which decides the Content-Type it is later
    // served with. Without this check, arbitrary bytes land on disk as .png
    // and are served back as image/png.
    it("rejects non-image bytes declared as an image", async () => {
      const disguised = makeFile({
        arrayBuffer: async () =>
          bytesOf(Buffer.from("<html><script>alert(1)</script></html>")),
      });

      await expect(store.save("entity-1", disguised)).rejects.toThrow(
        ValidationError,
      );
      expect(writeFile).not.toHaveBeenCalled();
    });

    it("rejects a real image whose declared type is a different format", async () => {
      const mislabelled = makeFile({
        type: "image/png",
        arrayBuffer: async () => bytesOf(GIF_1X1),
      });

      await expect(store.save("entity-1", mislabelled)).rejects.toThrow(
        ValidationError,
      );
      expect(writeFile).not.toHaveBeenCalled();
    });

    it("accepts a file whose contents match its declared type", async () => {
      const gif = makeFile({
        name: "sprite.gif",
        type: "image/gif",
        size: GIF_1X1.byteLength,
        arrayBuffer: async () => bytesOf(GIF_1X1),
      });

      await expect(store.save("entity-1", gif)).resolves.toMatchObject({
        url: expect.stringMatching(/\.gif$/),
      });
    });
  });

  describe("pixel dimensions", () => {
    // A tiny file whose header claims a vast canvas — the decompression bomb
    // a byte cap can't see.
    function pngClaiming(width: number, height: number): Buffer {
      const png = Buffer.from(PNG_1X1);
      png.writeUInt32BE(width, 16);
      png.writeUInt32BE(height, 20);
      return png;
    }

    function gifClaiming(width: number, height: number): Buffer {
      const gif = Buffer.from(GIF_1X1);
      gif.writeUInt16LE(width, 6);
      gif.writeUInt16LE(height, 8);
      return gif;
    }

    it("rejects a PNG declaring more pixels than the cap", async () => {
      const bomb = makeFile({
        arrayBuffer: async () => bytesOf(pngClaiming(10_000, 10_000)),
      });

      await expect(store.save("entity-1", bomb)).rejects.toThrow(
        /Image is too large/,
      );
      expect(writeFile).not.toHaveBeenCalled();
    });

    it("rejects a side longer than the cap even under the pixel total", async () => {
      const strip = makeFile({
        arrayBuffer: async () => bytesOf(pngClaiming(60_000, 10)),
      });

      await expect(store.save("entity-1", strip)).rejects.toThrow(
        /Image is too large/,
      );
    });

    it("checks a GIF's logical screen size", async () => {
      const bomb = makeFile({
        name: "bomb.gif",
        type: "image/gif",
        size: GIF_1X1.byteLength,
        arrayBuffer: async () => bytesOf(gifClaiming(65_000, 65_000)),
      });

      await expect(store.save("entity-1", bomb)).rejects.toThrow(
        /Image is too large/,
      );
    });

    it("accepts a large but reasonable image", async () => {
      const photo = makeFile({
        arrayBuffer: async () => bytesOf(pngClaiming(6000, 4000)),
      });

      await expect(store.save("entity-1", photo)).resolves.toMatchObject({
        url: expect.stringMatching(/\.png$/),
      });
    });
  });

  it("rejects an overly long file name", async () => {
    const longName = `${"a".repeat(256)}.png`;

    await expect(
      store.save("entity-1", makeFile({ name: longName })),
    ).rejects.toThrow(ValidationError);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("derives the stored extension from the validated mime type, not the client-supplied file name", async () => {
    const { url: path } = await store.save(
      "entity-1",
      makeFile({ type: "image/png", name: "payload.svg" }),
    );

    expect(path).toMatch(/\.png$/);
  });

  describe("delete", () => {
    it("unlinks the file for a previously saved url", async () => {
      await store.delete("/uploads/entity-1/abc.png");

      expect(unlink).toHaveBeenCalledWith(
        join(resolve(UPLOADS_DIR), "entity-1", "abc.png"),
      );
    });

    it("swallows ENOENT when the file is already gone", async () => {
      unlink.mockRejectedValue(
        Object.assign(new Error("not found"), { code: "ENOENT" }),
      );

      await expect(
        store.delete("/uploads/entity-1/abc.png"),
      ).resolves.toBeUndefined();
    });

    it("ignores urls that would traverse outside the uploads dir", async () => {
      await store.delete("/uploads/../../etc/passwd");

      expect(unlink).not.toHaveBeenCalled();
    });
  });
});

describe("LocalImageStore.saveAndCommit", () => {
  const SAVED = { url: "/uploads/o/a.png", sizeBytes: 42 };

  it("removes the saved file when the commit fails", async () => {
    const store = new LocalImageStore();
    const save = vi.spyOn(store, "save").mockResolvedValue(SAVED);
    const remove = vi.spyOn(store, "delete").mockResolvedValue(undefined);

    await expect(
      store.saveAndCommit("o", {} as never, () =>
        Promise.reject(new Error("row refused")),
      ),
    ).rejects.toThrow("row refused");

    expect(save).toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith("/uploads/o/a.png");
  });

  it("keeps the file and returns the commit's result on success", async () => {
    const store = new LocalImageStore();
    vi.spyOn(store, "save").mockResolvedValue(SAVED);
    const remove = vi.spyOn(store, "delete");

    await expect(
      store.saveAndCommit(
        "o",
        {} as never,
        async (url, size) => `${url}:${size}`,
      ),
    ).resolves.toBe("/uploads/o/a.png:42");
    expect(remove).not.toHaveBeenCalled();
  });

  it("surfaces the commit's error even if the cleanup fails too", async () => {
    const store = new LocalImageStore();
    vi.spyOn(store, "save").mockResolvedValue(SAVED);
    vi.spyOn(store, "delete").mockRejectedValue(new Error("EACCES"));

    await expect(
      store.saveAndCommit("o", {} as never, () =>
        Promise.reject(new Error("row refused")),
      ),
    ).rejects.toThrow("row refused");
  });

  // Every member who can load the file receives its bytes, so location and
  // camera metadata must not reach disk.
  it("writes the file with its metadata stripped", async () => {
    const withText = pngWithText("GPS-49.2827N");
    const store = new LocalImageStore();
    writeFile.mockReset().mockResolvedValue(undefined);
    mkdir.mockReset().mockResolvedValue(undefined);

    const saved = await store.save(
      "entity-1",
      makeFile({
        size: withText.byteLength,
        arrayBuffer: async () => bytesOf(withText),
      }),
    );

    const written = writeFile.mock.calls[0][1] as Buffer;
    expect(written.includes(Buffer.from("GPS-49.2827N"))).toBe(false);
    expect(written.equals(PNG_1X1)).toBe(true);
    // What is on disk, not what was sent.
    expect(saved.sizeBytes).toBe(PNG_1X1.byteLength);
  });
});
