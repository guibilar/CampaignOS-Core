import { describe, expect, it, vi } from "vitest";

import {
  UploadTooLargeError,
  type CampaignOSClient,
} from "../client/CampaignOSClient";
import { readImageBack } from "./readBack";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const MP3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0]);

function client(bytes: Uint8Array, mimeType: string): CampaignOSClient {
  return {
    fetchUpload: vi.fn().mockResolvedValue({ bytes, mimeType }),
  } as unknown as CampaignOSClient;
}

describe("readImageBack", () => {
  it("labels an image by its bytes, not the served content type", async () => {
    const result = await readImageBack(
      client(PNG, "application/octet-stream"),
      "/uploads/e/p.png",
    );

    expect(result).toMatchObject({
      kind: "inline",
      content: { type: "image", mimeType: "image/png" },
    });
  });

  it("refuses a non-image upload instead of passing it off as an image", async () => {
    const result = await readImageBack(
      client(MP3, "audio/mpeg"),
      "/uploads/c/rain.mp3",
    );

    expect(result.kind).toBe("unavailable");
  });

  it("reads no more than the inline cap and reports a larger image as too large", async () => {
    const fetchUpload = vi
      .fn()
      .mockRejectedValue(new UploadTooLargeError("/uploads/e/p.png", 1024));

    const result = await readImageBack(
      { fetchUpload } as unknown as CampaignOSClient,
      "/uploads/e/p.png",
      1024,
    );

    expect(fetchUpload).toHaveBeenCalledWith("/uploads/e/p.png", {
      maxBytes: 1024,
    });
    expect(result.kind).toBe("too-large");
  });
});
