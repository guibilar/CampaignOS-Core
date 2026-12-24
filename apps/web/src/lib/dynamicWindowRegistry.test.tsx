import { describe, expect, it } from "vitest";

import {
  isDynamicWindowId,
  isRestorableWindowId,
  renderRestoredWindow,
} from "./dynamicWindowRegistry";

describe("dynamicWindowRegistry", () => {
  it.each(["entity:abc", "note:abc", "event:abc"])(
    "restores %s",
    (windowId) => {
      expect(isRestorableWindowId(windowId)).toBe(true);
      expect(renderRestoredWindow(windowId, "camp-1")).not.toBeNull();
    },
  );

  // The prefixes are matched with startsWith, so a record window and its form
  // window are only kept apart by the character after the noun. A form carries
  // unsaved draft state that no id can rebuild, so restoring one would quietly
  // resurrect an empty form in its place.
  it.each(["entity-form:abc", "note-form:abc", "event-form:abc"])(
    "does not restore the form window %s",
    (windowId) => {
      expect(isRestorableWindowId(windowId)).toBe(false);
      expect(renderRestoredWindow(windowId, "camp-1")).toBeNull();
    },
  );

  it("treats any id with a colon as dynamic, and catalog ids as static", () => {
    expect(isDynamicWindowId("event:abc")).toBe(true);
    expect(isDynamicWindowId("timeline")).toBe(false);
  });
});
