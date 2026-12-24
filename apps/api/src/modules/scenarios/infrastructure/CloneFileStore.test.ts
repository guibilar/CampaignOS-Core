import { beforeEach, describe, expect, it, vi } from "vitest";

const fs = vi.hoisted(() => ({
  copyFile: vi.fn(),
  mkdir: vi.fn(),
  unlink: vi.fn(),
}));

vi.mock("node:fs/promises", () => fs);

const { CloneFileStore } = await import("./CloneFileStore");

describe("CloneFileStore.copyMany", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fs.mkdir.mockResolvedValue(undefined);
    fs.unlink.mockResolvedValue(undefined);
  });

  it("removes the copies it already made before rethrowing a hard failure", async () => {
    // The caller compensates with the urls copyMany returns, so a throw
    // part-way through used to leave the earlier copies on disk for good.
    fs.copyFile
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(
        Object.assign(new Error("permission denied"), { code: "EACCES" }),
      );

    await expect(
      new CloneFileStore().copyMany([
        { sourceUrl: "/uploads/a/1.png", targetUrl: "/uploads/b/1.png" },
        { sourceUrl: "/uploads/a/2.png", targetUrl: "/uploads/b/2.png" },
      ]),
    ).rejects.toThrow("permission denied");

    expect(fs.unlink).toHaveBeenCalledTimes(1);
    expect(String(fs.unlink.mock.calls[0][0])).toMatch(/b[\\/]1\.png$/);
  });

  it("still skips a missing source without failing the clone", async () => {
    fs.copyFile.mockRejectedValueOnce(
      Object.assign(new Error("gone"), { code: "ENOENT" }),
    );

    await expect(
      new CloneFileStore().copyMany([
        { sourceUrl: "/uploads/a/1.png", targetUrl: "/uploads/b/1.png" },
      ]),
    ).resolves.toEqual([]);
    expect(fs.unlink).not.toHaveBeenCalled();
  });
});
