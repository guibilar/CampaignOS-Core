import { delimiter } from "node:path";
import { describe, expect, it } from "vitest";

import { ConfigError, readConfig } from "./config";

const valid = {
  CAMPAIGNOS_API_URL: "http://localhost:4000/graphql",
  CAMPAIGNOS_TOKEN: "sfp_abc123",
};

describe("readConfig", () => {
  it("reads a minimal valid configuration", () => {
    expect(readConfig(valid)).toEqual({
      apiUrl: "http://localhost:4000/graphql",
      token: "sfp_abc123",
      allowedRoots: [],
      allowRemoteImages: true,
      allowedImageHosts: [],
    });
  });

  it("reads an image-host allowlist", () => {
    expect(
      readConfig({
        ...valid,
        CAMPAIGNOS_IMAGE_HOSTS: " art.example.com, *.cdn.example ,, ",
      }).allowedImageHosts,
    ).toEqual(["art.example.com", "*.cdn.example"]);
  });

  it("fetches images from URLs by default, since this is the user's own machine", () => {
    // The fetch leaves their laptop and reaches what their browser could. The
    // hosted transport passes false instead, where it would originate inside
    // the deployment network.
    expect(readConfig(valid).allowRemoteImages).toBe(true);
  });

  it.each(["false", "FALSE", " False ", "0", "no", "NO", "off", " Off "])(
    "turns URL uploads off for CAMPAIGNOS_ALLOW_REMOTE_IMAGES=%s",
    (value) => {
      expect(
        readConfig({ ...valid, CAMPAIGNOS_ALLOW_REMOTE_IMAGES: value })
          .allowRemoteImages,
      ).toBe(false);
    },
  );

  it.each(["true", "TRUE", "1", "yes", "Yes", "on", " ON "])(
    "turns URL uploads on for CAMPAIGNOS_ALLOW_REMOTE_IMAGES=%s",
    (value) => {
      expect(
        readConfig({ ...valid, CAMPAIGNOS_ALLOW_REMOTE_IMAGES: value })
          .allowRemoteImages,
      ).toBe(true);
    },
  );

  it.each([undefined, "", "  "])(
    "defaults URL uploads on when CAMPAIGNOS_ALLOW_REMOTE_IMAGES is %j",
    (value) => {
      expect(
        readConfig({ ...valid, CAMPAIGNOS_ALLOW_REMOTE_IMAGES: value })
          .allowRemoteImages,
      ).toBe(true);
    },
  );

  it.each(["maybe", "disabled", "2", "nope"])(
    "refuses CAMPAIGNOS_ALLOW_REMOTE_IMAGES=%s rather than guessing",
    (value) => {
      expect(() =>
        readConfig({ ...valid, CAMPAIGNOS_ALLOW_REMOTE_IMAGES: value }),
      ).toThrow(ConfigError);
      expect(() =>
        readConfig({ ...valid, CAMPAIGNOS_ALLOW_REMOTE_IMAGES: value }),
      ).toThrow(/CAMPAIGNOS_ALLOW_REMOTE_IMAGES must be true or false/);
    },
  );

  it("defaults to no upload roots, which disables local-path uploads", () => {
    // Deny by default: uploading from a model-chosen path is a file-read
    // primitive, so it stays off until someone opts in.
    expect(readConfig(valid).allowedRoots).toEqual([]);
  });

  it("splits upload roots on the platform's path delimiter", () => {
    expect(
      readConfig({
        ...valid,
        CAMPAIGNOS_UPLOAD_ROOTS: `/home/gui/art${delimiter}/mnt/maps`,
      }).allowedRoots,
    ).toEqual(["/home/gui/art", "/mnt/maps"]);
  });

  it("ignores empty and whitespace-only entries in upload roots", () => {
    // A trailing delimiter would otherwise add "" as a root, and "" resolves
    // to the process's working directory.
    expect(
      readConfig({
        ...valid,
        CAMPAIGNOS_UPLOAD_ROOTS: `/home/gui/art${delimiter}${delimiter}  ${delimiter}`,
      }).allowedRoots,
    ).toEqual(["/home/gui/art"]);
  });

  it.each([
    ["CAMPAIGNOS_API_URL", { CAMPAIGNOS_TOKEN: valid.CAMPAIGNOS_TOKEN }],
    ["CAMPAIGNOS_TOKEN", { CAMPAIGNOS_API_URL: valid.CAMPAIGNOS_API_URL }],
  ])("refuses to start without %s, and says how to fix it", (name, env) => {
    expect(() => readConfig(env)).toThrow(ConfigError);
    expect(() => readConfig(env)).toThrow(new RegExp(name));
    // The message has to carry the fix: this runs inside another app, where
    // there is nowhere to go looking for usage.
    expect(() => readConfig(env)).toThrow(/CAMPAIGNOS_UPLOAD_ROOTS/);
  });

  it("treats a blank value as missing", () => {
    expect(() => readConfig({ ...valid, CAMPAIGNOS_TOKEN: "   " })).toThrow(
      /CAMPAIGNOS_TOKEN is not set/,
    );
  });

  it("rejects a session JWT pasted in place of an API token", () => {
    // The likeliest first mistake, and the one with the worst failure mode:
    // it works for about eight hours and then stops for no visible reason.
    expect(() =>
      readConfig({ ...valid, CAMPAIGNOS_TOKEN: "eyJhbGciOiJIUzI1NiIs" }),
    ).toThrow(/start with sfp_/);
  });

  it("trims surrounding whitespace from a pasted token", () => {
    expect(
      readConfig({ ...valid, CAMPAIGNOS_TOKEN: "  sfp_abc123\n" }).token,
    ).toBe("sfp_abc123");
  });

  it("accepts a token issued through the OAuth flow", () => {
    expect(readConfig({ ...valid, CAMPAIGNOS_TOKEN: "sfo_abc123" }).token).toBe(
      "sfo_abc123",
    );
  });

  it("rejects an API URL that does not parse", () => {
    expect(() =>
      readConfig({ ...valid, CAMPAIGNOS_API_URL: "localhost:4000/graphql" }),
    ).toThrow(/not a valid URL|must be an http/);
  });

  it("refuses plain http to anything but this machine", () => {
    expect(() =>
      readConfig({
        ...valid,
        CAMPAIGNOS_API_URL: "http://campaigns.example.com/graphql",
      }),
    ).toThrow(/unencrypted/);
    expect(
      readConfig({
        ...valid,
        CAMPAIGNOS_API_URL: "http://127.0.0.1:4000/graphql",
      }).apiUrl,
    ).toBe("http://127.0.0.1:4000/graphql");
    expect(
      readConfig({
        ...valid,
        CAMPAIGNOS_API_URL: "https://campaigns.example.com/graphql",
      }).apiUrl,
    ).toBe("https://campaigns.example.com/graphql");
  });
});
