import { describe, expect, it } from "vitest";

import { assertFetchableUrl, isBlockedAddress } from "./ssrf";

describe("isBlockedAddress", () => {
  it.each([
    ["loopback", "127.0.0.1"],
    ["loopback, non-canonical", "127.1.2.3"],
    ["private 10/8", "10.0.0.1"],
    ["private 172.16/12", "172.16.0.1"],
    ["private 172.31 (upper bound)", "172.31.255.255"],
    ["private 192.168/16", "192.168.1.1"],
    ["cloud metadata", "169.254.169.254"],
    ["this network", "0.0.0.0"],
    ["carrier-grade NAT", "100.64.0.1"],
    ["multicast", "224.0.0.1"],
    ["IPv6 loopback", "::1"],
    ["IPv6 unique-local", "fd00::1"],
    ["IPv6 link-local", "fe80::1"],
    ["IPv6 site-local", "fec0::1"],
    ["Teredo", "2001:0:4136:e378:8000:63bf:3fff:fdd2"],
    ["local-use NAT64", "64:ff9b:1::a00:1"],
    ["IPv4-mapped metadata address", "::ffff:169.254.169.254"],
    ["IPv4-mapped loopback, hex form", "::ffff:7f00:1"],
    ["IPv4-mapped private, hex form", "::ffff:a00:1"],
    ["IPv4-mapped metadata, hex form", "::ffff:a9fe:a9fe"],
    ["IPv4-translated loopback", "::ffff:0:127.0.0.1"],
    ["IPv4-translated metadata, hex form", "::ffff:0:a9fe:a9fe"],
    ["IPv4-translated private, expanded", "0:0:0:0:ffff:0:a00:1"],
    ["NAT64-embedded loopback", "64:ff9b::7f00:1"],
    ["6to4-embedded private", "2002:c0a8:101::1"],
    ["IPv4-compatible loopback", "::7f00:1"],
    ["IPv6 multicast", "ff02::1"],
  ])("blocks %s", (_label, address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each([
    ["a public v4 address", "93.184.216.34"],
    ["172.15 is not private", "172.15.0.1"],
    ["172.32 is not private", "172.32.0.1"],
    ["a public v6 address", "2606:2800:220:1:248:1893:25c8:1946"],
    ["an IPv4-translated public address", "::ffff:0:93.184.216.34"],
  ])("allows %s", (_label, address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });

  it("blocks anything that is not an IP address at all", () => {
    expect(isBlockedAddress("not-an-ip")).toBe(true);
  });
});

describe("assertFetchableUrl", () => {
  it.each(["http://example.com/a.png", "https://example.com/a.png"])(
    "accepts %s",
    (url) => {
      expect(assertFetchableUrl(url).href).toContain("example.com");
    },
  );

  it.each([
    ["file", "file:///etc/passwd"],
    ["data", "data:image/png;base64,iVBORw0KGgo="],
    ["ftp", "ftp://example.com/a.png"],
  ])(
    "refuses the %s scheme, which reads something never on the network",
    (_label, url) => {
      expect(() => assertFetchableUrl(url)).toThrow(/Only http and https/);
    },
  );

  it("refuses a malformed URL", () => {
    expect(() => assertFetchableUrl("not a url")).toThrow(/not a valid URL/);
  });
});
