import { describe, expect, it } from "vitest";

import { API_ORIGIN, resolveAvatarUrl, resolveUploadUrl } from "./apiOrigin";

describe("resolveUploadUrl", () => {
  it("prefixes a root-relative uploads path with the API origin", () => {
    expect(resolveUploadUrl("/uploads/e-1/portrait.png")).toBe(
      `${API_ORIGIN}/uploads/e-1/portrait.png`,
    );
  });

  // Every URL this function is given was minted by the API. A stored absolute
  // URL is therefore one somebody put there — and since the result goes
  // straight into an <img src> shown to every member of the campaign, honouring
  // it would fetch from a host the attacker controls, handing them each
  // viewer's IP, User-Agent and the time they opened the window. "" makes no
  // request at all.
  it.each([
    "https://attacker.tld/px.gif?c=camp-1",
    "http://attacker.tld/px.gif",
    "javascript:alert(1)",
    "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
    "uploads/e-1/portrait.png",
    "",
  ])("returns an empty src for %j rather than passing it through", (url) => {
    expect(resolveUploadUrl(url)).toBe("");
  });

  // A protocol-relative URL still starts with "/", but this is plain string
  // concatenation rather than URL resolution, so it lands as a path *under*
  // the API origin — a 404, not a request to attacker.tld.
  it("keeps a protocol-relative url on the API's own origin", () => {
    expect(resolveUploadUrl("//attacker.tld/px.gif")).toBe(
      `${API_ORIGIN}//attacker.tld/px.gif`,
    );
    expect(new URL(resolveUploadUrl("//attacker.tld/px.gif")).origin).toBe(
      API_ORIGIN,
    );
  });
});

describe("resolveAvatarUrl", () => {
  it("prefixes a stored avatar path with the API origin", () => {
    expect(resolveAvatarUrl("/uploads/u-1/avatar.png")).toBe(
      `${API_ORIGIN}/uploads/u-1/avatar.png`,
    );
  });

  // null, not "": UserAvatar draws the person's initial when it gets no URL,
  // which beats the broken-image box an <img src=""> would paint.
  it.each([
    null,
    undefined,
    "",
    "https://attacker.tld/px.gif",
    "javascript:alert(1)",
    "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
  ])("returns null for %j so the initial is drawn instead", (url) => {
    expect(resolveAvatarUrl(url)).toBeNull();
  });
});
