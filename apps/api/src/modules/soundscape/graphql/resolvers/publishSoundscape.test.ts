import { describe, expect, it, vi } from "vitest";
import type { SoundscapeChannel } from "@campaignos/domain";

import type { GraphQLContext } from "../../../../graphql/context";
import { publishSoundscape } from "./publishSoundscape";

describe("publishSoundscape", () => {
  // Two mutations commit close together. The first one's re-read is slow and
  // sees the mix before the second commit; the second one's is fast and sees
  // both. Unserialized, the slow (older) snapshot reached the pub/sub last and
  // every client settled on it.
  it("publishes the newest mix last when two publishes overlap", async () => {
    const older = [{ id: "older" }] as unknown as SoundscapeChannel[];
    const newer = [{ id: "newer" }] as unknown as SoundscapeChannel[];
    let release!: () => void;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const listChannels = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        await slow;
        return older;
      }
      return newer;
    });
    const publish = vi.fn();
    const context = {
      soundscapeService: { listChannels },
      pubSub: { publish },
    } as unknown as GraphQLContext;

    const first = publishSoundscape(context, "campaign-1");
    const second = publishSoundscape(context, "campaign-1");
    release();
    await Promise.all([first, second]);

    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls.at(-1)?.[2]).toEqual({
      campaignId: "campaign-1",
      channels: newer,
    });
  });

  it("keeps publishing after one read fails", async () => {
    const listChannels = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce([]);
    const publish = vi.fn();
    const context = {
      soundscapeService: { listChannels },
      pubSub: { publish },
    } as unknown as GraphQLContext;

    await expect(publishSoundscape(context, "campaign-2")).rejects.toThrow(
      "boom",
    );
    await publishSoundscape(context, "campaign-2");

    expect(publish).toHaveBeenCalledTimes(1);
  });
});
