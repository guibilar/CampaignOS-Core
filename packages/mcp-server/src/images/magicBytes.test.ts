import { describe, expect, it } from "vitest";

import { detectImageType, extensionFor } from "./magicBytes";

function bytes(...values: number[]): Uint8Array {
  return new Uint8Array([...values, ...new Array(16).fill(0)]);
}

const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0);
const GIF = bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61);
const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

describe("detectImageType", () => {
  it.each([
    ["png", PNG, "image/png"],
    ["jpeg", JPEG, "image/jpeg"],
    ["gif", GIF, "image/gif"],
    ["webp", WEBP, "image/webp"],
  ])("identifies %s", (_label, input, expected) => {
    expect(detectImageType(input)).toBe(expected);
  });

  it("identifies a JPEG regardless of what the file is called", () => {
    // The point of the whole module: LocalImageStore sniffs server-side and
    // rejects a declared type that disagrees with the bytes, so trusting a
    // ".png" name here would produce a confusing server-side rejection.
    expect(detectImageType(JPEG)).toBe("image/jpeg");
  });

  it("rejects a RIFF container that is not WEBP", () => {
    const wav = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
    ]);

    expect(detectImageType(wav)).toBeNull();
  });

  it.each([
    ["an SSH private key", "-----BEGIN OPENSSH PRIVATE KEY-----"],
    [
      "an SVG, which browsers execute",
      "<svg xmlns='http://www.w3.org/2000/svg'>",
    ],
    ["HTML", "<!doctype html>"],
    ["a shell script", "#!/bin/sh\nrm -rf /"],
  ])("rejects %s", (_label, text) => {
    // This is the second half of what keeps upload-from-path from being an
    // exfiltration primitive: even a path that escaped containment only ever
    // sends something that is genuinely one of the four image formats.
    expect(detectImageType(new TextEncoder().encode(text))).toBeNull();
  });

  it("rejects empty input", () => {
    expect(detectImageType(new Uint8Array())).toBeNull();
  });

  it("rejects a truncated PNG signature", () => {
    expect(detectImageType(new Uint8Array([0x89, 0x50]))).toBeNull();
  });
});

describe("extensionFor", () => {
  it("maps to the extensions LocalImageStore stores under", () => {
    expect(extensionFor("image/jpeg")).toBe("jpg");
    expect(extensionFor("image/png")).toBe("png");
    expect(extensionFor("image/gif")).toBe("gif");
    expect(extensionFor("image/webp")).toBe("webp");
  });
});
