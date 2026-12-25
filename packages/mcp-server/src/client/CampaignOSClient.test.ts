import { describe, expect, it, vi } from "vitest";

import { CampaignOSClient } from "./CampaignOSClient";

describe("a refusal without a GraphQL body", () => {
  it("reports a rate limit as one, with how long to wait", async () => {
    const client = new CampaignOSClient({
      apiUrl: "http://api.test/graphql",
      token: "sfp_test",
      fetchImpl: vi.fn(
        async () =>
          new Response("Too many requests", {
            status: 429,
            headers: { "Retry-After": "12" },
          }),
      ),
    });

    await expect(client.request("query Q { me { id } }")).rejects.toMatchObject(
      { code: "TOO_MANY_REQUESTS", retryAfterMs: 12_000 },
    );
  });
});
