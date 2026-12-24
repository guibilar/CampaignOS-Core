import { describe, expect, it } from "vitest";

import { subscriptionUrl } from "./urqlClient";

/**
 * The subscription endpoint is the query endpoint with the scheme swapped,
 * and both forms the app ships have to come out right: the relative
 * "/graphql" a deployment uses, and the absolute dev URL pointing at another
 * port.
 *
 * The https -> wss half is not cosmetic. A browser refuses a plaintext ws
 * from a secure context, and the CSP refuses it first — so getting this wrong
 * breaks every live feature in production while leaving dev working.
 */
describe("subscriptionUrl", () => {
  it("upgrades a relative endpoint against an https page", () => {
    expect(subscriptionUrl("/graphql", "https://app.example/campaigns/1")).toBe(
      "wss://app.example/graphql",
    );
  });

  it("upgrades a relative endpoint against an http page", () => {
    expect(subscriptionUrl("/graphql", "http://localhost:5173/dashboard")).toBe(
      "ws://localhost:5173/graphql",
    );
  });

  it("keeps the absolute dev API's own host and port", () => {
    // `pnpm dev` serves the app on 5173 and the API on 4000, so the socket
    // must follow the API rather than the page.
    expect(
      subscriptionUrl(
        "http://localhost:4000/graphql",
        "http://localhost:5173/",
      ),
    ).toBe("ws://localhost:4000/graphql");
  });

  it("upgrades an absolute https endpoint", () => {
    expect(
      subscriptionUrl("https://api.example/graphql", "https://app.example/"),
    ).toBe("wss://api.example/graphql");
  });
});
