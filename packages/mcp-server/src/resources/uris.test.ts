import { UriTemplate } from "@modelcontextprotocol/sdk/shared/uriTemplate.js";
import { describe, expect, it } from "vitest";

import { allResources } from "./campaignResources";
import {
  CAMPAIGN_TEMPLATE,
  ENTITY_TEMPLATE,
  NOTE_TEMPLATE,
  SESSION_TEMPLATE,
  campaignUri,
  entityUri,
  noteUri,
  requireSingle,
  sessionUri,
} from "./uris";

describe("campaign:// URIs", () => {
  it("builds what the SDK's template would expand to", () => {
    // These two have to agree exactly. A URI this server puts in a tool
    // result and a URI a host assembles from the published template are the
    // same resource, and a mismatch in encoding makes one of them 404.
    expect(campaignUri("c1")).toBe(
      new UriTemplate(CAMPAIGN_TEMPLATE).expand({ campaignId: "c1" }),
    );
    expect(entityUri("c1", "e1")).toBe(
      new UriTemplate(ENTITY_TEMPLATE).expand({
        campaignId: "c1",
        entityId: "e1",
      }),
    );
    expect(noteUri("c1", "n1")).toBe(
      new UriTemplate(NOTE_TEMPLATE).expand({ campaignId: "c1", noteId: "n1" }),
    );
    expect(sessionUri("c1", "s1")).toBe(
      new UriTemplate(SESSION_TEMPLATE).expand({
        campaignId: "c1",
        sessionId: "s1",
      }),
    );
  });

  it("encodes an id that would otherwise invent a path segment", () => {
    expect(campaignUri("a/b")).toBe("campaign://campaign/a%2Fb");
    expect(entityUri("c1", "../../note/n1")).not.toContain("/note/");
  });

  it("does not let the campaign template swallow a record URI", () => {
    // The whole scheme depends on this: if campaign://campaign/{campaignId}
    // matched campaign://campaign/c1/entity/e1, an entity read would resolve
    // as a campaign overview and quietly return the wrong thing.
    const campaign = new UriTemplate(CAMPAIGN_TEMPLATE);

    expect(campaign.match(campaignUri("c1"))).toEqual({ campaignId: "c1" });
    expect(campaign.match(entityUri("c1", "e1"))).toBeNull();
    expect(campaign.match(noteUri("c1", "n1"))).toBeNull();
    expect(campaign.match(sessionUri("c1", "s1"))).toBeNull();
  });

  it("routes each record URI to exactly one resource", () => {
    const matches = (uri: string) =>
      allResources.filter(
        (resource) => new UriTemplate(resource.uriTemplate).match(uri) !== null,
      );

    expect(matches(campaignUri("c1")).map((r) => r.name)).toEqual(["campaign"]);
    expect(matches(entityUri("c1", "e1")).map((r) => r.name)).toEqual([
      "entity",
    ]);
    expect(matches(noteUri("c1", "n1")).map((r) => r.name)).toEqual(["note"]);
    expect(matches(sessionUri("c1", "s1")).map((r) => r.name)).toEqual([
      "session",
    ]);
  });
});

describe("requireSingle", () => {
  it("returns a plain variable", () => {
    expect(requireSingle({ campaignId: "c1" }, "campaignId")).toBe("c1");
  });

  it("refuses an exploded variable rather than taking the first", () => {
    // None of our templates are exploded, so an array means the URI came from
    // somewhere else. Taking [0] would accept a shape we never published.
    expect(() =>
      requireSingle({ campaignId: ["c1", "c2"] }, "campaignId"),
    ).toThrow(/missing a usable campaignId/);
  });

  it("refuses a missing or empty variable", () => {
    expect(() => requireSingle({}, "campaignId")).toThrow();
    expect(() => requireSingle({ campaignId: "" }, "campaignId")).toThrow();
  });
});
