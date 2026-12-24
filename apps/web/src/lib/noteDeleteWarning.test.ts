import { describe, expect, it } from "vitest";

import { noteDeleteWarning } from "./noteDeleteWarning";

describe("noteDeleteWarning", () => {
  it("says sub-notes the deleter can't edit survive, moved up a level", () => {
    for (const count of [0, 1, 3]) {
      const text = noteDeleteWarning(count);
      expect(text).toMatch(/can't edit are kept and moved up a level/);
      // The server never deletes notes the caller can't edit or see, so the
      // warning must not claim it does.
      expect(text).not.toMatch(/deleted, including/);
    }
  });

  it("counts only the sub-notes the deleter can edit", () => {
    expect(noteDeleteWarning(1)).toContain("Its 1 sub-note you can edit");
    expect(noteDeleteWarning(3)).toContain("Its 3 sub-notes you can edit");
    expect(noteDeleteWarning(0)).not.toContain("Its ");
  });
});
