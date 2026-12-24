import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { VERSION } from "./version";

describe("the version reported to a client", () => {
  it("matches the package manifest", () => {
    // server.ts used to hardcode "1.0.0" at the construction site. It matched
    // the manifest by coincidence, and nothing would have caught the first
    // bump — a client would have been told a version this package had not
    // shipped for some time.
    const manifest = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { version: string };

    expect(VERSION).toBe(manifest.version);
  });
});
