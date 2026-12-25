import { CombinedError } from "urql";
import { describe, expect, it } from "vitest";

import { windowQueryGate } from "./WindowQueryGate";

const offline = new CombinedError({ networkError: new Error("offline") });
const refused = new CombinedError({
  graphQLErrors: [
    { message: "Not yours.", extensions: { code: "FORBIDDEN" } },
  ] as never,
});

describe("windowQueryGate", () => {
  it("replaces a window that has nothing to show yet", () => {
    expect(
      windowQueryGate({
        fetching: false,
        error: offline,
        loaded: false,
        noun: "notes",
      }),
    ).not.toBeNull();
  });

  it("leaves a window alone when only a refresh failed", () => {
    expect(
      windowQueryGate({
        fetching: false,
        error: offline,
        loaded: true,
        noun: "notes",
      }),
    ).toBeNull();
  });

  // A refusal says the viewer may no longer read this, whatever partial data
  // (`{ event: null }`) the response carried.
  it("still takes the window away on a refusal", () => {
    expect(
      windowQueryGate({
        fetching: false,
        error: refused,
        loaded: true,
        noun: "notes",
      }),
    ).not.toBeNull();
  });
});
