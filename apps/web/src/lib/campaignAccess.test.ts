import { describe, expect, it, vi } from "vitest";

import {
  accessEndedFrom,
  accessEndedNotice,
  CAMPAIGN_ACCESS_ENDED_CODE,
  createCampaignAccessStore,
} from "./campaignAccess";

const ended = (reason: string, campaignId = "c1") => ({
  data: null,
  errors: [
    {
      message: "gone",
      extensions: { code: CAMPAIGN_ACCESS_ENDED_CODE, reason, campaignId },
    },
  ],
});

describe("accessEndedFrom", () => {
  it("reads the campaign and reason off the server's final result", () => {
    expect(accessEndedFrom(ended("REMOVED"))).toEqual({
      campaignId: "c1",
      reason: "REMOVED",
    });
    expect(accessEndedFrom(ended("ARCHIVED"))?.reason).toBe("ARCHIVED");
    expect(accessEndedFrom(ended("LEFT"))?.reason).toBe("LEFT");
  });

  it("ignores ordinary results and other errors", () => {
    expect(accessEndedFrom({ data: { x: 1 } })).toBeNull();
    expect(
      accessEndedFrom({ errors: [{ extensions: { code: "FORBIDDEN" } }] }),
    ).toBeNull();
    expect(accessEndedFrom(null)).toBeNull();
  });
});

describe("accessEndedNotice", () => {
  it("says what happened", () => {
    expect(accessEndedNotice("REMOVED")).toBe(
      "You were removed from this campaign.",
    );
    expect(accessEndedNotice("ARCHIVED")).toBe("This campaign was archived.");
    expect(accessEndedNotice("LEFT")).toBe("You left this campaign.");
  });
});

describe("createCampaignAccessStore", () => {
  it("notifies listeners with a stamped signal", () => {
    const store = createCampaignAccessStore(() => 42);
    const listener = vi.fn();
    store.subscribe(listener);
    store.report({ campaignId: "c1", reason: "REMOVED" });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toEqual({
      campaignId: "c1",
      reason: "REMOVED",
      at: 42,
    });
  });
});
