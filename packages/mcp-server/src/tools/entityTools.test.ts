import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { linkEntities } from "./writeTools";
import type { ToolContext } from "./types";

describe("link_entities", () => {
  // TARGETED was always on offer, but with nowhere to name the recipients
  // every such call reached the server with none, and the domain refuses that.
  it("accepts recipientIds and sends them with a TARGETED edge", async () => {
    const parsed = z.object(linkEntities.inputSchema).parse({
      campaignId: "c1",
      sourceEntityId: "e1",
      targetEntityId: "e2",
      type: "Ally",
      visibility: "TARGETED",
      recipientIds: ["u1"],
    });
    const request = vi.fn().mockResolvedValue({ createRelationship: {} });

    await linkEntities.handler(parsed, {
      client: { request },
    } as unknown as ToolContext);

    expect(request.mock.calls[0][1]).toEqual({
      input: expect.objectContaining({
        visibility: "TARGETED",
        recipientIds: ["u1"],
      }),
    });
  });
});
