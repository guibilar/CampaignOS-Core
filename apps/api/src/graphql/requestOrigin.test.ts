import { describe, expect, it } from "vitest";

import { isForeignBrowserRequest } from "./requestOrigin";

const APP = "https://app.example";

describe("isForeignBrowserRequest", () => {
  it("lets the app's own origin through", () => {
    expect(isForeignBrowserRequest({ origin: APP }, APP)).toBe(false);
    expect(
      isForeignBrowserRequest(
        { origin: APP, "sec-fetch-site": "same-origin" },
        APP,
      ),
    ).toBe(false);
  });

  it("refuses another origin, including a same-site sibling subdomain", () => {
    // SameSite=Strict still sends the cookie for blog.example → app.example,
    // so the Origin is what has to say no.
    expect(
      isForeignBrowserRequest(
        { origin: "https://blog.example", "sec-fetch-site": "same-site" },
        APP,
      ),
    ).toBe(true);
    expect(isForeignBrowserRequest({ origin: "https://evil.test" }, APP)).toBe(
      true,
    );
    expect(isForeignBrowserRequest({ origin: "null" }, APP)).toBe(true);
  });

  it("refuses a browser request without Origin that says it is cross-site", () => {
    expect(
      isForeignBrowserRequest({ "sec-fetch-site": "cross-site" }, APP),
    ).toBe(true);
    expect(
      isForeignBrowserRequest({ "sec-fetch-site": "same-site" }, APP),
    ).toBe(true);
  });

  it("lets a typed-in navigation and a non-browser client through", () => {
    expect(isForeignBrowserRequest({ "sec-fetch-site": "none" }, APP)).toBe(
      false,
    );
    expect(isForeignBrowserRequest({}, APP)).toBe(false);
  });

  it("never refuses a Bearer-token request", () => {
    expect(
      isForeignBrowserRequest(
        { origin: "https://evil.test", authorization: "Bearer sfp_abc" },
        APP,
      ),
    ).toBe(false);
  });
});
